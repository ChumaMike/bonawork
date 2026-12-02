/**
 * "My repairs": the repairs a real account works on, with where each one
 * stands and what that account does next. Read from the database only (the
 * seats, the confirmed budget and the transactions already sent), so the list
 * never waits on Solana. The repair's own page reads the chain.
 */
import { and, desc, eq, inArray } from "drizzle-orm";

import type {
  CasePartyRole,
  CasePartyRow,
  EscrowCaseRow,
  RepairBudgetRow,
  ReportRow,
} from "../../../database/schema";
import { schema, type Db } from "../db";
import type { Actor } from "../reports/common";

/** Where a repair stands, in the order it moves. */
export type RepairStage =
  | "needs_prices"
  | "needs_funder"
  | "funding"
  | "needs_claim"
  /** The contractor asked for Check 2; the school has not yet said the job is finished. */
  | "needs_school"
  | "needs_check"
  | "waiting_release"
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
};

const has = (row: EscrowCaseRow, step: string, index?: 0 | 1) =>
  row.transactions.some(
    (t) => t.step === step && (index === undefined || t.index === index),
  );

/** The stage a repair is at, from what has been recorded so far. */
export function stageOf(
  report: Pick<ReportRow, "status">,
  budget: RepairBudgetRow | null,
  escrow: EscrowCaseRow | null,
): { stage: RepairStage; check: 1 | 2 | null } {
  if (report.status === "rejected") return { stage: "closed", check: null };
  if (!escrow) {
    return { stage: budget ? "needs_funder" : "needs_prices", check: null };
  }
  if (has(escrow, "refund")) return { stage: "refunded", check: null };
  if (!has(escrow, "activate")) return { stage: "funding", check: null };
  for (const index of [0, 1] as const) {
    const check = (index + 1) as 1 | 2;
    if (has(escrow, "release", index)) continue;
    if (has(escrow, "verify", index)) return { stage: "waiting_release", check };
    if (has(escrow, "claim", index)) {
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

/** Who acts next at each stage. `anyone` can press release after the wait. */
const MOVER: Record<RepairStage, CasePartyRole | "school" | "anyone" | null> = {
  needs_prices: "school",
  needs_funder: "funder",
  funding: "funder",
  needs_claim: "contractor",
  needs_school: "school",
  needs_check: "reviewer",
  waiting_release: "anyone",
  finished: null,
  refunded: null,
  closed: null,
};

const SEAT_FOR_ROLE: Partial<Record<Actor["role"], CasePartyRole>> = {
  buyer: "funder",
  supplier: "contractor",
  independent_reviewer: "reviewer",
};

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
  const worlds = await db
    .select({ id: schema.institutions.id })
    .from(schema.institutions)
    .where(eq(schema.institutions.sample, Boolean(actor.test)));
  if (worlds.length === 0) return [];
  const sameWorld = inArray(
    schema.reports.institutionId,
    worlds.map((w) => w.id),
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
  const budgetOf = new Map(budgets.map((b) => [b.reportId, b]));
  const escrowOf = new Map(escrows.map((e) => [e.reportId, e]));
  const schoolOf = new Map(schools.map((s) => [s.id, s.name]));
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
    const { stage, check } = stageOf(
      report,
      budgetOf.get(report.id) ?? null,
      escrowOf.get(report.id) ?? null,
    );

    let yours: MyRepair["yours"] = isSchool ? "school" : mine ? seat! : null;
    if (!isSchool && !mine) {
      // Not seated: show it only while the seat is open and it is that seat's turn.
      const openToFunder = seat === "funder" && stage === "needs_funder" && !seats.funder;
      if (!openToFunder) continue;
      yours = null;
    }

    const mover = MOVER[stage];
    const yourMove =
      mover === "anyone"
        ? yours !== null
        : mover === "school"
          ? isSchool
          : mover !== null && (yours === mover || (yours === null && mover === seat));
    out.push({
      id: report.id,
      reference: report.reference,
      title: report.title,
      school: schoolOf.get(report.institutionId) ?? "",
      createdAt: report.createdAt,
      stage,
      check,
      totalCents: budgetOf.get(report.id)?.totalCents ?? null,
      yours,
      seats,
      yourMove,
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
): Promise<OperatorRepair[]> {
  if (!actor.operator) return [];
  const real = await db
    .select({ id: schema.institutions.id, name: schema.institutions.name })
    .from(schema.institutions)
    .where(eq(schema.institutions.sample, false));
  if (real.length === 0) return [];
  const schoolOf = new Map(real.map((s) => [s.id, s.name]));
  const reports = await db
    .select()
    .from(schema.reports)
    .where(
      inArray(
        schema.reports.institutionId,
        real.map((s) => s.id),
      ),
    )
    .orderBy(desc(schema.reports.createdAt))
    .limit(300);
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
  const budgetOf = new Map(budgets.map((b) => [b.reportId, b]));
  const escrowOf = new Map(escrows.map((e) => [e.reportId, e]));
  return reports.map((report) => {
    const seats: MyRepair["seats"] = { funder: null, contractor: null, reviewer: null };
    let reviewerId: string | null = null;
    for (const { party, label } of parties) {
      if (party.reportId !== report.id) continue;
      seats[party.role] = label;
      if (party.role === "reviewer") reviewerId = party.userId;
    }
    const { stage, check } = stageOf(
      report,
      budgetOf.get(report.id) ?? null,
      escrowOf.get(report.id) ?? null,
    );
    const live = stage !== "finished" && stage !== "refunded" && stage !== "closed";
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
      yourMove: live && reviewerId === null,
      reviewerId,
      needsReviewer: live && reviewerId === null,
    };
  });
}
