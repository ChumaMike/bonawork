/**
 * The record of what operators and administrators did: who, what, to what,
 * when. Append-only: there is no code that changes or deletes an entry.
 *
 * A summary names accounts by public label or role, never by password, token
 * or link. Writing an entry must not undo the action it describes, so a
 * failure to write is logged loudly and the action stands.
 */
import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";

import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { logError } from "../usage/log";

export type AdminAction =
  | "invite_made"
  | "invite_cancelled"
  | "account_signed_up"
  | "account_approved"
  | "account_suspended"
  | "account_restored"
  | "reset_link_made"
  | "sessions_revoked"
  | "school_added"
  | "organisation_added"
  | "reviewer_assigned"
  | "objection_decided"
  | "funding_cancelled"
  | "evidence_removed"
  | "two_step_on"
  | "two_step_reset"
  | "data_request_logged"
  | "data_request_closed"
  | "data_exported"
  | "account_erased";

export async function recordAdmin(
  db: Db,
  entry: {
    actorId: string | null;
    action: AdminAction;
    subjectType: "account" | "invite" | "school" | "organisation" | "repair";
    subjectId: string | null;
    summary: string;
    now?: number;
  },
): Promise<void> {
  try {
    await db.insert(schema.adminAudit).values({
      id: randomUUID(),
      actorId: entry.actorId,
      action: entry.action,
      subjectType: entry.subjectType,
      subjectId: entry.subjectId,
      summary: entry.summary,
      at: new Date(entry.now ?? Date.now()).toISOString(),
    });
  } catch (error) {
    logError(`audit.${entry.action}`, error);
  }
}

export type AuditEntry = {
  id: string;
  at: string;
  action: string;
  /** Who did it, by name. Operators already see account names. */
  by: string;
  summary: string;
};

/** The latest entries, newest first. Operators only. */
export async function listAdminAudit(
  db: Db,
  actor: { operator: boolean },
  limit = 200,
): Promise<AuditEntry[]> {
  if (!actor.operator) throw new HttpError("forbidden", "Only an operator can do this.");
  const rows = await db
    .select({ entry: schema.adminAudit, name: schema.users.displayName })
    .from(schema.adminAudit)
    .leftJoin(schema.users, eq(schema.users.id, schema.adminAudit.actorId))
    .orderBy(desc(schema.adminAudit.at))
    .limit(limit);
  return rows.map(({ entry, name }) => ({
    id: entry.id,
    at: entry.at,
    action: entry.action,
    by: name ?? "Set-up (no account)",
    summary: entry.summary,
  }));
}
