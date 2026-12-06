/** Search and paging in the database for schools and the public feed. */
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  or,
  sql,
  type AnyColumn,
} from "drizzle-orm";

import type { ReportCategory, ReportStatus } from "@/shared";

import type { InstitutionRow, ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { DEMO_TEMPLATE } from "../demo/guided";
import { CATEGORY_TITLE } from "./publication";

export const PAGE_SIZE = 24;

/** The words someone typed, each as a "contains" pattern. */
const patterns = (text: string | undefined): { word: string; like: string }[] =>
  (text ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 200)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((word) => ({ word, like: `%${word.replace(/[\\%_]/g, "\\$&")}%` }));

export interface Page<T> {
  rows: T[];
  total: number;
}

/** Schools by name, town, district or EMIS number. The ones taking part come first. */
export async function searchSchools(
  db: Db,
  input: { text?: string; page?: number },
): Promise<Page<InstitutionRow>> {
  const t = schema.institutions;
  const where = and(
    ...patterns(input.text).map(({ like }) =>
      or(
        ilike(t.name, like),
        ilike(t.town, like),
        ilike(t.district, like),
        ilike(t.externalRef, like),
      ),
    ),
  );
  const rows = await db
    .select()
    .from(t)
    .where(where)
    // "participating" sorts after "invited", so descending puts it first.
    .orderBy(desc(t.participation), asc(t.name), asc(t.id))
    .limit(PAGE_SIZE)
    .offset((input.page ?? 0) * PAGE_SIZE);
  const [{ n }] = await db.select({ n: count() }).from(t).where(where);
  return { rows, total: Number(n) };
}

/**
 * The public feed. Search reads only what the public can read: matching on
 * private words would tell anyone who types a name whether a report holds it.
 */
export async function searchReports(
  db: Db,
  input: {
    text?: string;
    institutionId?: string;
    status?: ReportStatus;
    category?: ReportCategory;
    sort?: "recent" | "most_affected";
    page?: number;
  },
): Promise<Page<ReportRow>> {
  const r = schema.reports;
  const i = schema.institutions;
  const m = schema.reportModeration;
  const shown = (original: AnyColumn, approved: AnyColumn) =>
    sql`case when ${i.sample} then ${original} when ${m.state} = 'approved' then ${approved} else '' end`;
  const words = patterns(input.text).map(({ word, like }) => {
    const kinds = (Object.keys(CATEGORY_TITLE) as ReportCategory[]).filter((c) =>
      CATEGORY_TITLE[c].toLowerCase().includes(word),
    );
    return or(
      sql`${shown(r.title, m.publicTitle)} ilike ${like}`,
      sql`${shown(r.location, m.publicLocation)} ilike ${like}`,
      ilike(i.name, like),
      ilike(i.town, like),
      ilike(r.reference, like),
      // A report still waiting is shown under its category's title.
      kinds.length
        ? and(
            eq(i.sample, false),
            sql`${m.state} is distinct from 'approved'`,
            inArray(r.category, kinds),
          )
        : undefined,
    );
  });
  const where = and(
    input.institutionId ? eq(r.institutionId, input.institutionId) : undefined,
    input.status ? eq(r.status, input.status) : undefined,
    input.category ? eq(r.category, input.category) : undefined,
    or(eq(i.sample, true), sql`${m.state} is distinct from 'declined'`),
    // Of the walk-through's copies of one repair, only the newest is listed.
    sql`(not ${i.sample} or ${r.title} <> ${DEMO_TEMPLATE.title} or ${r.id} = (
      select w.id from reports w join institutions wi on wi.id = w.institution_id
      where wi.sample and w.title = ${DEMO_TEMPLATE.title}
      order by w.created_at desc, w.id limit 1))`,
    ...words,
  );
  const rows = await db
    .select({ report: r })
    .from(r)
    .innerJoin(i, eq(i.id, r.institutionId))
    .leftJoin(m, eq(m.reportId, r.id))
    .where(where)
    .orderBy(
      ...(input.sort === "most_affected" ? [desc(r.endorsementCount)] : []),
      desc(r.updatedAt),
      desc(r.id),
    )
    .limit(PAGE_SIZE)
    .offset((input.page ?? 0) * PAGE_SIZE);
  const [{ n }] = await db
    .select({ n: count() })
    .from(r)
    .innerJoin(i, eq(i.id, r.institutionId))
    .leftJoin(m, eq(m.reportId, r.id))
    .where(where);
  return { rows: rows.map((row) => row.report), total: Number(n) };
}
