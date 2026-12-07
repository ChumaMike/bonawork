/**
 * Where each check's payment stands, in the shape Tab 4's `paymentsFor`
 * returns. The five state names are the only ones; there is no "paid".
 */
import type { Db } from "../db";

export type PaymentState =
  | "committed"
  | "payment_due"
  | "funder_says_sent"
  | "contractor_confirmed"
  | "problem_reported";

export type WorkStage =
  "waiting" | "asked" | "fix_needed" | "signed" | "objected" | "ended";

export type NextPerson =
  "funder" | "contractor" | "reviewer" | "school" | "operator" | null;

export type CheckPayment = {
  state: PaymentState;
  work: WorkStage;
  /** How many times the contractor has asked for this check. */
  claims: number;
  amountCents: number;
  receivedCents: number | null;
  deadline: string | null;
  objectUntil: string | null;
  payBy: string | null;
  late: boolean;
  next: NextPerson;
};

export type RepairPayment = {
  committedAt: string;
  started: boolean;
  ended: boolean;
  totalCents: number;
  checks: [CheckPayment, CheckPayment];
};

/**
 * INTEGRATION (Tab 5): replace this stub with
 * `export { paymentsFor } from "../payments";`. No bank payments exist until then.
 */
export async function paymentsFor(
  db: Db,
  reportIds: string[],
  now?: number,
): Promise<Map<string, RepairPayment>> {
  void [db, reportIds, now];
  return new Map();
}
