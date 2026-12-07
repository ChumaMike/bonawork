/**
 * In-app notes for the steps this folder and `../reviews` add. Written to the
 * same table as `../notifications`, under the same rules: real repairs only,
 * no names or amounts, never the same note twice, and a failure to record one
 * never stops the action that caused it.
 */
import { and, eq, isNull } from "drizzle-orm";

import type { ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { emailTurn } from "../notifications/email";
import { isSampleInstitution, isTestEmail } from "../reports/common";
import { logError } from "../usage/log";

export type StepNote = {
  kind: string;
  title: string;
  body: string;
  /** What makes this event different from the last one of its kind. */
  key: string;
  /** They act next, so they also get an email when email is on. */
  turn?: true;
};

export async function noteTo(
  db: Db,
  report: Pick<ReportRow, "id" | "institutionId">,
  to: "school" | "operators" | { userId: string },
  note: StepNote,
): Promise<void> {
  try {
    if (await isSampleInstitution(db, report.institutionId)) return;
    let userIds: string[];
    if (typeof to === "object") userIds = [to.userId];
    else {
      const rows = await db
        .select({ id: schema.users.id, email: schema.users.email })
        .from(schema.users)
        .where(
          and(
            isNull(schema.users.suspendedAt),
            to === "operators"
              ? eq(schema.users.operator, true)
              : and(
                  eq(schema.users.role, "school_admin"),
                  eq(schema.users.institutionId, report.institutionId),
                ),
          ),
        );
      userIds = rows.filter((r) => !isTestEmail(r.email)).map((r) => r.id);
    }
    if (userIds.length === 0) return;
    const createdAt = new Date().toISOString();
    const added = await db
      .insert(schema.notifications)
      .values(
        userIds.map((userId) => ({
          id: crypto.randomUUID(),
          userId,
          reportId: report.id,
          kind: note.kind,
          title: note.title,
          body: note.body,
          dedupeKey: `${report.id}:${note.kind}:${note.key}`,
          createdAt,
          readAt: null,
        })),
      )
      .onConflictDoNothing({
        target: [schema.notifications.userId, schema.notifications.dedupeKey],
      })
      .returning({ userId: schema.notifications.userId });
    if (note.turn) {
      await emailTurn(db, {
        userIds: added.map((row) => row.userId),
        path: `/issues/${report.id}/escrow`,
        dedupeKey: `${report.id}:${note.kind}:${note.key}`,
      });
    }
  } catch (error) {
    logError("notifications.step", error);
  }
}
