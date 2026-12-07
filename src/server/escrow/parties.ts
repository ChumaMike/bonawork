/**
 * Who is on a repair. A role alone is not enough to touch a repair's money:
 * the funder, the contractor and the reviewer each hold a seat on that one
 * report, and the escrow routes check the seat before anything is signed.
 *
 * How a seat is filled:
 *   - funder: the first funder to lock money for the repair takes it, at
 *     the moment the money is locked and not before.
 *   - contractor: the repair's own school names them.
 *   - reviewer: an operator assigns them, and never one attached to the
 *     repair's school. (On a walk-through repair the test reviewer takes the
 *     seat when they start the check.)
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import type { UserRole } from "@/shared";

import type { CasePartyRole, CasePartyRow, ReportRow } from "../../../database/schema";
import { requireApproved } from "../auth/accounts";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { requireNotCommitted } from "../payments/mode";
import {
  isSampleInstitution,
  isTestEmail,
  lockReport,
  requireReport,
  requireSameWorld,
  type Actor,
} from "../reports/common";
import { isSafetyConcern, moderationOf } from "../reports/publication";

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
  reviewer: "BonaWork has not assigned a reviewer to this repair yet.",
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

/**
 * Refuses a change to the prices or the contractor once money is locked or a
 * funder has committed. The one place for this rule.
 */
export async function requireNoFunding(db: Db, reportId: string): Promise<void> {
  const [escrow] = await db
    .select({ id: schema.escrowCases.id })
    .from(schema.escrowCases)
    .where(eq(schema.escrowCases.reportId, reportId))
    .limit(1);
  if (escrow) {
    throw new HttpError(
      "conflict",
      "Money is already locked for this repair, so its prices and contractor cannot change.",
    );
  }
  await requireNotCommitted(db, reportId);
}

/** The same rule as a question, for screens. */
export async function fundingStarted(db: Db, reportId: string): Promise<boolean> {
  try {
    await requireNoFunding(db, reportId);
    return false;
  } catch (error) {
    if (error instanceof HttpError) return true;
    throw error;
  }
}

/** Whether the repair is at one of the walk-through's sample schools. */
export const isSampleRepair = (db: Db, report: ReportRow): Promise<boolean> =>
  isSampleInstitution(db, report.institutionId);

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

/**
 * Nobody new joins a report about a person's safety. Once money is committed
 * its seats can still be filled, so a payment never waits for nobody.
 */
async function refuseSafetyConcern(db: Db, report: ReportRow): Promise<void> {
  const moderation = await moderationOf(db, [report.id]);
  if (!isSafetyConcern(moderation.get(report.id))) return;
  if (await fundingStarted(db, report.id)) return;
  throw new HttpError("conflict", "This report is not open for repair work.");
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

/** What happens when the seat is still empty. */
export type WhenOpen =
  /** Refuse: someone must be named first (contractor; reviewer on a real repair). */
  | "refuse"
  /** The actor takes it now. */
  | "take"
  /** The actor takes it only on a walk-through repair at a sample school. */
  | "take_on_sample"
  /** Let the actor through without seating them; the caller seats them on success. */
  | "pass";

/**
 * Checks that `actor` holds `role` on this repair and returns the seat, or
 * null when the seat is empty and `whenOpen` is `pass`. A seat held by
 * someone else is always refused. `takeIfOpen: true` is `whenOpen: "take"`.
 */
export async function requireCaseParty(
  db: Db,
  input: {
    reportIdOrReference: string;
    role: CasePartyRole;
    actor: Actor;
    takeIfOpen?: boolean;
    whenOpen?: WhenOpen;
  },
): Promise<CasePartyRow | null> {
  const { role, actor } = input;
  if (actor.role !== PARTY_ACCOUNT_ROLE[role]) {
    throw new HttpError(
      "forbidden",
      `Only a ${SEAT_NAME[role]} account can do this on a repair.`,
    );
  }
  // An account an operator has not approved yet cannot work on a repair.
  await requireApproved(db, actor.id);
  const report = await requireReport(db, input.reportIdOrReference);
  await requireSameWorld(db, report, actor);
  refuseOwnSchoolReviewer(role, actor, report);

  const whenOpen: WhenOpen = input.whenOpen ?? (input.takeIfOpen ? "take" : "refuse");
  let row = await findCaseParty(db, report.id, role);
  if (!row) {
    if (whenOpen === "pass") {
      await refuseSafetyConcern(db, report);
      return null;
    }
    const mayTake =
      whenOpen === "take" ||
      (whenOpen === "take_on_sample" && (await isSampleRepair(db, report)));
    if (!mayTake) throw new HttpError("forbidden", NOT_ASSIGNED[role]);
    await refuseSafetyConcern(db, report);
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
 * Seats the actor after they have committed (the funder once the money is
 * locked). Refused when someone else took the seat in the meantime.
 */
export async function takeSeat(
  db: Db,
  input: { reportIdOrReference: string; role: CasePartyRole; actor: Actor },
): Promise<CasePartyRow> {
  const row = await requireCaseParty(db, { ...input, whenOpen: "take" });
  return row!;
}

/**
 * The operator assigns the reviewer for a real repair, so no reviewer picks
 * their own work. It can be changed; the last assignment stands. Never a
 * reviewer attached to the repair's school, never a test account, and not on
 * a walk-through repair (those seat their own test reviewer).
 */
export async function assignReviewer(
  db: Db,
  input: {
    reportIdOrReference: string;
    reviewerId: string;
    actor: Actor & { operator: boolean };
  },
): Promise<CasePartyRow> {
  if (!input.actor.operator) {
    throw new HttpError("forbidden", "Only an operator can assign a reviewer.");
  }
  const report = await requireReport(db, input.reportIdOrReference);
  if (await isSampleRepair(db, report)) {
    throw new HttpError(
      "conflict",
      "This is a walk-through repair. Its test reviewer takes the seat without being assigned.",
    );
  }
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, input.reviewerId))
    .limit(1);
  if (!user || user.role !== PARTY_ACCOUNT_ROLE.reviewer) {
    throw new HttpError("not_found", "That account is not a reviewer.");
  }
  if (user.suspendedAt) {
    throw new HttpError("conflict", "That reviewer's account is suspended.");
  }
  await requireApproved(db, user.id);
  await requireSameWorld(db, report, { test: isTestEmail(user.email) });
  refuseOwnSchoolReviewer("reviewer", user, report);
  const [conflict] = await db
    .select({ id: schema.reviewerConflicts.id })
    .from(schema.reviewerConflicts)
    .where(
      and(
        eq(schema.reviewerConflicts.reportId, report.id),
        eq(schema.reviewerConflicts.reviewerId, user.id),
      ),
    )
    .limit(1);
  if (conflict) {
    throw new HttpError(
      "conflict",
      "This reviewer said they know someone on this repair. Choose another reviewer.",
    );
  }

  const existing = await findCaseParty(db, report.id, "reviewer");
  if (existing?.userId !== user.id) await refuseSafetyConcern(db, report);
  if (!existing) return seat(db, report, "reviewer", user.id, input.actor.id);
  if (existing.userId === user.id) return existing;
  await db
    .update(schema.caseParties)
    .set({
      userId: user.id,
      assignedBy: input.actor.id,
      createdAt: new Date().toISOString(),
    })
    .where(eq(schema.caseParties.id, existing.id));
  return { ...existing, userId: user.id, assignedBy: input.actor.id };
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
  if (user.approvedAt === null && !isTestEmail(user.email)) {
    throw new HttpError(
      "conflict",
      "BonaWork has not approved that contractor's account yet. You can name them once it is approved.",
    );
  }
  await requireSameWorld(db, report, { test: isTestEmail(user.email) });

  return db.transaction(async (tx) => {
    // A funder's commitment takes the same lock, so it and this never cross.
    await lockReport(tx, report.id);
    const existing = await findCaseParty(tx, report.id, "contractor");
    if (existing?.userId !== user.id) await refuseSafetyConcern(tx, report);
    if (!existing) return seat(tx, report, "contractor", user.id, actor.id);
    if (existing.userId === user.id) return existing;

    await requireNoFunding(tx, report.id);
    await tx
      .update(schema.caseParties)
      .set({ userId: user.id, assignedBy: actor.id, createdAt: new Date().toISOString() })
      .where(eq(schema.caseParties.id, existing.id));
    return { ...existing, userId: user.id, assignedBy: actor.id };
  });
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
 * The older verify-or-dispute route: on a real repair only the reviewer the
 * operator assigned may use it. Sample repairs keep their own rule (any test
 * reviewer not attached to the school).
 */
export async function requireAssignedReviewer(
  db: Db,
  input: { reportIdOrReference: string; actor: Actor },
): Promise<void> {
  const report = await requireReport(db, input.reportIdOrReference);
  if (await isSampleRepair(db, report)) return;
  await requireCaseParty(db, { ...input, role: "reviewer", whenOpen: "refuse" });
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
