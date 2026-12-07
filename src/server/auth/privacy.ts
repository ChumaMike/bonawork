/**
 * People's rights over their own information: which version of the privacy
 * notice and terms they accepted, and requests to see, correct or delete what
 * BonaWork holds.
 *
 * A request is always handled by an operator, never by a timer. Deleting an
 * account removes what identifies the person and keeps the repair's history
 * under their public label, because other people's money rests on it.
 */
import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";

import { POLICY_VERSION } from "@/app/privacy/policy";

import type { DataRequestRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { isTestEmail } from "../reports/common";
import type { AccountActor } from "./accounts";
import { recordAdmin } from "./audit";

const isoAt = (now?: number) => new Date(now ?? Date.now()).toISOString();

function requireOperator(actor: AccountActor): void {
  if (!actor.operator) throw new HttpError("forbidden", "Only an operator can do this.");
}

// ----------------------------------------------------------------- policies

export async function hasAcceptedPolicies(db: Db, userId: string): Promise<boolean> {
  const rows = await db
    .select({ document: schema.policyAcceptances.document })
    .from(schema.policyAcceptances)
    .where(
      and(
        eq(schema.policyAcceptances.userId, userId),
        eq(schema.policyAcceptances.version, POLICY_VERSION),
      ),
    );
  return rows.length === 2;
}

/** Records that a person accepted both pages, at the version they were shown. */
export async function acceptPolicies(
  db: Db,
  input: { userId: string; version: string; now?: number },
): Promise<void> {
  if (input.version !== POLICY_VERSION) {
    throw new HttpError(
      "conflict",
      "The privacy notice and terms have changed. Reload the page and read them again.",
    );
  }
  const row = {
    userId: input.userId,
    version: input.version,
    acceptedAt: isoAt(input.now),
  };
  await db
    .insert(schema.policyAcceptances)
    .values([
      { ...row, document: "privacy" },
      { ...row, document: "terms" },
    ])
    .onConflictDoNothing();
}

// ----------------------------------------------------------------- requests

export type DataRequest = {
  id: string;
  kind: DataRequestRow["kind"];
  status: DataRequestRow["status"];
  /** The account it is about, for the operator. */
  account: { id: string; name: string; email: string } | null;
  contact: string | null;
  details: string;
  createdAt: string;
  closedAt: string | null;
  outcome: string | null;
};

/** A person asks about their own account, or an operator writes down a request. */
export async function createDataRequest(
  db: Db,
  input: {
    actor: AccountActor;
    kind: DataRequestRow["kind"];
    details: string;
    /** Operators only: who it is about. Left out for a person's own request. */
    about?: { email?: string; contact?: string };
    now?: number;
  },
): Promise<{ id: string }> {
  const { actor, about } = input;
  if (actor.test) {
    throw new HttpError("forbidden", "Test accounts hold nobody's information.");
  }
  let userId: string | null = actor.id;
  if (about) {
    requireOperator(actor);
    userId = null;
    if (about.email) {
      const [user] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, about.email));
      if (!user) throw new HttpError("not_found", "No account uses that address.");
      userId = user.id;
    } else if (!about.contact) {
      throw new HttpError("invalid_input", "Write how to reach the person.");
    }
  } else {
    const [open] = await db
      .select({ id: schema.dataRequests.id })
      .from(schema.dataRequests)
      .where(
        and(
          eq(schema.dataRequests.userId, actor.id),
          eq(schema.dataRequests.kind, input.kind),
          eq(schema.dataRequests.status, "open"),
        ),
      );
    // Asking twice is the same request.
    if (open) return open;
  }
  const id = randomUUID();
  await db.insert(schema.dataRequests).values({
    id,
    kind: input.kind,
    userId,
    contact: userId ? null : (about?.contact ?? null),
    details: input.details,
    status: "open",
    createdAt: isoAt(input.now),
    loggedBy: actor.id,
  });
  await recordAdmin(db, {
    actorId: actor.id,
    action: "data_request_logged",
    subjectType: "account",
    subjectId: userId,
    summary: `Logged a request to ${input.kind} personal information.`,
    now: input.now,
  });
  return { id };
}

export async function listDataRequests(
  db: Db,
  actor: AccountActor,
): Promise<DataRequest[]> {
  requireOperator(actor);
  const rows = await db
    .select({ request: schema.dataRequests, user: schema.users })
    .from(schema.dataRequests)
    .leftJoin(schema.users, eq(schema.users.id, schema.dataRequests.userId))
    .orderBy(desc(schema.dataRequests.createdAt))
    .limit(200);
  return rows.map(({ request, user }) => ({
    id: request.id,
    kind: request.kind,
    status: request.status,
    account: user ? { id: user.id, name: user.displayName, email: user.email } : null,
    contact: request.contact,
    details: request.details,
    createdAt: request.createdAt,
    closedAt: request.closedAt,
    outcome: request.outcome,
  }));
}

async function requireOpenRequest(db: Db, actor: AccountActor, id: string) {
  requireOperator(actor);
  const [row] = await db
    .select()
    .from(schema.dataRequests)
    .where(eq(schema.dataRequests.id, id));
  if (!row) throw new HttpError("not_found", "That request does not exist.");
  if (row.status !== "open") {
    throw new HttpError("conflict", "That request is already closed.");
  }
  return row;
}

export async function closeDataRequest(
  db: Db,
  input: {
    actor: AccountActor;
    id: string;
    status: "done" | "refused";
    outcome: string;
    now?: number;
  },
): Promise<void> {
  const row = await requireOpenRequest(db, input.actor, input.id);
  if (input.outcome.trim().length < 5) {
    throw new HttpError("invalid_input", "Write what was done, or why it was refused.");
  }
  await db
    .update(schema.dataRequests)
    .set({
      status: input.status,
      outcome: input.outcome.trim(),
      closedAt: isoAt(input.now),
      closedBy: input.actor.id,
      contact: null,
    })
    .where(eq(schema.dataRequests.id, row.id));
  await recordAdmin(db, {
    actorId: input.actor.id,
    action: "data_request_closed",
    subjectType: "account",
    subjectId: row.userId,
    summary: `Closed a request to ${row.kind} personal information as ${input.status}.`,
    now: input.now,
  });
}

/** Everything held about one account, for an operator to give to that person. */
export async function exportForRequest(
  db: Db,
  input: { actor: AccountActor; id: string; now?: number },
): Promise<Record<string, unknown>> {
  const request = await requireOpenRequest(db, input.actor, input.id);
  if (!request.userId) {
    throw new HttpError("conflict", "This request is not about an account.");
  }
  const id = request.userId;
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id));
  const { evidenceCommitments: files, reports } = schema;
  const data = {
    madeAt: isoAt(input.now),
    account: {
      name: user.displayName,
      email: user.email,
      role: user.role,
      publicLabel: user.publicLabel,
      createdAt: user.createdAt,
      approvedAt: user.approvedAt,
      suspendedAt: user.suspendedAt,
      schoolId: user.institutionId,
      organisationId: user.organisationId,
    },
    reportsMade: await db
      .select({
        reference: reports.reference,
        title: reports.title,
        description: reports.description,
        createdAt: reports.createdAt,
      })
      .from(reports)
      .where(eq(reports.reporterId, id)),
    repairsWorkedOn: await db
      .select({
        reference: reports.reference,
        as: schema.caseParties.role,
        since: schema.caseParties.createdAt,
      })
      .from(schema.caseParties)
      .innerJoin(reports, eq(reports.id, schema.caseParties.reportId))
      .where(eq(schema.caseParties.userId, id)),
    filesAdded: await db
      .select({
        id: files.id,
        type: files.mediaType,
        fingerprint: files.digest,
        addedAt: files.createdAt,
      })
      .from(files)
      .where(eq(files.uploadedBy, id)),
    objections: await db
      .select({
        reason: schema.repairDisputes.reason,
        openedAt: schema.repairDisputes.openedAt,
      })
      .from(schema.repairDisputes)
      .where(eq(schema.repairDisputes.openedBy, id)),
    checksNotApproved: await db
      .select({
        reasons: schema.checkRejections.reasons,
        createdAt: schema.checkRejections.createdAt,
      })
      .from(schema.checkRejections)
      .where(eq(schema.checkRejections.reviewerId, id)),
    stepsTaken: await db
      .select({
        type: schema.caseEvents.type,
        at: schema.caseEvents.occurredAt,
        note: schema.caseEvents.note,
      })
      .from(schema.caseEvents)
      .where(eq(schema.caseEvents.actorId, id)),
    notifications: await db
      .select({
        title: schema.notifications.title,
        createdAt: schema.notifications.createdAt,
      })
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, id)),
    emails: await db
      .select({
        kind: schema.emailMessages.kind,
        to: schema.emailMessages.toAddress,
        status: schema.emailMessages.status,
        createdAt: schema.emailMessages.createdAt,
      })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.userId, id)),
    policiesAccepted: await db
      .select({
        document: schema.policyAcceptances.document,
        version: schema.policyAcceptances.version,
        acceptedAt: schema.policyAcceptances.acceptedAt,
      })
      .from(schema.policyAcceptances)
      .where(eq(schema.policyAcceptances.userId, id)),
  };
  await recordAdmin(db, {
    actorId: input.actor.id,
    action: "data_exported",
    subjectType: "account",
    subjectId: id,
    summary: `Downloaded the information held about ${user.publicLabel}.`,
    now: input.now,
  });
  return data;
}

/**
 * Removes what identifies the person a delete request is about: name, email,
 * password, notes and messages. It cannot be undone. Refused while they hold
 * a seat on a repair that is still going.
 */
export async function eraseForRequest(
  db: Db,
  input: { actor: AccountActor; id: string; now?: number },
): Promise<void> {
  const request = await requireOpenRequest(db, input.actor, input.id);
  const userId = request.userId;
  if (request.kind !== "delete" || !userId) {
    throw new HttpError("conflict", "This is not a request to delete an account.");
  }
  if (userId === input.actor.id) {
    throw new HttpError("forbidden", "Another operator must delete your account.");
  }
  await db.transaction(async (tx) => {
    const [user] = await tx
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .for("update");
    if (isTestEmail(user.email)) {
      throw new HttpError("forbidden", "Test accounts are not people.");
    }
    const [busy] = await tx
      .select({ reference: schema.reports.reference })
      .from(schema.caseParties)
      .innerJoin(schema.reports, eq(schema.reports.id, schema.caseParties.reportId))
      .leftJoin(
        schema.escrowCases,
        eq(schema.escrowCases.reportId, schema.caseParties.reportId),
      )
      .where(
        and(
          eq(schema.caseParties.userId, userId),
          or(
            notInArray(schema.reports.status, ["verified", "rejected"]),
            eq(schema.escrowCases.watch, true),
          ),
        ),
      )
      .limit(1);
    if (busy) {
      throw new HttpError(
        "conflict",
        `This person is still on repair ${busy.reference}. Finish it or replace them first.`,
      );
    }
    // The report is already verified when the last bank payment falls due.
    const deals = await tx
      .select()
      .from(schema.bankCommitments)
      .where(
        and(
          eq(schema.bankCommitments.reopened, false),
          or(
            eq(schema.bankCommitments.funderId, userId),
            eq(schema.bankCommitments.contractorId, userId),
          ),
        ),
      );
    if (
      deals.some((deal) =>
        deal.checks.some(
          (c) => c.payment !== "contractor_confirmed" && c.work !== "ended",
        ),
      )
    ) {
      throw new HttpError(
        "conflict",
        "A bank payment this person is part of is not finished. Finish or stop that repair first.",
      );
    }
    await tx
      .update(schema.users)
      .set({
        displayName: "Deleted person",
        email: `deleted-${userId}@deleted.invalid`,
        passwordHash: "none$deleted",
        supplierName: null,
        supplierRef: null,
        operator: false,
        orgAdmin: false,
        suspendedAt: isoAt(input.now),
        sessionVersion: sql`${schema.users.sessionVersion} + 1`,
      })
      .where(eq(schema.users.id, userId));
    // An unused invite must not outlive the address it was locked to.
    await tx
      .update(schema.accountLinks)
      .set({ revokedAt: isoAt(input.now) })
      .where(
        and(
          isNull(schema.accountLinks.usedAt),
          or(
            eq(schema.accountLinks.createdBy, userId),
            eq(schema.accountLinks.email, user.email),
          ),
        ),
      );
    await tx
      .update(schema.accountLinks)
      .set({ email: null, note: null })
      .where(
        or(
          eq(schema.accountLinks.usedBy, userId),
          eq(schema.accountLinks.email, user.email),
        ),
      );
    await tx
      .update(schema.emailMessages)
      .set({ toAddress: "", payload: null })
      .where(
        or(
          eq(schema.emailMessages.userId, userId),
          eq(schema.emailMessages.toAddress, user.email),
        ),
      );
    await tx.delete(schema.notifications).where(eq(schema.notifications.userId, userId));
    await tx.delete(schema.twoStepLogins).where(eq(schema.twoStepLogins.userId, userId));
    await tx
      .update(schema.dataRequests)
      .set({ details: "" })
      .where(inArray(schema.dataRequests.userId, [userId]));
  });
  await recordAdmin(db, {
    actorId: input.actor.id,
    action: "account_erased",
    subjectType: "account",
    subjectId: userId,
    summary: "Deleted what identified one account. Its repairs keep their history.",
    now: input.now,
  });
  await closeDataRequest(db, {
    actor: input.actor,
    id: request.id,
    status: "done",
    outcome: "The account's personal information was deleted.",
    now: input.now,
  });
}
