/**
 * Adding a school. Schools are not self-service: an operator adds the school,
 * then invites its administrator. The school shows as participating at once.
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import type { Province } from "@/shared";

import type { InstitutionRow } from "../../../database/schema";
import type { AccountActor } from "../auth/accounts";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { recordAdmin } from "../auth/audit";

export type NewSchool = {
  name: string;
  town: string;
  district: string;
  province: Province;
  phase: InstitutionRow["phase"];
  /** The school's EMIS number, when known. */
  externalRef?: string | null;
  learnerCount?: number | null;
};

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "school";

export async function addSchool(
  db: Db,
  input: { actor: AccountActor; school: NewSchool; now?: number },
): Promise<InstitutionRow> {
  if (!input.actor.operator) {
    throw new HttpError("forbidden", "Only an operator can add a school.");
  }
  const { school } = input;
  const at = new Date(input.now ?? Date.now()).toISOString();
  const externalRef = school.externalRef?.trim() || null;
  if (externalRef) {
    const [same] = await db
      .select({ name: schema.institutions.name })
      .from(schema.institutions)
      .where(eq(schema.institutions.externalRef, externalRef))
      .limit(1);
    if (same) {
      throw new HttpError("conflict", `${same.name} already uses that EMIS number.`);
    }
  }
  const base = slugOf(school.name);
  let slug = base;
  for (let n = 2; ; n++) {
    const [taken] = await db
      .select({ id: schema.institutions.id })
      .from(schema.institutions)
      .where(eq(schema.institutions.slug, slug))
      .limit(1);
    if (!taken) break;
    slug = `${base}-${n}`;
  }
  const row: InstitutionRow = {
    id: randomUUID(),
    slug,
    kind: "school",
    name: school.name.trim(),
    province: school.province,
    district: school.district.trim(),
    town: school.town.trim(),
    externalRef,
    phase: school.phase,
    learnerCount: school.learnerCount ?? null,
    participation: "participating",
    participatingSince: at,
    about: "",
    sample: false,
    createdAt: at,
  };
  await db.insert(schema.institutions).values(row);
  await recordAdmin(db, {
    actorId: input.actor.id,
    action: "school_added",
    subjectType: "school",
    subjectId: row.id,
    summary: `Added the school "${row.name}".`,
    now: input.now,
  });
  return row;
}
