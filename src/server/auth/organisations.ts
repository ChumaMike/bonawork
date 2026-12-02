/**
 * Funder, contractor and reviewer organisations. (A school is an
 * institution.) An operator adds an organisation and invites its first
 * administrator; the administrator invites colleagues, who wait for an
 * operator's approval.
 *
 * Belonging to an organisation gives no access to any repair. A person works
 * on a repair only through their own seat on it. Membership says who someone
 * works for, lets an administrator see and grow their own team, and nothing
 * else.
 */
import { randomUUID } from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";

import type { UserRole } from "@/shared";

import {
  ORGANISATION_KINDS,
  type OrganisationKind,
  type OrganisationRow,
} from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { isTestEmail } from "../reports/common";
import { recordAdmin } from "./audit";

export { ORGANISATION_KINDS, type OrganisationKind };

/** The account role each kind of organisation holds. */
export const ORGANISATION_ROLE: Record<OrganisationKind, UserRole> = {
  funder: "buyer",
  contractor: "supplier",
  reviewer: "independent_reviewer",
};

export async function findOrganisation(
  db: Db,
  id: string,
): Promise<OrganisationRow | null> {
  const [row] = await db
    .select()
    .from(schema.organisations)
    .where(eq(schema.organisations.id, id))
    .limit(1);
  return row ?? null;
}

/** An operator adds an organisation. Names are unique within a kind. */
export async function addOrganisation(
  db: Db,
  input: {
    actor: { id: string; operator: boolean };
    kind: OrganisationKind;
    name: string;
  },
): Promise<OrganisationRow> {
  if (!input.actor.operator) {
    throw new HttpError("forbidden", "Only an operator can add an organisation.");
  }
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 120) {
    throw new HttpError("invalid_input", "Type the organisation's name.");
  }
  const [taken] = await db
    .select({ id: schema.organisations.id })
    .from(schema.organisations)
    .where(
      and(
        eq(schema.organisations.kind, input.kind),
        sql`lower(${schema.organisations.name}) = ${name.toLowerCase()}`,
      ),
    )
    .limit(1);
  if (taken) {
    throw new HttpError(
      "conflict",
      "An organisation of that kind already has that name.",
    );
  }
  const row: OrganisationRow = {
    id: randomUUID(),
    kind: input.kind,
    name,
    createdBy: input.actor.id,
    createdAt: new Date().toISOString(),
  };
  await db.insert(schema.organisations).values(row);
  await recordAdmin(db, {
    actorId: input.actor.id,
    action: "organisation_added",
    subjectType: "organisation",
    subjectId: row.id,
    summary: `Added the ${input.kind} organisation "${name}".`,
  });
  return row;
}

export type OrganisationSummary = {
  id: string;
  kind: OrganisationKind;
  name: string;
  members: number;
  admins: number;
};

/** Every organisation with how many people it has. Operators only. */
export async function listOrganisations(
  db: Db,
  actor: { operator: boolean },
): Promise<OrganisationSummary[]> {
  if (!actor.operator) throw new HttpError("forbidden", "Only an operator can do this.");
  const [orgs, people] = await Promise.all([
    db.select().from(schema.organisations).orderBy(asc(schema.organisations.name)),
    db
      .select({
        organisationId: schema.users.organisationId,
        orgAdmin: schema.users.orgAdmin,
      })
      .from(schema.users)
      .where(sql`${schema.users.organisationId} is not null`),
  ]);
  return orgs.map((org) => {
    const mine = people.filter((p) => p.organisationId === org.id);
    return {
      id: org.id,
      kind: org.kind,
      name: org.name,
      members: mine.length,
      admins: mine.filter((p) => p.orgAdmin).length,
    };
  });
}

export type MyOrganisation = {
  id: string;
  kind: OrganisationKind;
  name: string;
  /** True when the caller administers it. */
  admin: boolean;
  /**
   * An administrator sees everyone in it, with email addresses. Another
   * member sees only themselves and who the administrators are.
   */
  members: {
    id: string;
    displayName: string;
    email: string | null;
    admin: boolean;
    /** Waiting for a BonaWork operator's approval. */
    pending: boolean;
    suspended: boolean;
    you: boolean;
  }[];
};

/** The caller's own organisation, or null. Never anyone else's. */
export async function myOrganisation(
  db: Db,
  userId: string,
): Promise<MyOrganisation | null> {
  const [me] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!me?.organisationId) return null;
  const org = await findOrganisation(db, me.organisationId);
  if (!org) return null;
  const members = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.organisationId, org.id))
    .orderBy(asc(schema.users.displayName));
  return {
    id: org.id,
    kind: org.kind,
    name: org.name,
    admin: me.orgAdmin,
    members: members
      .filter((m) => me.orgAdmin || m.orgAdmin || m.id === me.id)
      .map((m) => ({
        id: m.id,
        displayName: m.displayName,
        email: me.orgAdmin || m.id === me.id ? m.email : null,
        admin: m.orgAdmin,
        pending: m.approvedAt === null && !isTestEmail(m.email),
        suspended: m.suspendedAt !== null,
        you: m.id === me.id,
      })),
  };
}
