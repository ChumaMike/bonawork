/** Browser calls and wording for a real account's repairs. */
import { apiErrorFrom } from "@/data/http-api";

export type RepairStage =
  | "needs_prices"
  | "needs_funder"
  | "funding"
  | "needs_claim"
  | "needs_school"
  | "needs_check"
  | "needs_fix"
  | "waiting_release"
  | "disputed"
  | "finished"
  | "refunded"
  | "closed";

export type Seat = "funder" | "contractor" | "reviewer";
export type BenchKind = "school" | Seat;

export type MyRepair = {
  id: string;
  reference: string;
  title: string;
  school: string;
  createdAt: string;
  stage: RepairStage;
  check: 1 | 2 | null;
  totalCents: number | null;
  yours: Seat | "school" | null;
  seats: Record<Seat, string | null>;
  yourMove: boolean;
};

async function read<T>(response: Response): Promise<T> {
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

export const repairsApi = {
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
export function stageText(repair: MyRepair, kind: BenchKind): string {
  const check = repair.check ? CHECK_NAME[repair.check] : "";
  const total = repair.totalCents === null ? "the money" : rand(repair.totalCents);
  switch (repair.stage) {
    case "needs_prices":
      return "The job and its prices are not confirmed yet.";
    case "needs_funder":
      return kind === "funder"
        ? `Priced at ${total}. No funder yet.`
        : `Priced at ${total}. Waiting for a funder to lock the money.`;
    case "funding":
      return kind === "funder"
        ? `You started locking ${total}. Finish it on the repair's page.`
        : "A funder is locking the money.";
    case "needs_claim":
      return kind === "contractor"
        ? `The money is locked. Ask for ${check} when it is ready.`
        : `The money is locked. Waiting for the contractor to ask for ${check}.`;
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
      return kind === "school"
        ? `${check} is signed off. It can be released once the waiting time has passed. If something is not right, object before then.`
        : `${check} is signed off. It can be released once the waiting time has passed.`;
    case "disputed":
      return kind === "school"
        ? `You objected to ${check}. Its money is frozen until BonaWork decides.`
        : `The school objected to ${check}. Its money is frozen until BonaWork decides.`;
    case "finished":
      return "Both checks are released. This repair is done on BonaWork.";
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
      return repair.totalCents === null
        ? "Lock the money"
        : `Lock ${rand(repair.totalCents)}`;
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
