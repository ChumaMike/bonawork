// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CaseEvidenceState } from "@/features/evidence/case-evidence";
import type { CheckView, Offer, Transfer } from "./api";
import { checkSentence } from "./bank-screen";
import { CommitForm, ReceivedForm, SentForm } from "./forms";

afterEach(() => {
  cleanup();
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
