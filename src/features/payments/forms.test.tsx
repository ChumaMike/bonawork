// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CaseEvidenceState } from "@/features/evidence/case-evidence";
import type { CheckView, Commitment, Offer, Transfer } from "./api";
import { BankReview, checkSentence } from "./bank-screen";
import { CommitForm, ReceivedForm, SentForm } from "./forms";

vi.mock("@/data/session", () => ({
  useSession: () => ({ status: "ready", session: { user: { id: "reviewer-1" } } }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const offer: Offer = {
  amounts: [300_000, 450_000],
  totalCents: 750_000,
  feeBps: 0,
  feeCents: 0,
  checkDays: [14, 28],
  challengeSeconds: 172_800,
  payDays: 7,
  termsVersion: "t",
  contractor: "A plumber",
  offerHash: "a".repeat(64),
};

const check = (over: Partial<CheckView>): CheckView => ({
  state: "committed",
  work: "waiting",
  claims: 0,
  amountCents: 300_000,
  receivedCents: 0,
  deadline: null,
  objectUntil: null,
  payBy: null,
  late: false,
  next: null,
  ...over,
});

describe("the bank forms", () => {
  it("says plainly that the funder could fail to pay, before anyone commits", () => {
    const { container } = render(
      <CommitForm issueId="i" offer={offer} onDone={() => {}} />,
    );
    expect(screen.getByText(/could still fail to pay/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/escrow|locked|fee is/i);
  });

  it("sends nothing without the tick, and repeats a failed request with the same id", async () => {
    const bodies: { requestId: string }[] = [];
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      throw new TypeError("offline");
    });
    vi.stubGlobal("fetch", fetch);
    render(<CommitForm issueId="i" offer={offer} onDone={() => {}} />);
    const button = screen.getByRole("button", { name: "Commit to pay" });
    fireEvent.click(button);
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(button);
    await screen.findByText(/Trying again is safe/);
    fireEvent.click(button);
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0].requestId).toBe(bodies[1].requestId);
  });

  it("asks the funder to phone first, and the contractor to look in their account", () => {
    vi.stubGlobal("fetch", vi.fn());
    const evidence = {
      evidence: { items: [] },
      queue: [],
      addFiles: () => {},
    } as unknown as CaseEvidenceState;
    render(
      <SentForm
        issueId="i"
        onDone={() => {}}
        index={0}
        owedCents={300_000}
        reference="BB-2026-000123"
        evidence={evidence}
        transfers={[]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "I have sent the money" }));
    expect(screen.getByText(/account by phone first/)).toBeTruthy();
    cleanup();
    const transfer = { id: "t", index: 0, amountCents: 300_000, receivedCents: null };
    render(
      <ReceivedForm
        issueId="i"
        onDone={() => {}}
        index={0}
        owedCents={300_000}
        transfers={[transfer as Transfer]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm what arrived" }));
    expect(screen.getByText(/Look in your bank account first/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("where a check stands", () => {
  it("names who acts next, and never calls a sent payment paid", () => {
    const say = (over: Partial<CheckView>) => checkSentence(check(over), 1, true);
    expect(say({ state: "payment_due", late: true })).toMatch(/funder pays next.*late/);
    expect(say({ state: "funder_says_sent" })).toMatch(/says they sent.*contractor/);
    expect(say({ state: "funder_says_sent" })).not.toMatch(/\bpaid\b/);
    expect(say({ work: "asked", next: "school" })).toMatch(/school confirms/);
    expect(say({ work: "asked", next: "reviewer" })).toMatch(/reviewer visits/);
    expect(say({ work: "objected", next: "operator" })).toMatch(/BonaWork decides/);
    expect(say({})).toMatch(/Check 1 money arrived/);
  });
});

describe("the reviewer's checklist", () => {
  it("survives a closed tab, signs the latest answers, and starts again next round", async () => {
    const bodies: { review: { items: { result: string }[] } }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.includes("checklist")) {
          const item = {
            id: "t-1",
            text: "Is it here?",
            lineId: null,
            origin: "template",
          };
          return Response.json({ data: { items: [item], extraSource: "rules" } });
        }
        bodies.push(JSON.parse(String(init.body)));
        return Response.json({ data: {} });
      }),
    );
    const review = (claims: number) => {
      const deal = {
        committedAt: "2026-12-01",
        checks: [check({ work: "asked", claims }), check({})],
        evidence: [["a"], []],
      } as unknown as Commitment;
      return (
        <BankReview
          issueId="i"
          index={0}
          deal={deal}
          budget={null}
          issue={{ reference: "BB-2026-000001", createdAt: "2026-12-01" }}
          onDone={() => {}}
        />
      );
    };
    const sign = () =>
      screen.getByRole<HTMLButtonElement>("button", { name: "Sign Check 1" });
    render(review(1));
    fireEvent.click(screen.getByRole("button", { name: "Open the checklist" }));
    fireEvent.click(await screen.findByLabelText("Looks right"));
    cleanup();

    render(review(1));
    expect(screen.getByLabelText<HTMLInputElement>("Looks right").checked).toBe(true);
    fireEvent.click(screen.getByLabelText("Problem"));
    expect(sign().disabled).toBe(true);
    cleanup();

    render(review(2));
    expect(screen.getByRole("button", { name: "Open the checklist" })).toBeTruthy();
    cleanup();

    render(review(1));
    fireEvent.click(screen.getByLabelText("Looks right"));
    fireEvent.click(sign());
    await waitFor(() => expect(bodies[0]?.review.items[0].result).toBe("pass"));
    await waitFor(() => expect(localStorage.length).toBe(0));
  });
});
