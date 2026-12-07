/** The pure rules of a bank payment: times, sums and who acts next. */
import type {
  BankCheck,
  BankCommitmentRow,
  BankTransferRow,
} from "../../../database/schema";

export type CheckIndex = 0 | 1;

const DAY = 86_400_000;
export const iso = (ms: number) => new Date(ms).toISOString();
export const addDays = (ms: number, days: number) => iso(ms + days * DAY);
/** The later of two ISO times; the first may be missing. */
export const later = (a: string | null, b: string): string => (a && a > b ? a : b);

/** Days the contractor always gets to put something right or go on with the job. */
export const FAIR_DAYS = 7;
/** Days before someone who has not answered is reminded. */
export const REMIND_DAYS = 7;

export const newCheck = (): BankCheck => ({
  payment: "committed",
  work: "waiting",
  claims: 0,
  deadline: null,
  signedBy: null,
  signedAt: null,
  objectUntil: null,
  dueAt: null,
  payBy: null,
  sentAt: null,
  problem: null,
  reminded: [],
});

/** The check as it stands now: a payment becomes due when the waiting time ends. */
export function checkNow(check: BankCheck, payDays: number, now: number): BankCheck {
  if (check.payment !== "committed" || check.work !== "signed") return check;
  if (!check.objectUntil || now < Date.parse(check.objectUntil)) return check;
  return {
    ...check,
    payment: "payment_due",
    dueAt: check.objectUntil,
    payBy: addDays(Date.parse(check.objectUntil), payDays),
  };
}

export const isLate = (check: BankCheck, now: number): boolean =>
  (check.payment === "payment_due" || check.payment === "problem_reported") &&
  check.payBy !== null &&
  now >= Date.parse(check.payBy);

/** What the contractor says has arrived for a check, in cents. */
export const receivedFor = (transfers: BankTransferRow[], index: number): number =>
  transfers
    .filter((t) => t.index === index)
    .reduce((sum, t) => sum + (t.receivedCents ?? 0), 0);

/** Which check the funder may end: past its deadline, and held up by the contractor. */
export function funderMayEnd(
  row: Pick<BankCommitmentRow, "checks">,
  now: number,
): CheckIndex | null {
  for (const i of [0, 1] as const) {
    const check = row.checks[i];
    if (check.payment === "contractor_confirmed") continue;
    const contractorsTurn = check.work === "waiting" || check.work === "fix_needed";
    return check.payment === "committed" &&
      contractorsTurn &&
      check.deadline !== null &&
      now >= Date.parse(check.deadline)
      ? i
      : null;
  }
  return null;
}

export type NextActor = "funder" | "contractor" | "reviewer" | "school" | "operator";

/** Who acts next on a check, or null when nobody has to. */
export function nextActor(
  row: Pick<BankCommitmentRow, "startedAt" | "endedAt">,
  checks: [BankCheck, BankCheck],
  index: CheckIndex,
  schoolSaidFinished: boolean,
): NextActor | null {
  const check = checks[index];
  switch (check.payment) {
    case "payment_due":
    case "problem_reported":
      return "funder";
    case "funder_says_sent":
      return "contractor";
    case "contractor_confirmed":
      return null;
  }
  if (!row.startedAt) return row.endedAt || index === 1 ? null : "contractor";
  switch (check.work) {
    case "waiting":
      return index === 1 && checks[0].payment !== "contractor_confirmed"
        ? null
        : "contractor";
    case "fix_needed":
      return "contractor";
    case "asked":
      return index === 1 && !schoolSaidFinished ? "school" : "reviewer";
    case "objected":
      return "operator";
    default:
      return null;
  }
}
