/** Browser calls and wording for a real account's repairs. */
import { ApiError } from "@/data/errors";
import { apiErrorFrom } from "@/data/http-api";
import type { MyRepair } from "@/server/escrow/mine";
import type { DecideQuoteSchema, RepairQuotes, SendQuoteSchema } from "@/server/quotes";
import type { FunderSummary, RepairReport } from "@/server/repairs/report";
import type { WorkCheck, WorkRepair } from "@/server/repairs/work";
import type { ConflictSchema } from "@/server/reviews";
import type { z } from "zod";

export type { MyRepair, RepairStage } from "@/server/escrow/mine";
export type { QuoteView, RepairQuotes } from "@/server/quotes";
export type { FunderSummary, RepairReport, ReportCheck } from "@/server/repairs/report";
export type { WorkCheck, WorkRepair } from "@/server/repairs/work";

export type Seat = "funder" | "contractor" | "reviewer";
export type BenchKind = "school" | Seat;

export async function read<T>(response: Response): Promise<T> {
  let body: { data?: T; error?: { code: string; message: string } } = {};
  try {
    body = await response.json();
  } catch {
    // Not JSON: the status check below reports it.
  }
  if (!response.ok || body.error) {
    throw apiErrorFrom(
      body.error?.code,
      body.error?.message ?? `Request failed (${response.status}).`,
      response.status,
    );
  }
  return body.data as T;
}

const json = (method: string, payload: unknown): RequestInit => ({
  method,
  credentials: "same-origin",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(payload),
});

export const REPAIR_CATEGORIES = [
  ["sanitation", "Toilets and sanitation"],
  ["water", "Water"],
  ["electricity", "Electricity"],
  ["buildings", "Buildings and classrooms"],
  ["safety", "Safety"],
  ["learning_resources", "Learning resources"],
  ["other", "Something else"],
] as const;

const get = <T>(path: string) =>
  fetch(path, { credentials: "same-origin" }).then((r) => read<T>(r));
const of = (repairId: string) => `/api/repairs/${encodeURIComponent(repairId)}`;

export const repairsApi = {
  /** A funder's, contractor's or reviewer's repairs, with both checks in detail. */
  work: () => get<WorkRepair[]>("/api/repairs/work"),
  report: (repairId: string) => get<RepairReport>(`${of(repairId)}/report`),
  summary: () => get<FunderSummary>("/api/repairs/summary"),
  quotes: (repairId: string) => get<RepairQuotes>(`${of(repairId)}/quotes`),
  sendQuote: (repairId: string, quote: z.input<typeof SendQuoteSchema>) =>
    fetch(`${of(repairId)}/quotes`, json("POST", quote)).then((r) =>
      read<RepairQuotes>(r),
    ),
  decideQuote: (repairId: string, decision: z.input<typeof DecideQuoteSchema>) =>
    fetch(`${of(repairId)}/quotes`, json("PATCH", decision)).then((r) =>
      read<RepairQuotes>(r),
    ),
  /** The reviewer knows someone on the repair, so BonaWork must choose another. */
  stepDown: (repairId: string, conflict: z.input<typeof ConflictSchema>) =>
    fetch(`${of(repairId)}/conflict`, json("POST", conflict)).then((r) =>
      read<unknown>(r),
    ),
  mine: () =>
    fetch("/api/repairs/mine", { credentials: "same-origin" }).then((r) =>
      read<MyRepair[]>(r),
    ),
  /** A school opens a repair for itself. */
  open: (input: {
    schoolId: string;
    category: string;
    title: string;
    description: string;
    location: string;
  }) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(input)) form.set(key, value);
    form.set("anonymous", "false");
    return fetch("/api/reports", {
      method: "POST",
      credentials: "same-origin",
      body: form,
    }).then((r) => read<{ reference: string }>(r));
  },
  nameContractor: (repairId: string, email: string) =>
    fetch(
      `/api/issues/${encodeURIComponent(repairId)}/parties`,
      json("POST", { role: "contractor", email }),
    ).then((r) => read<unknown>(r)),
  /** The school says the job is finished, in its own words. */
  confirmFinished: (repairId: string, note: string) => {
    const form = new FormData();
    form.set("note", note);
    return fetch(`/api/issues/${encodeURIComponent(repairId)}/repair-claim`, {
      method: "POST",
      credentials: "same-origin",
      body: form,
    }).then((r) => read<unknown>(r));
  },
  /** A colleague at the school's own office. BonaWork approves them first. */
  inviteColleague: (schoolId: string, note: string) =>
    fetch(
      "/api/invites",
      json("POST", { role: "school_admin", institutionId: schoolId, note }),
    ).then((r) => read<{ url: string; expiresAt: string }>(r)),
  inviteContractor: (note: string) =>
    fetch("/api/invites", json("POST", { role: "supplier", note })).then((r) =>
      read<{ url: string; expiresAt: string }>(r),
    ),
};

export const rand = (cents: number) =>
  `R${Math.round(cents / 100)
    .toLocaleString("en-ZA")
    .replace(/[  ,]/g, " ")}`;

const CHECK_NAME = {
  1: "Check 1 (materials on site)",
  2: "Check 2 (work done)",
} as const;

/** Where the repair stands, said to the person looking at it. */
export function stageText(repair: MyRepair, kind: BenchKind | "operator"): string {
  const check = repair.check ? CHECK_NAME[repair.check] : "";
  const total = repair.totalCents === null ? "the money" : rand(repair.totalCents);
  const money = repair.bank ? "The funder has committed." : "The money is locked.";
  switch (repair.stage) {
    case "needs_prices":
      return "The job and its prices are not confirmed yet.";
    case "needs_funder":
      return kind === "funder"
        ? `Priced at ${total}. No funder yet.`
        : `Priced at ${total}. Waiting for a funder.`;
    case "funding":
      return kind === "funder"
        ? `You started locking ${total}. Finish it on the repair's page.`
        : "A funder is locking the money.";
    case "needs_start":
      return kind === "contractor"
        ? "A funder has committed to pay. Say you are starting before you buy anything."
        : "A funder has committed to pay. Waiting for the contractor to say they are starting.";
    case "needs_claim":
      return kind === "contractor"
        ? `${money} Ask for ${check} when it is ready.`
        : `${money} Waiting for the contractor to ask for ${check}.`;
    case "needs_school":
      return kind === "school"
        ? `The contractor says the work is done and asked for ${check}. Confirm the job is finished so the reviewer can check it.`
        : `The contractor asked for ${check}. Waiting for the school to confirm the job is finished.`;
    case "needs_check":
      if (kind === "reviewer")
        return `The contractor asked for ${check}. It needs your visit and sign-off.`;
      return repair.seats.reviewer === null
        ? `The contractor asked for ${check}. BonaWork has not assigned a reviewer yet.`
        : `The contractor asked for ${check}. Waiting for the reviewer.`;
    case "needs_fix":
      return kind === "contractor"
        ? `The reviewer did not approve ${check} yet. Read what must be put right, fix it and ask again.`
        : `The reviewer did not approve ${check} yet. Waiting for the contractor to put it right.`;
    case "waiting_release":
      if (repair.bank)
        return kind === "school"
          ? `${check} is signed off. If something is not right, object before the waiting time ends.`
          : `${check} is signed off. The payment is due once the school's waiting time has passed.`;
      return kind === "school"
        ? `${check} is signed off. It can be released once the waiting time has passed. If something is not right, object before then.`
        : `${check} is signed off. It can be released once the waiting time has passed.`;
    case "payment_due":
      return kind === "funder"
        ? `${check} passed. Pay the contractor by bank transfer, then say you sent it.`
        : `${check} passed. The funder's payment is due.`;
    case "payment_sent":
      return kind === "contractor"
        ? `The funder says the money for ${check} was sent. Look in your bank account and say if it arrived.`
        : `The funder says the money for ${check} was sent. Waiting for the contractor to confirm.`;
    case "payment_problem":
      return kind === "reviewer"
        ? `${check} passed. You have nothing more to do on it.`
        : `There is a problem with the payment for ${check}. Open the repair to see it.`;
    case "ended":
      return "This repair was stopped. Open it to see why.";
    case "disputed":
      if (repair.bank)
        return `${kind === "school" ? "You" : "The school"} objected to ${check}. Waiting for BonaWork to decide.`;
      return kind === "school"
        ? `You objected to ${check}. Its money is frozen until BonaWork decides.`
        : `The school objected to ${check}. Its money is frozen until BonaWork decides.`;
    case "finished":
      return repair.bank
        ? "The contractor confirmed the money for both checks. This repair is done on BonaWork."
        : "Both checks are released. This repair is done on BonaWork.";
    case "refunded":
      return repair.check === 2
        ? "Check 2's money went back to the funder."
        : "The money went back to the funder.";
    case "closed":
      return "The school declined this report.";
  }
}

/** The words on the button that opens the repair. */
export function actionText(repair: MyRepair): string {
  if (!repair.yourMove) return "Open repair";
  switch (repair.stage) {
    case "needs_prices":
      return "Confirm job and prices";
    case "needs_funder":
      return "Fund this repair";
    case "needs_start":
      return "Say you are starting";
    case "payment_due":
      return `Pay Check ${repair.check}`;
    case "payment_sent":
      return "Confirm the money";
    case "payment_problem":
      return "See the problem";
    case "funding":
      return "Finish locking";
    case "needs_claim":
      return `Ask for Check ${repair.check}`;
    case "needs_school":
      return "Open repair";
    case "needs_check":
      return `Do Check ${repair.check}`;
    case "needs_fix":
      return `Ask for Check ${repair.check} again`;
    case "waiting_release":
      return `Release Check ${repair.check}`;
    default:
      return "Open repair";
  }
}

export const repairHref = (repair: MyRepair) =>
  `/issues/${encodeURIComponent(repair.id)}/escrow`;

/** The five payment states, and how a test-rand check ended. There is no "paid". */
export function paymentText(check: Pick<WorkCheck, "payment" | "settled">): string {
  if (check.settled === "released") return "Test rand released";
  if (check.settled === "returned") return "Test rand went back to the funder";
  switch (check.payment) {
    case "committed":
      return "Committed by the funder";
    case "payment_due":
      return "Payment due";
    case "funder_says_sent":
      return "The funder says it was sent";
    case "contractor_confirmed":
      return "The contractor confirmed it arrived";
    case "problem_reported":
      return "A problem was reported";
    default:
      return "Not funded yet";
  }
}

export const WORK_TEXT: Record<WorkCheck["work"], string> = {
  waiting: "Not asked for yet",
  asked: "Waiting for the check",
  fix_needed: "Must be put right",
  signed: "Signed by the reviewer",
  objected: "The school objected",
  ended: "Stopped",
};

export const reportHref = (repairId: string) =>
  `/fund/report/${encodeURIComponent(repairId)}`;

export const messageOf = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : "BonaWork could not be reached. Check your signal and try again.";
