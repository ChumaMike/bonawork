/**
 * Adding many schools from an official list. An imported school is listed as
 * not taking part until an operator records that it agreed. A school already
 * listed is never changed, so the same file can be run twice.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { emisKey, type SchoolRow } from "@/features/schools/csv";

import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { newId, nowIso, requireInstitutionRow } from "./common";

interface OperatorActor {
  id: string;
  operator: boolean;
  test?: boolean;
}

/** One fixed number for the lock that lets one import run at a time. */
const IMPORT_LOCK = 7_240_919;

function requireRealOperator(actor: OperatorActor): void {
  if (!actor.operator || actor.test) {
    throw new HttpError("forbidden", "Only an operator can do this.");
  }
}

const sameName = (name: string, province: string) =>
  `${province}:${name.toLowerCase().replace(/\s+/g, " ").trim()}`;

export interface ImportResult {
  /** Added, or in a preview the number that would be. */
  added: number;
  /** Already listed under the same EMIS number. */
  listed: number;
  /** Left out: a school with this name and province is listed without an EMIS number. */
  unsure: { emis: string; name: string }[];
}

export async function importSchools(
  db: Db,
  input: { actor: OperatorActor; rows: SchoolRow[]; apply: boolean },
): Promise<ImportResult> {
  requireRealOperator(input.actor);
  const t = schema.institutions;
  const rows = [...new Map(input.rows.map((r) => [emisKey(r.emis), r])).values()];
  return db.transaction(async (tx) => {
    // One import at a time, so two cannot both find a school missing.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${IMPORT_LOCK})`);
    const key = sql<string>`ltrim(${t.externalRef}, '0')`;
    const numbered = await tx
      .select({ key })
      .from(t)
      .where(
        and(
          eq(t.sample, false),
          inArray(
            key,
            rows.map((r) => emisKey(r.emis)),
          ),
        ),
      );
    const known = new Set(numbered.map((r) => r.key));
    const unnumbered = await tx
      .select({ name: t.name, province: t.province })
      .from(t)
      .where(and(eq(t.sample, false), isNull(t.externalRef)));
    const names = new Set(unnumbered.map((r) => sameName(r.name, r.province)));
    const missing = rows.filter((r) => !known.has(emisKey(r.emis)));
    const isUnsure = (r: SchoolRow) => names.has(sameName(r.name, r.province));
    const fresh = missing.filter((r) => !isUnsure(r));
    if (input.apply && fresh.length > 0) {
      const at = nowIso();
      for (let i = 0; i < fresh.length; i += 500) {
        await tx.insert(t).values(
          fresh.slice(i, i + 500).map((r) => ({
            id: newId(),
            slug: `school-${emisKey(r.emis)}`,
            name: r.name,
            province: r.province,
            district: r.district,
            town: r.town,
            externalRef: r.emis,
            phase: r.phase,
            learnerCount: r.learners,
            participation: "invited" as const,
            sample: false,
            createdAt: at,
          })),
        );
      }
      await tx.insert(schema.adminAudit).values({
        id: newId(),
        actorId: input.actor.id,
        action: "schools_imported",
        subjectType: "school",
        subjectId: null,
        summary: `Imported ${fresh.length} schools from a list. They are not taking part yet.`,
        at,
      });
    }
    return {
      added: fresh.length,
      listed: rows.length - missing.length,
      unsure: missing.filter(isUnsure).map(({ emis, name }) => ({ emis, name })),
    };
  });
}

/** An operator records that a listed school agreed to take part. */
export async function recordSchoolJoined(
  db: Db,
  input: { actor: OperatorActor; schoolId: string },
): Promise<void> {
  requireRealOperator(input.actor);
  await db.transaction(async (tx) => {
    const school = await requireInstitutionRow(tx, input.schoolId);
    if (school.sample) {
      throw new HttpError("conflict", "This is a walk-through school.");
    }
    if (school.participation === "participating") return;
    const at = nowIso();
    await tx
      .update(schema.institutions)
      .set({ participation: "participating", participatingSince: at })
      .where(eq(schema.institutions.id, school.id));
    await tx.insert(schema.adminAudit).values({
      id: newId(),
      actorId: input.actor.id,
      action: "school_joined",
      subjectType: "school",
      subjectId: school.id,
      summary: `Recorded that "${school.name}" agreed to take part.`,
      at,
    });
  });
}
