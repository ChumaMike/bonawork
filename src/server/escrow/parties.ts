/**
 * Who is on a repair. A role alone is not enough to touch a repair's money:
 * the funder, the contractor and the reviewer each hold a seat on that one
 * report, and the escrow routes check the seat before anything is signed.
 *
 * How a seat is filled:
 *   - funder: the first funder to lock money for the repair takes it.
 *   - contractor: the repair's own school names them.
 *   - reviewer: the first reviewer to start a check takes it, and never one
 *     attached to the repair's school.
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import type { UserRole } from "@/shared";

import type { CasePartyRole, CasePartyRow, ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { isTestEmail, requireReport, type Actor } from "../reports/common";

/** The account role each seat needs. */
export const PARTY_ACCOUNT_ROLE: Record<CasePartyRole, UserRole> = {
  funder: "buyer",
  contractor: "supplier",
  reviewer: "independent_reviewer",
};

const SEAT_NAME: Record<CasePartyRole, string> = {
  funder: "funder",
  contractor: "contractor",
  reviewer: "reviewer",
};

const NOT_ASSIGNED: Record<CasePartyRole, string> = {
  funder: "No funder has locked money for this repair yet.",
  contractor: "The school has not named a contractor for this repair yet.",
  reviewer: "No reviewer has started a check on this repair yet.",
};

export async function findCaseParty(
  db: Db,
  reportId: string,
  role: CasePartyRole,
): Promise<CasePartyRow | null> {
  const [row] = await db
    .select()
    .from(schema.caseParties)
    .where(
      and(eq(schema.caseParties.reportId, reportId), eq(schema.caseParties.role, role)),
    )
    .limit(1);
  return row ?? null;
}

/** Whether the repair is at one of the walk-through's sample schools. */
export async function isSampleRepair(db: Db, report: ReportRow): Promise<boolean> {
  const [school] = await db
    .select({ sample: schema.institutions.sample })
    .from(schema.institutions)
    .where(eq(schema.institutions.id, report.institutionId))
    .limit(1);
  return school?.sample ?? false;
}

/**
 * The wall between the walk-through and real work: a test account acts only
 * on a sample school's repairs, and a real account only on a real school's.
 */
async function requireSameWorld(
  db: Db,
  report: ReportRow,
  person: { test?: boolean },
): Promise<void> {
  const sample = await isSampleRepair(db, report);
  if (sample === Boolean(person.test)) return;
  throw new HttpError(
    "forbidden",
    sample
      ? "This is a walk-through repair at a sample school. Real accounts cannot act on it."
      : "Test accounts can only act on the walk-through's repairs.",
  );
}

/** A reviewer attached to the repair's school can never hold the reviewer seat. */
function refuseOwnSchoolReviewer(
  role: CasePartyRole,
  person: { institutionId: string | null },
  report: ReportRow,
): void {
  if (
    role === "reviewer" &&
    person.institutionId &&
    person.institutionId === report.institutionId
  ) {
    throw new HttpError(
      "forbidden",
      "A reviewer attached to this school cannot review it.",
    );
  }
}

async function seat(
  db: Db,
  report: ReportRow,
  role: CasePartyRole,
  userId: string,
  assignedBy: string,
): Promise<CasePartyRow> {
  await db
    .insert(schema.caseParties)
    .values({
      id: randomUUID(),
      reportId: report.id,
      role,
      userId,
      assignedBy,
      createdAt: new Date().toISOString(),
    })
    .onConflictDoNothing({
      target: [schema.caseParties.reportId, schema.caseParties.role],
    });
  // Two people can race for an open seat; whoever the row names has it.
  const row = await findCaseParty(db, report.id, role);
  if (!row) throw new HttpError("conflict", "The seat was not saved. Try again.");
  return row;
}

/**
 * Checks that `actor` holds `role` on this repair and returns the seat.
 * With `takeIfOpen`, an empty seat goes to the actor (funder and reviewer);
 * without it an empty seat is refused (the contractor must be named first).
 */
export async function requireCaseParty(
  db: Db,
  input: {
    reportIdOrReference: string;
    role: CasePartyRole;
    actor: Actor;
    takeIfOpen?: boolean;
  },
): Promise<CasePartyRow> {
  const { role, actor } = input;
  if (actor.role !== PARTY_ACCOUNT_ROLE[role]) {
    throw new HttpError(
      "forbidden",
      `Only a ${SEAT_NAME[role]} account can do this on a repair.`,
    );
  }
  const report = await requireReport(db, input.reportIdOrReference);
  await requireSameWorld(db, report, actor);
  refuseOwnSchoolReviewer(role, actor, report);

  let row = await findCaseParty(db, report.id, role);
  if (!row) {
    if (!input.takeIfOpen) throw new HttpError("forbidden", NOT_ASSIGNED[role]);
    row = await seat(db, report, role, actor.id, actor.id);
  }
  if (row.userId !== actor.id) {
    throw new HttpError(
      "forbidden",
      `This repair already has a ${SEAT_NAME[role]}. Only they can do this.`,
    );
  }
  return row;
}

/**
 * The repair's school names its contractor, by the contractor's account
 * email. It can be changed until money is locked; after that the escrow
 * fixes who is paid.
 */
export async function assignContractor(
  db: Db,
  input: { reportIdOrReference: string; email: string; actor: Actor },
): Promise<CasePartyRow> {
  const { actor } = input;
  const report = await requireReport(db, input.reportIdOrReference);
  if (actor.role !== "school_admin" || actor.institutionId !== report.institutionId) {
    throw new HttpError(
      "forbidden",
      "Only this repair's school can name its contractor.",
    );
  }
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, input.email.trim().toLowerCase()))
    .limit(1);
  if (!user || user.role !== PARTY_ACCOUNT_ROLE.contractor) {
    throw new HttpError("not_found", "No contractor account uses that email address.");
  }
  await requireSameWorld(db, report, { test: isTestEmail(user.email) });

  const existing = await findCaseParty(db, report.id, "contractor");
  if (!existing) return seat(db, report, "contractor", user.id, actor.id);
  if (existing.userId === user.id) return existing;

  const [escrow] = await db
    .select({ id: schema.escrowCases.id })
    .from(schema.escrowCases)
    .where(eq(schema.escrowCases.reportId, report.id))
    .limit(1);
  if (escrow) {
    throw new HttpError(
      "conflict",
      "Money is already locked for this repair, so its contractor cannot be changed.",
    );
  }
  await db
    .update(schema.caseParties)
    .set({ userId: user.id, assignedBy: actor.id, createdAt: new Date().toISOString() })
    .where(eq(schema.caseParties.id, existing.id));
  return { ...existing, userId: user.id, assignedBy: actor.id };
}

/** The repair's school, and nobody else's, may change its escrow's reviewer. */
export async function requireCaseSchool(
  db: Db,
  input: { reportIdOrReference: string; actor: Actor },
): Promise<ReportRow> {
  const report = await requireReport(db, input.reportIdOrReference);
  if (
    input.actor.role !== "school_admin" ||
    input.actor.institutionId !== report.institutionId
  ) {
    throw new HttpError("forbidden", "Only this repair's school can do this.");
  }
  return report;
}

/**
 * On a real repair, Check 2 waits for the school to say the job is finished.
 * The walk-through keeps its own order of steps.
 */
export async function requireSchoolSaidFinished(
  db: Db,
  input: { reportIdOrReference: string; index: 0 | 1 },
): Promise<void> {
  if (input.index !== 1) return;
  const report = await requireReport(db, input.reportIdOrReference);
  if (report.status === "repair_claimed" || report.status === "verified") return;
  if (await isSampleRepair(db, report)) return;
  throw new HttpError(
    "conflict",
    "The school has not yet confirmed the job is finished. Check 2 can be signed after that.",
  );
}

/** Empties a seat, e.g. the reviewer's after the school changes the reviewer. */
export async function clearCaseParty(
  db: Db,
  reportId: string,
  role: CasePartyRole,
): Promise<void> {
  await db
    .delete(schema.caseParties)
    .where(
      and(eq(schema.caseParties.reportId, reportId), eq(schema.caseParties.role, role)),
    );
}

export type PublicCaseParty = {
  role: CasePartyRole;
  /** What the public sees, e.g. "Reviewer R-104". Never a real name. */
  label: string;
  /** True for the signed-in person's own seat. */
  you: boolean;
};

/** The filled seats on a repair, by public label. */
export async function listCaseParties(
  db: Db,
  input: { reportIdOrReference: string; viewerId: string | null },
): Promise<PublicCaseParty[]> {
  const report = await requireReport(db, input.reportIdOrReference);
  const rows = await db
    .select({
      role: schema.caseParties.role,
      userId: schema.caseParties.userId,
      label: schema.users.publicLabel,
    })
    .from(schema.caseParties)
    .innerJoin(schema.users, eq(schema.users.id, schema.caseParties.userId))
    .where(eq(schema.caseParties.reportId, report.id));
  return rows.map((row) => ({
    role: row.role,
    label: row.label,
    you: input.viewerId !== null && row.userId === input.viewerId,
  }));
}
