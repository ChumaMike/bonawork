/**
 * What happened on a repair, step by step: when, which check, and which public
 * label did it. Never the words people wrote and never a name.
 */
import { asc, eq, inArray } from "drizzle-orm";

import type { EscrowCaseRow } from "../../../database/schema";
import { schema, type Db } from "../db";

export type RepairStep = {
  at: string;
  check: 1 | 2 | null;
  text: string;
  /** Public label, or null when the system or an unknown earlier person did it. */
  by: string | null;
  /** About a payment, which the reviewer is not shown. */
  money: boolean;
};

/** One entry of `bank_payment_events`. */
type BankStep = {
  at: string;
  kind: string;
  index: number | null;
  actorId: string | null;
};

function bankSteps(db: Db, reportId: string): Promise<BankStep[]> {
  const { bankPaymentEvents: e } = schema;
  return db
    .select({ at: e.at, kind: e.kind, index: e.index, actorId: e.actorId })
    .from(e)
    .where(eq(e.reportId, reportId))
    .orderBy(asc(e.seq));
}

const OBJECTED = "The school objected";

/** Reminders (`reminded_*`) are left out: nobody did anything. */
const BANK_WORK: Record<string, string> = {
  started: "The contractor said they are starting",
  asked: "The contractor asked for the check",
  rejected: "The reviewer did not approve it yet",
  signed: "The reviewer signed the check",
  objected: OBJECTED,
  decided: "BonaWork decided the objection",
};
const BANK_MONEY: Record<string, string> = {
  committed: "The funder committed to pay",
  payment_due: "The payment became due",
  sent: "The funder says the money was sent",
  cannot_pay: "The funder said they cannot pay yet",
  received: "The contractor said money arrived",
  not_received: "The contractor said the money did not arrive",
  ended: "The commitment was ended",
};

type Seat = "funder" | "contractor" | "reviewer";
type EscrowStep = EscrowCaseRow["transactions"][number]["step"];

const ESCROW_TEXT: Partial<
  Record<EscrowStep, { text: string; seat?: Seat; money?: true }>
> = {
  activate: { text: "The test money was locked", seat: "funder", money: true },
  claim: { text: "The contractor asked for the check", seat: "contractor" },
  verify: { text: "The reviewer signed the check", seat: "reviewer" },
  dispute: { text: OBJECTED },
  resolve_recheck: { text: "BonaWork sent the check back for a fresh look" },
  resolve_refund: {
    text: "BonaWork decided the objection: the test money went back to the funder",
  },
  release: { text: "The test money for the check was released", money: true },
  refund: { text: "The test money went back to the funder", money: true },
};

export const objectionsIn = (steps: RepairStep[]) =>
  steps.filter((s) => s.text === OBJECTED).length;

export async function stepsOf(db: Db, reportId: string): Promise<RepairStep[]> {
  const { users, escrowCases, caseParties, checkRejections, repairQuotes } = schema;
  const [escrows, seats, rejections, quotes, bank] = await Promise.all([
    db.select().from(escrowCases).where(eq(escrowCases.reportId, reportId)),
    db
      .select({
        role: caseParties.role,
        since: caseParties.createdAt,
        label: users.publicLabel,
      })
      .from(caseParties)
      .innerJoin(users, eq(users.id, caseParties.userId))
      .where(eq(caseParties.reportId, reportId)),
    db
      .select({ r: checkRejections, label: users.publicLabel })
      .from(checkRejections)
      .innerJoin(users, eq(users.id, checkRejections.reviewerId))
      .where(eq(checkRejections.reportId, reportId)),
    db
      .select({ q: repairQuotes, label: users.publicLabel })
      .from(repairQuotes)
      .innerJoin(users, eq(users.id, repairQuotes.contractorId))
      .where(eq(repairQuotes.reportId, reportId)),
    bankSteps(db, reportId),
  ]);
  const checkOf = (index: number | null | undefined) =>
    index === 0 || index === 1 ? ((index + 1) as 1 | 2) : null;
  const out: RepairStep[] = [];
  for (const { q, label } of quotes) {
    if (q.status !== "accepted" || !q.decidedAt) continue;
    out.push({
      at: q.decidedAt,
      check: null,
      text: `The school accepted quote ${q.version} from ${label}`,
      by: "School",
      money: false,
    });
  }
  for (const tx of escrows[0]?.transactions ?? []) {
    const known = ESCROW_TEXT[tx.step];
    if (!known) continue;
    const seat = seats.find((s) => s.role === known.seat);
    // A seat filled after the step belongs to someone else. The funder is
    // seated just after the money is locked, and cannot change.
    const held = seat && (seat.role === "funder" || seat.since <= tx.at);
    out.push({
      at: tx.at,
      check: checkOf(tx.index),
      text: known.text,
      by: tx.step === "dispute" ? "School" : held ? seat.label : null,
      money: known.money ?? false,
    });
  }
  // A bank repair's record already holds these.
  for (const { r, label } of bank.length > 0 ? [] : rejections) {
    out.push({
      at: r.createdAt,
      check: checkOf(r.index),
      text: "The reviewer did not approve it yet",
      by: label,
      money: false,
    });
  }
  const ids = [...new Set(bank.flatMap((b) => (b.actorId ? [b.actorId] : [])))];
  const people = ids.length
    ? await db
        .select({ id: users.id, label: users.publicLabel })
        .from(users)
        .where(inArray(users.id, ids))
    : [];
  for (const b of bank) {
    const text = BANK_WORK[b.kind] ?? BANK_MONEY[b.kind];
    if (!text) continue;
    out.push({
      at: b.at,
      check: checkOf(b.index),
      text,
      by: people.find((p) => p.id === b.actorId)?.label ?? null,
      money: b.kind in BANK_MONEY,
    });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
