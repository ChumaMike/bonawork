import { eq, sql } from "drizzle-orm";
import {
  computeCommitment,
  newSalt,
  can,
  type IsoDateTime,
  type LedgerPort,
  type ReportCategory,
  type ReportDocument,
} from "@/shared";
import type { LearnerImpact, ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import type { EvidenceStore } from "../evidence/store";
import type { CheckedUpload } from "../evidence/validate";
import { HttpError } from "../http";
import { anchor, type AnchorMode, type AnchorSpec } from "./anchor";
import {
  actorUserId,
  appendEvent,
  newId,
  nextReference,
  nowIso,
  requireInstitutionRow,
  requireSameWorld,
  type Actor,
} from "./common";
import { attachEvidence } from "./evidence";

export interface CreateReportInput {
  actor: Actor;
  institutionIdOrSlug: string;
  category: ReportCategory;
  title: string;
  description: string;
  location: string;
  anonymous: boolean;
  /** Optional answers about the learners. Not part of the commitment. */
  impact?: LearnerImpact | null;
  uploads: CheckedUpload[];
  /** Made once per draft by the phone; a repeat returns the first report. */
  submissionKey?: string;
  /* Seeding only. */
  at?: IsoDateTime;
  id?: string;
  reference?: string;
  anchorMode?: AnchorMode;
}

/** One fixed number for the lock that hands out references one at a time. */
const REFERENCE_LOCK = 7_240_918;

/** The report an earlier send with this key made, if any. */
export async function findSubmission(db: Db, key: string): Promise<ReportRow | null> {
  const [row] = await db
    .select({ report: schema.reports })
    .from(schema.reportSubmissions)
    .innerJoin(schema.reports, eq(schema.reports.id, schema.reportSubmissions.reportId))
    .where(eq(schema.reportSubmissions.key, key))
    .limit(1);
  return row?.report ?? null;
}

/**
 * `POST /api/reports`: write the report, its salted commitment document, the
 * `report_registered` event and the evidence, then `registerReport` and
 * `registerEvidence` per file.
 */
export async function createReport(
  deps: { db: Db; ledger: LedgerPort; store: EvidenceStore },
  input: CreateReportInput,
): Promise<ReportRow> {
  const at = input.at ?? nowIso();
  const institution = await requireInstitutionRow(deps.db, input.institutionIdOrSlug);
  // The community reports problems; a school may also open a repair for itself.
  const ownSchool =
    input.actor.role === "school_admin" && input.actor.institutionId === institution.id;
  if (!can(input.actor.role, "report:create") && !ownSchool) {
    throw new HttpError(
      "forbidden",
      input.actor.role === "school_admin"
        ? "A school can only open a repair for itself."
        : "Only a community reporter or the school itself can open a report.",
    );
  }
  // Signed in: a test account reports only at sample schools, a real one only
  // at real schools. Seeding sets `at` and runs as the platform.
  if (input.actor.id && !input.at) {
    await requireSameWorld(deps.db, { institutionId: institution.id }, input.actor);
  }
  if (!institution.sample && institution.participation !== "participating") {
    throw new HttpError(
      "conflict",
      "This school has not joined BonaWork, so nobody there would get the report. Tell the school, or phone the Department of Basic Education on 0800 202 933.",
    );
  }
  const id = input.id ?? newId();
  const document: ReportDocument = {
    type: "report",
    reportId: id,
    institutionId: institution.id,
    category: input.category,
    title: input.title.trim(),
    description: input.description.trim(),
    createdAt: at,
    salt: newSalt(),
  };
  const commitment = await computeCommitment(document);

  return deps.db.transaction(async (tx) => {
    if (input.submissionKey) {
      // A second send waits here for the first to finish, then finds its report.
      const [mine] = await tx
        .insert(schema.reportSubmissions)
        .values({ key: input.submissionKey, reportId: id, createdAt: at })
        .onConflictDoNothing()
        .returning();
      if (!mine) {
        const earlier = await findSubmission(tx, input.submissionKey);
        if (earlier) return earlier;
      }
    }
    // Two reports sent together must not take the same reference.
    if (!input.reference) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${REFERENCE_LOCK})`);
    }
    const report: ReportRow = {
      id,
      reference: input.reference ?? (await nextReference(tx, at)),
      institutionId: institution.id,
      category: input.category,
      title: document.title,
      description: document.description,
      location: input.location.trim(),
      impact: input.impact ?? null,
      status: "submitted",
      endorsementCount: 0,
      hasInterimProtection: false,
      reporterId: input.anonymous ? null : actorUserId(input.actor),
      commitment,
      receipt: null,
      createdAt: at,
      updatedAt: at,
    };
    await tx.insert(schema.reports).values(report);
    await tx.insert(schema.commitmentDocuments).values({
      recordId: id,
      reportId: id,
      type: "report",
      commitment,
      document,
      createdAt: at,
    });
    const event = await appendEvent(tx, {
      reportId: id,
      type: "report_registered",
      actor: input.anonymous ? null : input.actor,
      actorRole: ownSchool ? "school_admin" : "reporter",
      occurredAt: at,
      anchoredValue: commitment,
      note: input.anonymous
        ? "Reported anonymously."
        : `Reported by ${input.actor.publicLabel}.`,
    });
    const specs: AnchorSpec[] = [
      {
        reportId: id,
        operation: "registerReport",
        payload: { reportId: id, institutionId: institution.id, commitment },
        targetKind: "report",
        targetId: id,
        eventId: event.id,
      },
    ];
    const attached = await attachEvidence(tx, deps.store, {
      report,
      uploads: input.uploads,
      purpose: "problem",
      actor: input.actor,
      at,
    });
    specs.push(...attached.specs);
    await anchor(tx, deps.ledger, specs, input.anchorMode ?? "sync", at);
    const [fresh] = await tx
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, id));
    return fresh;
  });
}
