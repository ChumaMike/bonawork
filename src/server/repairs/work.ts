/**
 * The contractor's, reviewer's and funder's own work: each repair from
 * `listMyRepairs`, with its two checks in detail when the person is seated on
 * it. A repair that is only open to a funder carries no detail.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";

import type { EscrowCaseRow, RepairBudgetRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { checkStates, listMyRepairs, type MyRepair } from "../escrow/mine";
import { DEFAULT_CHECK_DAYS, readPilotTimings } from "../escrow/timings";
import type { Actor } from "../reports/common";
import { paymentsFor, type PaymentState, type WorkStage } from "./payments";

export type WorkCheck = {
  check: 1 | 2;
  work: WorkStage;
  /** Null for a reviewer, and once a test-rand check has settled. */
  payment: PaymentState | null;
  /** How a test-rand check ended. */
  settled: "released" | "returned" | null;
  amountCents: number | null;
  deadline: string | null;
  /** The school may object until then. */
  objectUntil: string | null;
  payBy: string | null;
  late: boolean;
  /** What the reviewer asked to be put right, until the check is asked for again. */
  fix: { text: string; at: string } | null;
  /** How many files the contractor and the reviewer added to this check. */
  files: { contractor: number; reviewer: number };
  /** Earlier visits that ended "not approved", oldest first. */
  visits: { at: string; by: string; text: string }[];
};

export type WorkRepair = MyRepair & {
  checks: [WorkCheck, WorkCheck] | null;
  /** The contractor's own latest quote. */
  quote: {
    version: number;
    status: "sent" | "changes_asked" | "accepted" | "replaced";
    reason: string | null;
  } | null;
};

export const ESCROW_WORK = {
  pending: "waiting",
  claimed: "asked",
  verified: "signed",
  disputed: "objected",
  released: "signed",
  refunded: "ended",
} as const;

export const settledOf = (state: keyof typeof ESCROW_WORK) =>
  state === "released" ? "released" : state === "refunded" ? "returned" : null;

/** A test-rand check's deadline, worked out again from the escrow's start. */
function escrowDeadline(
  escrow: EscrowCaseRow,
  budget: RepairBudgetRow | undefined,
  index: 0 | 1,
): string {
  const key = index === 0 ? "check1Days" : "check2Days";
  const days = budget?.[key] ?? DEFAULT_CHECK_DAYS[key];
  const start = Date.parse(escrow.createdAt) + readPilotTimings().fundingSeconds * 1000;
  return new Date(start + days * 86_400_000).toISOString();
}

export async function myWork(db: Db, actor: Actor): Promise<WorkRepair[]> {
  if (!["buyer", "supplier", "independent_reviewer"].includes(actor.role)) return [];
  const repairs = await listMyRepairs(db, actor);
  const ids = repairs.filter((r) => r.yours !== null).map((r) => r.id);
  if (ids.length === 0) return repairs.map((r) => ({ ...r, checks: null, quote: null }));
  const { escrowCases, repairBudgets, checkRejections, evidenceCommitments } = schema;
  const { repairQuotes, users } = schema;
  const [payments, escrows, budgets, rejections, files, quotes] = await Promise.all([
    paymentsFor(db, ids),
    db.select().from(escrowCases).where(inArray(escrowCases.reportId, ids)),
    db.select().from(repairBudgets).where(inArray(repairBudgets.reportId, ids)),
    // INTEGRATION (Tab 5): bank repairs keep the reviewer's words in `bank_notes`.
    db
      .select({ r: checkRejections, label: users.publicLabel })
      .from(checkRejections)
      .innerJoin(users, eq(users.id, checkRejections.reviewerId))
      .where(inArray(checkRejections.reportId, ids))
      .orderBy(asc(checkRejections.createdAt)),
    db
      .select({
        reportId: evidenceCommitments.reportId,
        milestone: evidenceCommitments.milestone,
        document: evidenceCommitments.document,
      })
      .from(evidenceCommitments)
      .where(inArray(evidenceCommitments.reportId, ids)),
    db
      .select()
      .from(repairQuotes)
      .where(
        and(inArray(repairQuotes.reportId, ids), eq(repairQuotes.contractorId, actor.id)),
      )
      .orderBy(desc(repairQuotes.version)),
  ]);
  const reviewer = actor.role === "independent_reviewer";

  function checksOf(repair: MyRepair): WorkRepair["checks"] {
    const payment = payments.get(repair.id);
    const escrow = escrows.find((e) => e.reportId === repair.id);
    const states = escrow ? checkStates(escrow) : null;
    if (!payment && !states?.activated) return null;
    const one = (index: 0 | 1): WorkCheck => {
      const past = rejections.filter(
        ({ r }) => r.reportId === repair.id && r.index === index,
      );
      const last = past.at(-1)?.r;
      const here = files.filter((f) => f.reportId === repair.id && f.milestone === index);
      const shared = {
        check: (index + 1) as 1 | 2,
        files: {
          contractor: here.filter((f) =>
            ["delivery", "progress", "completion"].includes(f.document ?? ""),
          ).length,
          reviewer: here.filter((f) => f.document === "inspection").length,
        },
        visits: past.map(({ r, label }) => ({
          at: r.createdAt,
          by: label,
          text: r.reasons,
        })),
      };
      const fix = last ? { text: last.reasons, at: last.createdAt } : null;
      if (payment) {
        const c = payment.checks[index];
        return {
          ...shared,
          work: c.work,
          payment: reviewer ? null : c.state,
          settled: null,
          amountCents: reviewer ? null : c.amountCents,
          deadline: c.deadline,
          objectUntil: c.objectUntil,
          payBy: reviewer ? null : c.payBy,
          late: !reviewer && c.late,
          fix: c.work === "fix_needed" ? fix : null,
        };
      }
      const { state, claims } = states!.checks[index];
      const fixNeeded = state === "claimed" && last?.claimCount === claims;
      const signed = escrow!.transactions.findLast(
        (t) => t.step === "verify" && t.index === index,
      );
      const settled = settledOf(state);
      return {
        ...shared,
        work: fixNeeded ? "fix_needed" : ESCROW_WORK[state],
        payment: reviewer || settled ? null : "committed",
        settled: reviewer ? null : settled,
        amountCents: reviewer ? null : Number(escrow!.trancheAmounts[index]),
        deadline: escrowDeadline(
          escrow!,
          budgets.find((b) => b.reportId === repair.id),
          index,
        ),
        objectUntil:
          state === "verified" && signed
            ? new Date(
                Date.parse(signed.at) + escrow!.challengeSeconds * 1000,
              ).toISOString()
            : null,
        payBy: null,
        late: false,
        fix: fixNeeded ? fix : null,
      };
    };
    return [one(0), one(1)];
  }

  return repairs.map((repair) => {
    if (repair.yours === null) return { ...repair, checks: null, quote: null };
    const quote = quotes.find((q) => q.reportId === repair.id);
    return {
      ...repair,
      checks: checksOf(repair),
      quote: quote
        ? { version: quote.version, status: quote.status, reason: quote.reason }
        : null,
    };
  });
}
