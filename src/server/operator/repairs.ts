/** The operator's repairs, a page at a time, and how much each reviewer has. */
import { and, count, eq, ilike, notInArray, or, sql, type SQL } from "drizzle-orm";

import { schema, type Db } from "../db";
import { listRepairsForOperator, type OperatorRepair } from "../escrow/mine";
import type { Actor } from "../reports/common";

export const PAGE = 25;
export type Show = "needs" | "objections" | "all";

/** Nothing is left to check: the test escrow is over, or the bank repair was stopped. */
const settled = sql`(exists (select 1 from escrow_cases e
  where e.report_id = ${schema.reports.id} and e.watch = false)
  or exists (select 1 from bank_commitments c
  where c.report_id = ${schema.reports.id} and c.reopened = false
    and c.ended_at is not null))`;

/** Both ways of paying record an objection here. */
const objected = sql`exists (select 1 from repair_disputes d
  where d.report_id = ${schema.reports.id} and d.status = 'open')`;

/** Priced, still going, and nobody is assigned to check it. */
const needsReviewer = and(
  notInArray(schema.reports.status, ["rejected", "verified"]),
  sql`exists (select 1 from repair_budgets b where b.report_id = ${schema.reports.id})`,
  sql`not exists (select 1 from case_parties p
    where p.report_id = ${schema.reports.id} and p.role = 'reviewer')`,
  sql`not ${settled}`,
);

const WHERE: Record<Show, SQL | undefined> = {
  needs: or(objected, needsReviewer),
  objections: objected,
  all: undefined,
};

/** A search box's text as a LIKE pattern, with its wildcards taken literally. */
export const likeText = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function countOf(db: Db, where: SQL | undefined): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(schema.reports)
    .innerJoin(
      schema.institutions,
      eq(schema.institutions.id, schema.reports.institutionId),
    )
    .where(and(eq(schema.institutions.sample, false), where));
  return row.n;
}

export const countNeedsOperator = (db: Db) => countOf(db, WHERE.needs);

export type RepairPage = {
  repairs: OperatorRepair[];
  /** How many match, on every page together. */
  total: number;
  counts: Record<Show, number>;
};

export async function operatorRepairPage(
  db: Db,
  actor: Actor & { operator: boolean },
  input: { show: Show; q?: string; offset?: number },
): Promise<RepairPage> {
  const q = input.q?.trim();
  const search = q
    ? or(
        ilike(schema.reports.reference, likeText(q)),
        ilike(schema.reports.title, likeText(q)),
        ilike(schema.institutions.name, likeText(q)),
      )
    : undefined;
  const where = and(WHERE[input.show], search);
  const [repairs, total, needs, objections, all] = await Promise.all([
    listRepairsForOperator(db, actor, {
      where,
      // The oldest report first, when something is waiting.
      oldestFirst: input.show !== "all",
      limit: PAGE,
      offset: input.offset ?? 0,
    }),
    countOf(db, where),
    countOf(db, WHERE.needs),
    countOf(db, WHERE.objections),
    countOf(db, undefined),
  ]);
  return { repairs, total, counts: { needs, objections, all } };
}

/** Repairs each reviewer is assigned to that are still going, by account id. */
export async function reviewerLoad(db: Db): Promise<Map<string, number>> {
  const rows = await db
    .select({ id: schema.caseParties.userId, n: count() })
    .from(schema.caseParties)
    .innerJoin(schema.reports, eq(schema.reports.id, schema.caseParties.reportId))
    .where(
      and(
        eq(schema.caseParties.role, "reviewer"),
        notInArray(schema.reports.status, ["rejected", "verified"]),
        sql`not ${settled}`,
      ),
    )
    .groupBy(schema.caseParties.userId);
  return new Map(rows.map((r) => [r.id, r.n]));
}
