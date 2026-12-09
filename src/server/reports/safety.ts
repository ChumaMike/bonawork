/**
 * Safety concerns: reports about a person being hurt or in danger that came in
 * through the repair form. The school or an operator marks one. It then leaves
 * the repair lists and the public pages, and stays open until an operator
 * records who they phoned. The app itself never contacts anyone.
 *
 * A school could mark a report to bury it, so every mark goes to the operators,
 * who can put the report back, and a repair that has begun cannot be marked by
 * the school.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

import type {
  ReportModerationRow,
  SafetyCallRow,
  SafetyService,
} from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { isTestEmail, newId, nowIso, requireReport, type Actor } from "./common";
import { isSafetyConcern, moderationOf, originalReaders } from "./publication";

export type SafetyCall = Pick<
  SafetyCallRow,
  "id" | "service" | "phonedAt" | "caseNumber"
>;

/** Nobody has recorded a call since the report was marked. */
export const concernIsOpen = sql<boolean>`not exists (
  select 1 from ${schema.safetyCalls}
  where ${schema.safetyCalls.reportId} = ${schema.reportModeration.reportId}
    and ${schema.safetyCalls.recordedAt} >= ${schema.reportModeration.decidedAt}
)`;

/** The calls made since each of these concerns was marked, oldest first. */
export async function callsFor(
  db: Db,
  concerns: Pick<ReportModerationRow, "reportId" | "decidedAt">[],
): Promise<Map<string, SafetyCall[]>> {
  const out = new Map<string, SafetyCall[]>();
  if (concerns.length === 0) return out;
  const since = new Map(concerns.map((c) => [c.reportId, c.decidedAt]));
  const rows = await db
    .select()
    .from(schema.safetyCalls)
    .where(inArray(schema.safetyCalls.reportId, [...since.keys()]))
    .orderBy(asc(schema.safetyCalls.recordedAt));
  for (const { id, reportId, service, phonedAt, caseNumber, recordedAt } of rows) {
    if (recordedAt < since.get(reportId)!) continue;
    const call = { id, service, phonedAt, caseNumber };
    out.set(reportId, [...(out.get(reportId) ?? []), call]);
  }
  return out;
}

/** The school says one of its new reports is about a person's safety. */
export async function markSafetyConcern(
  db: Db,
  input: { reportId: string; actor: Actor },
): Promise<void> {
  const { actor } = input;
  await db.transaction(async (tx) => {
    const report = await requireReport(tx, input.reportId);
    const moderation = await moderationOf(tx, [report.id]);
    const readers = await originalReaders(tx, [report], moderation);
    if (
      actor.role !== "school_admin" ||
      actor.test ||
      actor.institutionId !== report.institutionId ||
      !readers.get(report.id)?.has(actor.id)
    ) {
      throw new HttpError("forbidden", "Only this report's school can do this.");
    }
    const before = moderation.get(report.id);
    if (isSafetyConcern(before)) return;
    const [seat] = await tx
      .select({ id: schema.caseParties.id })
      .from(schema.caseParties)
      .where(eq(schema.caseParties.reportId, report.id))
      .limit(1);
    const [escrow] = await tx
      .select({ id: schema.escrowCases.id })
      .from(schema.escrowCases)
      .where(eq(schema.escrowCases.reportId, report.id))
      .limit(1);
    if (seat || escrow) {
      throw new HttpError(
        "conflict",
        "Other people already work on this repair. Ask your BonaWork operator to move it. If someone is in danger, phone the police on 10111 now.",
      );
    }
    const at = nowIso();
    const set = {
      state: "declined" as const,
      declineReason: "safeguarding" as const,
      hiddenFromSchool: false,
      decidedBy: actor.id,
      decidedAt: at,
    };
    // Any approved public wording stays on the row, for an operator who puts it back.
    await tx
      .insert(schema.reportModeration)
      .values({ reportId: report.id, ...set })
      .onConflictDoUpdate({ target: schema.reportModeration.reportId, set });
    await tx.insert(schema.adminAudit).values({
      id: newId(),
      actorId: actor.id,
      action: "report_safety_marked",
      subjectType: "repair",
      subjectId: report.id,
      summary: `The school marked ${report.reference} as a safety concern.`,
      at,
    });
    const operators = await tx
      .select({ id: schema.users.id, email: schema.users.email })
      .from(schema.users)
      .where(and(eq(schema.users.operator, true), isNull(schema.users.suspendedAt)));
    const notes = operators
      .filter((o) => !isTestEmail(o.email))
      .map((o) => ({
        id: newId(),
        userId: o.id,
        // No report attached: a note shows its report's title.
        reportId: null,
        kind: "safety_concern",
        title: "A report may be about someone's safety",
        body: `A school marked ${report.reference}. Open Reports to check, then Safety, and phone the police (now, if it may be a sexual offence) or a social worker today.`,
        dedupeKey: `safety_concern:${report.id}:${at}`,
        createdAt: at,
        readAt: null,
      }));
    if (notes.length > 0) await tx.insert(schema.notifications).values(notes);
  });
}

/** An operator records who they phoned. That closes the concern. */
export async function recordSafetyCall(
  db: Db,
  input: {
    reportId: string;
    actor: { id: string; operator: boolean; test?: boolean };
    service: SafetyService;
    phonedAt: string;
    caseNumber: string;
  },
): Promise<void> {
  if (!input.actor.operator || input.actor.test) {
    throw new HttpError("forbidden", "Only an operator can do this.");
  }
  const phonedAt = new Date(input.phonedAt);
  // Five minutes of grace for a phone whose clock runs fast.
  if (phonedAt.getTime() > Date.now() + 5 * 60_000) {
    throw new HttpError("invalid_input", "The time of the call is in the future.");
  }
  await db.transaction(async (tx) => {
    const report = await requireReport(tx, input.reportId);
    if (!isSafetyConcern((await moderationOf(tx, [report.id])).get(report.id))) {
      throw new HttpError("conflict", "This report is not marked as a safety concern.");
    }
    const at = nowIso();
    await tx.insert(schema.safetyCalls).values({
      id: newId(),
      reportId: report.id,
      service: input.service,
      phonedAt: phonedAt.toISOString(),
      caseNumber: input.caseNumber,
      recordedBy: input.actor.id,
      recordedAt: at,
    });
    await tx.insert(schema.adminAudit).values({
      id: newId(),
      actorId: input.actor.id,
      action: "safety_call_recorded",
      subjectType: "repair",
      subjectId: report.id,
      summary: `Recorded a call about the safety concern ${report.reference}.`,
      at,
    });
  });
}
