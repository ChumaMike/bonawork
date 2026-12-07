/**
 * "My repairs": the repairs a real account works on, with where each one
 * stands and what that account does next. Read from the database only (the
 * seats, the confirmed budget and the transactions already sent), so the list
 * never waits on Solana. The repair's own page reads the chain.
 */
import { and, asc, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";

import type {
  CasePartyRole,
  CasePartyRow,
  EscrowCaseRow,
  RepairBudgetRow,
  ReportRow,
} from "../../../database/schema";
import { schema, type Db } from "../db";
import { paymentsFor, type RepairPayment } from "../repairs/payments";
import type { Actor } from "../reports/common";
import {
  isSafetyConcern,
  moderationOf,
  originalReaders,
  wordingFor,
} from "../reports/publication";

/** Where a repair stands, in the order it moves. */
export type RepairStage =
  | "needs_prices"
  | "needs_funder"
  | "funding"
  | "needs_claim"
  /** The contractor asked for Check 2; the school has not yet said the job is finished. */
  | "needs_school"
  | "needs_check"
  /** The reviewer did not approve; the contractor has to put it right and ask again. */
  | "needs_fix"
  | "waiting_release"
  /** The school objected to a signed check; an operator decides. */
  | "disputed"
  /** Bank repairs: the funder committed; the contractor has not said they are starting. */
  | "needs_start"
  /** Bank repairs: the check is signed and the school's time to object has passed. */
  | "payment_due"
  | "payment_sent"
  | "payment_problem"
  /** Bank repairs: stopped, so the rest will not be paid. */
  | "ended"
  | "finished"
  | "refunded"
  | "closed";

export type MyRepair = {
  id: string;
  reference: string;
  title: string;
  school: string;
  createdAt: string;
  stage: RepairStage;
  /** 1 or 2 while a check is being asked for, checked or released. */
  check: 1 | 2 | null;
  totalCents: number | null;
  /** The seat this account holds, `school` for the repair's own school, or null when it is only open to them. */
  yours: CasePartyRole | "school" | null;
  /** Whether each seat is filled, and by which public label. */
  seats: Record<CasePartyRole, string | null>;
  /** True when this account is the one who acts next. */
  yourMove: boolean;
  /** True when the funder pays the contractor by bank; false for test rand. */
  bank: boolean;
  /** Who the repair is waiting for, and since when. Null when nobody has to act. */
  waitingFor: Waiting;
  since: string;
};

export type Waiting = CasePartyRole | "school" | "operator" | "anyone" | null;

/** Where one check stands, from the transactions sent so far, in order. */
export type CheckState = {
  state: "pending" | "claimed" | "verified" | "disputed" | "released" | "refunded";
  /** How many times the contractor has asked for this check. */
  claims: number;
};

/**
 * Replays an escrow's transactions. A decided dispute can send a signed check
 * back to "claimed", so the latest step decides, not whether a step ever
 * happened.
 */
export function checkStates(escrow: Pick<EscrowCaseRow, "transactions">): {
  activated: boolean;
  checks: [CheckState, CheckState];
} {
  const checks: [CheckState, CheckState] = [
    { state: "pending", claims: 0 },
    { state: "pending", claims: 0 },
  ];
  let activated = false;
  for (const tx of escrow.transactions) {
    if (tx.step === "activate") activated = true;
    if (tx.index !== 0 && tx.index !== 1) continue;
    const check = checks[tx.index];
    switch (tx.step) {
      case "claim":
        check.state = "claimed";
        check.claims += 1;
        break;
      case "verify":
        check.state = "verified";
        break;
      case "dispute":
        check.state = "disputed";
        break;
      case "resolve_recheck":
        check.state = "claimed";
        break;
      case "release":
        check.state = "released";
        break;
      case "refund":
      case "resolve_refund":
        check.state = "refunded";
        break;
    }
  }
  return { activated, checks };
}

/** A reviewer's "not approved" for a check, as far as the stage needs it. */
export type RejectionMark = { index: number; claimCount: number };

/** The stage a repair is at, from what has been recorded so far. */
export function stageOf(
  report: Pick<ReportRow, "status">,
  budget: RepairBudgetRow | null,
  escrow: EscrowCaseRow | null,
  rejections: RejectionMark[] = [],
): { stage: RepairStage; check: 1 | 2 | null } {
  if (report.status === "rejected") return { stage: "closed", check: null };
  if (!escrow) {
    return { stage: budget ? "needs_funder" : "needs_prices", check: null };
  }
  const { activated, checks } = checkStates(escrow);
  if (!activated) return { stage: "funding", check: null };
  for (const index of [0, 1] as const) {
    const check = (index + 1) as 1 | 2;
    const { state, claims } = checks[index];
    if (state === "released") continue;
    // Check 1 refunded means Check 2 goes back too: the repair is over.
    if (state === "refunded") return { stage: "refunded", check };
    if (state === "disputed") return { stage: "disputed", check };
    if (state === "verified") return { stage: "waiting_release", check };
    if (state === "claimed") {
      // Not approved since the contractor last asked: theirs to put right.
      if (rejections.some((r) => r.index === index && r.claimCount === claims)) {
        return { stage: "needs_fix", check };
      }
      // Check 2 is the end of the job: the school says it is finished first,
      // which is what makes the reviewer's sign-off a verification.
      const schoolSaid =
        report.status === "repair_claimed" || report.status === "verified";
      return {
        stage: index === 1 && !schoolSaid ? "needs_school" : "needs_check",
        check,
      };
    }
    return { stage: "needs_claim", check };
  }
  return { stage: "finished", check: null };
}

/** The stage of a repair a funder pays by bank, from its two checks. */
export function bankStageOf(
  report: Pick<ReportRow, "status">,
  payment: RepairPayment,
): { stage: RepairStage; check: 1 | 2 | null; next: Waiting } {
  if (report.status === "rejected") return { stage: "closed", check: null, next: null };
  for (const index of [0, 1] as const) {
    const { state, work, next } = payment.checks[index];
    const check = (index + 1) as 1 | 2;
    if (state === "contractor_confirmed") continue;
    if (state === "payment_due") return { stage: "payment_due", check, next };
    if (state === "funder_says_sent") return { stage: "payment_sent", check, next };
    if (state === "problem_reported") return { stage: "payment_problem", check, next };
    if (work === "ended") return { stage: "ended", check, next: null };
    if (!payment.started) return { stage: "needs_start", check, next: "contractor" };
    if (work === "asked") {
      const stage = next === "school" ? "needs_school" : "needs_check";
      return { stage, check, next };
    }
    const stage = (
      {
        waiting: "needs_claim",
        fix_needed: "needs_fix",
        signed: "waiting_release",
        objected: "disputed",
      } as const
    )[work];
    return { stage, check, next };
  }
  return { stage: "finished", check: null, next: null };
}

/** Where a repair stands, whichever way it is paid. */
function standingNow(
  report: ReportRow,
  budget: RepairBudgetRow | null,
  escrow: EscrowCaseRow | null,
  rejections: RejectionMark[],
  payment: RepairPayment | undefined,
) {
  if (payment) {
    // A repair's `updatedAt` moves with every step on it.
    return { ...bankStageOf(report, payment), bank: true, since: report.updatedAt };
  }
  const { stage, check } = stageOf(report, budget, escrow, rejections);
  const last = escrow?.transactions.at(-1)?.at ?? escrow?.createdAt;
  // The school saying "finished" and a "not approved" are not transactions.
  const since =
    stage === "needs_fix" || (stage === "needs_check" && check === 2)
      ? report.updatedAt
      : (last ?? budget?.confirmedAt ?? report.createdAt);
  return { stage, check, next: MOVER[stage], bank: false, since };
}

/** Who acts next at each stage. `anyone` can press release after the wait. */
const MOVER: Record<RepairStage, Waiting> = {
  needs_prices: "school",
  needs_funder: "funder",
  funding: "funder",
  needs_claim: "contractor",
  needs_school: "school",
  needs_check: "reviewer",
  needs_fix: "contractor",
  waiting_release: "anyone",
  // An operator decides; none of the repair's own people can move it.
  disputed: "operator",
  // Bank stages: `bankStageOf` says who is next.
  needs_start: "contractor",
  payment_due: "funder",
  payment_sent: "contractor",
  payment_problem: null,
  ended: null,
  finished: null,
  refunded: null,
  closed: null,
};

const SEAT_FOR_ROLE: Partial<Record<Actor["role"], CasePartyRole>> = {
  buyer: "funder",
  supplier: "contractor",
  independent_reviewer: "reviewer",
};

/** The reviewers' "not approved" marks for these repairs, by repair. */
export async function rejectionMarks(
  db: Db,
  reportIds: string[],
): Promise<Map<string, RejectionMark[]>> {
  const out = new Map<string, RejectionMark[]>();
  if (reportIds.length === 0) return out;
  const rows = await db
    .select({
      reportId: schema.checkRejections.reportId,
      index: schema.checkRejections.index,
      claimCount: schema.checkRejections.claimCount,
    })
    .from(schema.checkRejections)
    .where(inArray(schema.checkRejections.reportId, reportIds));
  for (const row of rows) {
    out.set(row.reportId, [...(out.get(row.reportId) ?? []), row]);
  }
  return out;
}

/**
 * The repairs for this account:
 *   - a school: every repair at its own school;
 *   - a funder: the ones it funds, and the ones priced and waiting for a funder;
 *   - a contractor: the ones the school named it on;
 *   - a reviewer: the ones the operator assigned to it.
 * Sample schools' repairs (the walk-through) are left out for real accounts.
 */
export async function listMyRepairs(db: Db, actor: Actor): Promise<MyRepair[]> {
  const seat = SEAT_FOR_ROLE[actor.role];
  const isSchool = actor.role === "school_admin" && actor.institutionId !== null;
  if (!seat && !isSchool) return [];

  // Real accounts never see sample schools' repairs, and the other way round.
  const sameWorld = inArray(
    schema.reports.institutionId,
    db
      .select({ id: schema.institutions.id })
      .from(schema.institutions)
      .where(eq(schema.institutions.sample, Boolean(actor.test))),
  );
  let reports: ReportRow[];
  if (isSchool) {
    reports = await db
      .select()
      .from(schema.reports)
      .where(and(eq(schema.reports.institutionId, actor.institutionId!), sameWorld))
      .orderBy(desc(schema.reports.createdAt))
      .limit(200);
  } else {
    // Seated repairs, plus the ones open to this kind of account.
    const seated = await db
      .select({ reportId: schema.caseParties.reportId })
      .from(schema.caseParties)
      .where(
        and(eq(schema.caseParties.userId, actor.id), eq(schema.caseParties.role, seat!)),
      );
    // Funders also see priced repairs that have no funder yet. Reviewers see
    // only the repairs they were assigned.
    const open =
      seat === "funder"
        ? await db
            .select({ reportId: schema.repairBudgets.reportId })
            .from(schema.repairBudgets)
            .leftJoin(
              schema.caseParties,
              and(
                eq(schema.caseParties.reportId, schema.repairBudgets.reportId),
                eq(schema.caseParties.role, "funder"),
              ),
            )
            .where(isNull(schema.caseParties.id))
            .orderBy(desc(schema.repairBudgets.confirmedAt))
            .limit(200)
        : [];
    const ids = [...new Set([...seated, ...open].map((r) => r.reportId))];
    if (ids.length === 0) return [];
    reports = await db
      .select()
      .from(schema.reports)
      .where(and(inArray(schema.reports.id, ids), sameWorld))
      .orderBy(desc(schema.reports.createdAt))
      .limit(200);
  }
  if (reports.length === 0) return [];

  const ids = reports.map((r) => r.id);
  const [budgets, escrows, parties, schools] = await Promise.all([
    db
      .select()
      .from(schema.repairBudgets)
      .where(inArray(schema.repairBudgets.reportId, ids)),
    db.select().from(schema.escrowCases).where(inArray(schema.escrowCases.reportId, ids)),
    db
      .select({ party: schema.caseParties, label: schema.users.publicLabel })
      .from(schema.caseParties)
      .innerJoin(schema.users, eq(schema.users.id, schema.caseParties.userId))
      .where(inArray(schema.caseParties.reportId, ids)),
    db
      .select({ id: schema.institutions.id, name: schema.institutions.name })
      .from(schema.institutions)
      .where(
        inArray(schema.institutions.id, [
          ...new Set(reports.map((r) => r.institutionId)),
        ]),
      ),
  ]);
  const payments = await paymentsFor(db, ids);
  const budgetOf = new Map(budgets.map((b) => [b.reportId, b]));
  const escrowOf = new Map(escrows.map((e) => [e.reportId, e]));
  const schoolOf = new Map(schools.map((s) => [s.id, s.name]));
  const rejectionsOf = await rejectionMarks(db, ids);
  const moderation = await moderationOf(db, ids);
  const readers = await originalReaders(db, reports, moderation);
  const partiesOf = new Map<string, { party: CasePartyRow; label: string }[]>();
  for (const row of parties) {
    const list = partiesOf.get(row.party.reportId) ?? [];
    list.push(row);
    partiesOf.set(row.party.reportId, list);
  }

  const out: MyRepair[] = [];
  for (const report of reports) {
    const seats: MyRepair["seats"] = { funder: null, contractor: null, reviewer: null };
    let mine = false;
    for (const { party, label } of partiesOf.get(report.id) ?? []) {
      seats[party.role] = label;
      if (party.userId === actor.id && party.role === seat) mine = true;
    }
    const { stage, check, next, bank, since } = standingNow(
      report,
      budgetOf.get(report.id) ?? null,
      escrowOf.get(report.id) ?? null,
      rejectionsOf.get(report.id) ?? [],
      payments.get(report.id),
    );

    let yours: MyRepair["yours"] = isSchool ? "school" : mine ? seat! : null;
    if (!isSchool && !mine) {
      // Not seated: show it only while the seat is open and it is that seat's turn.
      const openToFunder = seat === "funder" && stage === "needs_funder" && !seats.funder;
      if (!openToFunder) continue;
      yours = null;
    }
    // A safety concern is not a repair. Work already under way stays with its
    // own people, so the job and its money are never stuck.
    const underway = partiesOf.has(report.id) || escrowOf.has(report.id);
    if (isSafetyConcern(moderation.get(report.id)) && (!yours || !underway)) continue;

    const mover = next;
    const yourMove =
      mover === "anyone"
        ? yours !== null
        : mover === "school"
          ? isSchool
          : mover !== null && (yours === mover || (yours === null && mover === seat));
    out.push({
      id: report.id,
      reference: report.reference,
      // A funder looking for a repair to fund reads the public wording.
      title: readers.get(report.id)?.has(actor.id)
        ? report.title
        : wordingFor(
            report,
            { sample: Boolean(actor.test) },
            moderation.get(report.id) ?? null,
          ).title,
      school: schoolOf.get(report.institutionId) ?? "",
      createdAt: report.createdAt,
      stage,
      check,
      totalCents: budgetOf.get(report.id)?.totalCents ?? null,
      yours,
      seats,
      yourMove,
      bank,
      waitingFor: next,
      since,
    });
  }
  return out;
}

export type OperatorRepair = MyRepair & {
  /** The assigned reviewer's account id, for the operator's assign form. */
  reviewerId: string | null;
  /** True when a reviewer is the next thing this repair needs. */
  needsReviewer: boolean;
};

/**
 * Every real repair, for the operator: where it stands, who holds each seat,
 * and whether it is waiting for a reviewer to be assigned.
 */
export async function listRepairsForOperator(
  db: Db,
  actor: Actor & { operator: boolean },
  page: { where?: SQL; oldestFirst?: boolean; limit?: number; offset?: number } = {},
): Promise<OperatorRepair[]> {
  if (!actor.operator) return [];
  const order = page.oldestFirst ? asc : desc;
  const rows = await db
    .select({ report: schema.reports, school: schema.institutions.name })
    .from(schema.reports)
    .innerJoin(
      schema.institutions,
      eq(schema.institutions.id, schema.reports.institutionId),
    )
    .where(and(eq(schema.institutions.sample, false), page.where))
    .orderBy(order(schema.reports.createdAt), order(schema.reports.id))
    .limit(page.limit ?? 300)
    .offset(page.offset ?? 0);
  const reports = rows.map((row) => row.report);
  const schoolOf = new Map(rows.map((row) => [row.report.institutionId, row.school]));
  if (reports.length === 0) return [];
  const ids = reports.map((r) => r.id);
  const [budgets, escrows, parties] = await Promise.all([
    db
      .select()
      .from(schema.repairBudgets)
      .where(inArray(schema.repairBudgets.reportId, ids)),
    db.select().from(schema.escrowCases).where(inArray(schema.escrowCases.reportId, ids)),
    db
      .select({ party: schema.caseParties, label: schema.users.publicLabel })
      .from(schema.caseParties)
      .innerJoin(schema.users, eq(schema.users.id, schema.caseParties.userId))
      .where(inArray(schema.caseParties.reportId, ids)),
  ]);
  const payments = await paymentsFor(db, ids);
  const budgetOf = new Map(budgets.map((b) => [b.reportId, b]));
  const escrowOf = new Map(escrows.map((e) => [e.reportId, e]));
  const rejectionsOf = await rejectionMarks(db, ids);
  const moderation = await moderationOf(db, ids);
  const listed = reports.filter(
    (r) =>
      !isSafetyConcern(moderation.get(r.id)) ||
      escrowOf.has(r.id) ||
      parties.some(({ party }) => party.reportId === r.id),
  );
  return listed.map((report) => {
    const seats: MyRepair["seats"] = { funder: null, contractor: null, reviewer: null };
    let reviewerId: string | null = null;
    for (const { party, label } of parties) {
      if (party.reportId !== report.id) continue;
      seats[party.role] = label;
      if (party.role === "reviewer") reviewerId = party.userId;
    }
    const { stage, check, next, bank, since } = standingNow(
      report,
      budgetOf.get(report.id) ?? null,
      escrowOf.get(report.id) ?? null,
      rejectionsOf.get(report.id) ?? [],
      payments.get(report.id),
    );
    const over = ["finished", "refunded", "closed", "ended"].includes(stage);
    // A report nobody has priced is not a job yet, so it needs no reviewer.
    const needsReviewer = !over && stage !== "needs_prices" && reviewerId === null;
    return {
      id: report.id,
      reference: report.reference,
      title: report.title,
      school: schoolOf.get(report.institutionId) ?? "",
      createdAt: report.createdAt,
      stage,
      check,
      totalCents: budgetOf.get(report.id)?.totalCents ?? null,
      yours: null,
      seats,
      yourMove: needsReviewer || stage === "disputed",
      bank,
      waitingFor: next,
      since,
      reviewerId,
      needsReviewer,
    };
  });
}
