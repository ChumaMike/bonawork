// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setSessionFromServer } from "@/data/session";
import type { Session, SessionRole } from "@/data/types";
import { ContractorBench } from "@/features/contractor/contractor-bench";
import { FunderBench } from "@/features/funder/funder-bench";
import { QuotePanel } from "@/features/quotes/quote-panel";
import { ReviewerBench } from "@/features/reviewer/reviewer-bench";
import type { QuoteView, WorkCheck, WorkRepair } from "./api";

const signIn = (role: SessionRole) =>
  setSessionFromServer({
    user: { id: `user-${role}`, role, displayName: "Test Person" },
  } as Session);

const check = (over: Partial<WorkCheck>): WorkCheck => ({
  check: 1,
  work: "waiting",
  payment: "committed",
  settled: null,
  amountCents: 200_000,
  deadline: null,
  objectUntil: null,
  payBy: null,
  late: false,
  fix: null,
  files: { contractor: 0, reviewer: 0 },
  visits: [],
  ...over,
});
const repair = (over: Partial<WorkRepair>): WorkRepair => ({
  id: "r1",
  reference: "BW-1",
  title: "Leaking cisterns",
  school: "Sizwe Primary",
  createdAt: "2026-12-01T08:00:00.000Z",
  stage: "needs_fix",
  check: 1,
  totalCents: 500_000,
  yours: "contractor",
  seats: { funder: "Funder F-1", contractor: "Contractor C-1", reviewer: "Reviewer R-1" },
  yourMove: true,
  bank: true,
  waitingFor: "contractor",
  since: "2026-12-01T08:00:00.000Z",
  checks: [check({}), check({ check: 2, amountCents: 300_000 })],
  quote: null,
  ...over,
});

const fetchMock = vi.fn();
const answer = (data: unknown) =>
  fetchMock.mockImplementation(async () => Response.json({ data }));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("the work pages", () => {
  it("tell the contractor what to put right and what proof is needed", async () => {
    signIn("supplier");
    const fix = {
      text: "The second cistern is missing.",
      at: "2026-12-02T08:00:00.000Z",
    };
    answer([
      repair({ checks: [check({ work: "fix_needed", fix }), check({ check: 2 })] }),
    ]);
    render(<ContractorBench />);
    expect(await screen.findByText(/second cistern is missing/)).toBeTruthy();
    expect(screen.getAllByText(/Proof needed/)).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Ask for Check 1 again" })).toBeTruthy();
  });

  it("keep the last list when the signal drops, and offer to try again", async () => {
    signIn("supplier");
    answer([repair({})]);
    render(<ContractorBench />);
    await screen.findByText("Leaking cisterns");
    cleanup();
    fetchMock.mockRejectedValue(new TypeError("offline"));
    render(<ContractorBench />);
    expect(await screen.findByText(/list from before/)).toBeTruthy();
    expect(screen.getByText("Leaking cisterns")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("show the reviewer no money, and let them give a repair back", async () => {
    signIn("independent_reviewer");
    answer([repair({ stage: "needs_check", yours: "reviewer" })]);
    const { container } = render(<ReviewerBench />);
    await screen.findByText("Leaking cisterns");
    expect(container.textContent).not.toMatch(/R2 000|Committed by/);
    fireEvent.click(screen.getByRole("button", { name: /I know someone/ }));
    fireEvent.click(screen.getByRole("button", { name: "Give this repair back" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => url === "/api/repairs/r1/conflict"),
      ).toBe(true),
    );
  });

  it("never say paid, and refuse the wrong role", async () => {
    signIn("buyer");
    answer([
      repair({
        stage: "finished",
        check: null,
        yours: "funder",
        yourMove: false,
        checks: [
          check({ work: "signed", payment: "contractor_confirmed" }),
          check({ check: 2, work: "signed", payment: "contractor_confirmed" }),
        ],
      }),
    ]);
    const { container } = render(<FunderBench />);
    expect(await screen.findAllByText(/contractor confirmed it arrived/)).toHaveLength(2);
    expect(container.textContent).not.toMatch(/\bpaid\b/i);
    cleanup();
    render(<ReviewerBench />);
    expect(screen.getByText(/This page is for a reviewer/)).toBeTruthy();
  });
});

describe("the quote panel", () => {
  const quote: QuoteView = {
    id: "q1",
    version: 1,
    status: "sent",
    by: "Contractor C-1",
    lines: [
      { description: "Cistern", quantity: 2, kind: "material", unitPriceCents: 80_000 },
    ],
    totalCents: 160_000,
    checks: [64_000, 96_000],
    note: "",
    evidenceId: null,
    sentAt: "2026-12-01T08:00:00.000Z",
    decidedAt: null,
    reason: null,
  };

  it("lets the school accept the quote it is looking at", async () => {
    answer({ quotes: [quote], can: { send: false, decide: true }, closed: false });
    render(<QuotePanel repairId="r1" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Accept R1/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      action: "accept",
      quoteId: "q1",
      check1Days: 14,
      check2Days: 28,
    });
  });

  it("offers nothing to press once a funder has committed", async () => {
    answer({
      quotes: [{ ...quote, status: "accepted" }],
      can: { send: false, decide: false },
      closed: true,
    });
    render(<QuotePanel repairId="r1" />);
    expect(await screen.findByText(/price cannot change/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
