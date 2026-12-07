/**
 * The operator's decision on a report's public wording: approve it, approve it
 * with edited words, or decline to publish it. The school cannot decide, so it
 * cannot bury a report about itself. The report's own text never changes, and
 * a decision can be made again. Every decision is in the activity record.
 */
import { and, count, desc, eq, isNotNull, isNull, ne, or } from "drizzle-orm";

import type { ReportCategory } from "@/shared";

import type {
  ModerationDeclineReason,
  ReportModerationRow,
} from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { newId, nowIso, requireReport } from "./common";
import { isSafetyConcern } from "./publication";
import { callsFor, concernIsOpen, type SafetyCall } from "./safety";

interface OperatorActor {
  id: string;
  operator: boolean;
  test?: boolean;
}

export type ModerationDecision =
  | {
      decision: "approve";
      /** The words the public will read. */
      title: string;
      description: string;
      location: string;
    }
  | {
      decision: "decline";
      reason: ModerationDeclineReason;
      note?: string;
      /** Safety concerns only. Left out: as it was, and hidden when newly marked. */
      hideFromSchool?: boolean;
    };

export interface ModerationItem {
  id: string;
  reference: string;
  school: string;
  category: ReportCategory;
  title: string;
  description: string;
  location: string;
  createdAt: string;
  decision: {
    state: "approved" | "declined";
    edited: boolean;
    publicTitle: string | null;
    publicDescription: string | null;
    publicLocation: string | null;
    reason: ModerationDeclineReason | null;
    note: string | null;
    decidedAt: string;
    hiddenFromSchool: boolean;
  } | null;
  /** The calls made about a safety concern since it was marked. */
  calls: SafetyCall[];
}

function requireRealOperator(actor: OperatorActor): void {
  if (!actor.operator || actor.test) {
    throw new HttpError("forbidden", "Only an operator can do this.");
  }
}

/**
 * Reports at real schools: the ones waiting (oldest first), the ones decided,
 * or the safety concerns (the ones nobody has phoned about first).
 */
export async function listModeration(
  db: Db,
  input: { actor: OperatorActor; view: "waiting" | "decided" | "safety"; page?: number },
): Promise<{
  items: ModerationItem[];
  waiting: number;
  safetyOpen: number;
  more: boolean;
}> {
  requireRealOperator(input.actor);
  const size = 25;
  const waiting = input.view === "waiting";
  const base = () =>
    db
      .select({
        report: schema.reports,
        school: schema.institutions.name,
        moderation: schema.reportModeration,
      })
      .from(schema.reports)
      .innerJoin(
        schema.institutions,
        eq(schema.institutions.id, schema.reports.institutionId),
      )
      .leftJoin(
        schema.reportModeration,
        eq(schema.reportModeration.reportId, schema.reports.id),
      );
  const undecided = and(
    eq(schema.institutions.sample, false),
    isNull(schema.reportModeration.reportId),
  );
  const safety = eq(schema.reportModeration.declineReason, "safeguarding");
  const rows = await base()
    .where(
      waiting
        ? undecided
        : and(
            eq(schema.institutions.sample, false),
            isNotNull(schema.reportModeration.reportId),
            input.view === "safety"
              ? safety
              : or(
                  isNull(schema.reportModeration.declineReason),
                  ne(schema.reportModeration.declineReason, "safeguarding"),
                ),
          ),
    )
    .orderBy(
      ...(waiting
        ? [schema.reports.createdAt]
        : input.view === "safety"
          ? [desc(concernIsOpen), schema.reportModeration.decidedAt]
          : [desc(schema.reportModeration.decidedAt)]),
      schema.reports.id,
    )
    .limit(size + 1)
    .offset((input.page ?? 0) * size);
  const [total] = await db
    .select({ n: count() })
    .from(schema.reports)
    .innerJoin(
      schema.institutions,
      eq(schema.institutions.id, schema.reports.institutionId),
    )
    .leftJoin(
      schema.reportModeration,
      eq(schema.reportModeration.reportId, schema.reports.id),
    )
    .where(undecided);
  const [open] = await db
    .select({ n: count() })
    .from(schema.reportModeration)
    .where(and(safety, concernIsOpen));
  const calls = await callsFor(
    db,
    rows.flatMap((r) => (isSafetyConcern(r.moderation) ? [r.moderation!] : [])),
  );
  return {
    waiting: Number(total?.n ?? 0),
    safetyOpen: Number(open?.n ?? 0),
    more: rows.length > size,
    items: rows.slice(0, size).map(({ report, school, moderation }) => ({
      id: report.id,
      reference: report.reference,
      school,
      category: report.category,
      title: report.title,
      description: report.description,
      location: report.location,
      createdAt: report.createdAt,
      decision: moderation
        ? {
            state: moderation.state,
            edited: moderation.edited,
            publicTitle: moderation.publicTitle,
            publicDescription: moderation.publicDescription,
            publicLocation: moderation.publicLocation,
            reason: moderation.declineReason,
            note: moderation.note,
            decidedAt: moderation.decidedAt,
            hiddenFromSchool: moderation.hiddenFromSchool,
          }
        : null,
      calls: calls.get(report.id) ?? [],
    })),
  };
}

export async function decidePublication(
  db: Db,
  input: { reportId: string; actor: OperatorActor; decision: ModerationDecision },
): Promise<ReportModerationRow> {
  requireRealOperator(input.actor);
  const { decision } = input;
  return db.transaction(async (tx) => {
    const report = await requireReport(tx, input.reportId);
    const [school] = await tx
      .select({ sample: schema.institutions.sample })
      .from(schema.institutions)
      .where(eq(schema.institutions.id, report.institutionId));
    if (school?.sample) {
      throw new HttpError("conflict", "Walk-through reports are not part of approval.");
    }
    const at = nowIso();
    const [before] = await tx
      .select()
      .from(schema.reportModeration)
      .where(eq(schema.reportModeration.reportId, report.id));
    const safety = decision.decision === "decline" && decision.reason === "safeguarding";
    // Hiding or showing a concern again does not reopen it.
    const still = safety && isSafetyConcern(before);
    const approve = decision.decision === "approve";
    const edited =
      approve &&
      (decision.title !== report.title ||
        decision.description !== report.description ||
        decision.location !== report.location);
    const row: ReportModerationRow = {
      reportId: report.id,
      state: approve ? "approved" : "declined",
      publicTitle: approve ? decision.title : null,
      publicDescription: approve ? decision.description : null,
      publicLocation: approve ? decision.location : null,
      edited,
      declineReason: approve ? null : decision.reason,
      note: approve ? null : decision.note?.trim() || null,
      hiddenFromSchool:
        safety && (decision.hideFromSchool ?? (still ? before.hiddenFromSchool : true)),
      decidedBy: input.actor.id,
      decidedAt: still ? before.decidedAt : at,
    };
    await tx
      .insert(schema.reportModeration)
      .values(row)
      .onConflictDoUpdate({ target: schema.reportModeration.reportId, set: row });
    // In the same transaction: no decision without its entry. The summary
    // never holds the report's words.
    await tx.insert(schema.adminAudit).values({
      id: newId(),
      actorId: input.actor.id,
      action: approve ? "report_published" : "report_not_published",
      subjectType: "repair",
      subjectId: report.id,
      summary: approve
        ? `Approved the public wording of ${report.reference}${edited ? ", with edits" : ""}.`
        : safety
          ? `Marked ${report.reference} as a safety concern${row.hiddenFromSchool ? ", hidden from the school" : ""}.`
          : `Declined to publish the wording of ${report.reference}.`,
      at,
    });
    return row;
  });
}
