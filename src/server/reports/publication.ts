/**
 * What the public may read of a report.
 *
 * At a real school the title, description and place are private until an
 * operator approves the wording: anyone can report without an account, and a
 * report can name a child. Until then the public sees the school, the
 * category, the date and the reference. No decision on record means private.
 *
 * Notes people write later (progress, a decline, a repair claim, a review) are
 * free text too and nobody checks them, so at a real school the public reads a
 * sentence written by code instead.
 *
 * Who reads the original: the repair's own school, the people seated on the
 * repair, the person who reported it, and oversight. A safety concern (declined
 * as `safeguarding`) is closed to the seated people, and to the school as well
 * when an operator hides it: it may be about someone at the school.
 *
 * The walk-through's sample schools are not part of this.
 */
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";

import type { CaseEventType, ReportCategory } from "@/shared";

import type {
  CaseEventRow,
  InstitutionRow,
  ReportModerationRow,
  ReportRow,
} from "../../../database/schema";
import { schema, type Db } from "../db";

export type Publication = "public" | "waiting" | "declined";

export interface PublicWording {
  publication: Publication;
  title: string;
  description: string;
  location: string;
}

/** The title the public sees while the wording is private. */
export const CATEGORY_TITLE: Record<ReportCategory, string> = {
  sanitation: "Toilets and sanitation problem",
  water: "Water problem",
  electricity: "Electricity problem",
  buildings: "Building problem",
  safety: "Safety problem",
  learning_resources: "Learning resources problem",
  other: "Problem reported",
};

export const WAITING_TEXT =
  "BonaWork has not checked the wording of this report yet, so it is not public. The school can already read it.";
export const DECLINED_TEXT =
  "BonaWork did not publish the wording of this report. That happens when a report is not about something broken, repeats another one, or says something about a person that cannot be public.";

export function wordingFor(
  report: Pick<ReportRow, "title" | "description" | "location" | "category">,
  institution: Pick<InstitutionRow, "sample">,
  moderation: ReportModerationRow | null,
): PublicWording {
  if (institution.sample) {
    const { title, description, location } = report;
    return { publication: "public", title, description, location };
  }
  if (moderation?.state === "approved" && moderation.publicTitle) {
    return {
      publication: "public",
      title: moderation.publicTitle,
      description: moderation.publicDescription ?? "",
      location: moderation.publicLocation ?? "",
    };
  }
  const declined = moderation?.state === "declined";
  return {
    publication: declined ? "declined" : "waiting",
    title: CATEGORY_TITLE[report.category],
    description: declined ? DECLINED_TEXT : WAITING_TEXT,
    location: "",
  };
}

const EVENT_TEXT: Partial<Record<CaseEventType, string>> = {
  report_registered: "The problem was reported.",
  evidence_registered: "A photo or document was added. It is private.",
  report_acknowledged: "The school took the report on.",
  interim_protection_recorded: "The school recorded a step to keep people safe.",
  repair_claimed: "The school says the repair is finished.",
  repair_verified: "The independent reviewer checked the repair.",
  repair_disputed: "The independent reviewer did not accept the repair.",
};

/** The sentence the public reads for a step at a real school. Never the stored note. */
export const publicEventText = (event: Pick<CaseEventRow, "type" | "statusTo">): string =>
  EVENT_TEXT[event.type] ??
  (event.statusTo === "rejected"
    ? "The school declined this report."
    : "The school recorded progress.");

export const PUBLIC_PROTECTION_TEXT =
  "The school recorded a step to keep people safe until the repair is done.";

/** A report about a person's safety, not a repair. It has its own list. */
export const isSafetyConcern = (
  moderation: Pick<ReportModerationRow, "declineReason"> | null | undefined,
): boolean => moderation?.declineReason === "safeguarding";

/** The decisions on these reports, by report id. */
export async function moderationOf(
  db: Db,
  reportIds: string[],
): Promise<Map<string, ReportModerationRow>> {
  if (reportIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(schema.reportModeration)
    .where(inArray(schema.reportModeration.reportId, reportIds));
  return new Map(rows.map((row) => [row.reportId, row]));
}

/**
 * The accounts that may read each report's original wording. Suspended,
 * unapproved and walk-through accounts never do: the test accounts are open to
 * everyone.
 */
export async function originalReaders(
  db: Db,
  reports: ReportRow[],
  moderation: Map<string, ReportModerationRow>,
): Promise<Map<string, Set<string>>> {
  const out = new Map(reports.map((r) => [r.id, new Set<string>()]));
  if (reports.length === 0) return out;
  const ids = reports.map((r) => r.id);
  const institutionIds = [...new Set(reports.map((r) => r.institutionId))];
  const working = and(
    isNull(schema.users.suspendedAt),
    isNotNull(schema.users.approvedAt),
    sql`${schema.users.email} not like '%.demo'`,
  );
  const people = await db
    .select({
      id: schema.users.id,
      role: schema.users.role,
      operator: schema.users.operator,
      institutionId: schema.users.institutionId,
    })
    .from(schema.users)
    .where(
      and(
        working,
        or(
          eq(schema.users.operator, true),
          eq(schema.users.role, "district_official"),
          and(
            eq(schema.users.role, "school_admin"),
            inArray(schema.users.institutionId, institutionIds),
          ),
        ),
      ),
    );
  const seats = await db
    .select({ reportId: schema.caseParties.reportId, userId: schema.caseParties.userId })
    .from(schema.caseParties)
    .innerJoin(schema.users, eq(schema.users.id, schema.caseParties.userId))
    .where(and(working, inArray(schema.caseParties.reportId, ids)));
  for (const report of reports) {
    const readers = out.get(report.id)!;
    if (report.reporterId) readers.add(report.reporterId);
    const decision = moderation.get(report.id) ?? null;
    const safety = isSafetyConcern(decision);
    const hidden = safety && decision!.hiddenFromSchool;
    for (const person of people) {
      const own = person.institutionId === report.institutionId;
      const oversight =
        person.operator ||
        // A safety concern is for the operators, not every district official.
        (!safety &&
          person.role === "district_official" &&
          (!person.institutionId || own));
      const school = person.role === "school_admin" && own;
      if (oversight || (school && !hidden)) readers.add(person.id);
      // A school account that opened the report itself still follows the rule above.
      else if (school) readers.delete(person.id);
    }
    if (safety) continue;
    for (const seat of seats) if (seat.reportId === report.id) readers.add(seat.userId);
  }
  return out;
}

/**
 * What a signed-out reader may see of a report's proof document. The report's
 * own document holds the original title and description, so it is public only
 * when those exact words were approved. The other documents hold notes nobody
 * checked and are never public at a real school. The fingerprint and the
 * receipt always are.
 */
export async function mayReadDocument(
  db: Db,
  report: ReportRow,
  type: string,
  viewerId: string | null,
): Promise<boolean> {
  const [institution] = await db
    .select({ sample: schema.institutions.sample })
    .from(schema.institutions)
    .where(eq(schema.institutions.id, report.institutionId))
    .limit(1);
  if (institution?.sample) return true;
  const moderation = await moderationOf(db, [report.id]);
  const decision = moderation.get(report.id);
  if (type === "report" && decision?.state === "approved" && !decision.edited) {
    return true;
  }
  if (!viewerId) return false;
  const readers = await originalReaders(db, [report], moderation);
  return readers.get(report.id)?.has(viewerId) ?? false;
}
