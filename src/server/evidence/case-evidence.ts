/**
 * Evidence on a repair, from the first problem photo to the proof of payment.
 *
 * Every file is private, tied to one repair and (where it applies) one check,
 * and added by the person whose job it is:
 *
 *   problem            the repair's school
 *   quotation          the school, or the contractor named on the repair
 *   delivery           the contractor, for Check 1 (materials on site)
 *   progress           the contractor, for either check
 *   completion         the contractor, for Check 2 (work done)
 *   inspection         the reviewer assigned to the repair, for either check
 *   payment_document   the funder
 *
 * Nothing is ever replaced here, and only an operator can take a file down
 * (`removal.ts`). A correction is a NEW file that
 * names the one it corrects; both stay, with their own fingerprint, version
 * number and the server's time of upload.
 */
import { asc, eq } from "drizzle-orm";

import {
  EVIDENCE_DOCUMENTS,
  type CasePartyRole,
  type EvidenceDocument,
  type EvidenceRow,
  type ReportRow,
} from "../../../database/schema";
import { schema, type Db } from "../db";
import { findCaseParty, isSampleRepair, requireCaseParty } from "../escrow/parties";
import { HttpError } from "../http";
import {
  actorUserId,
  appendEvent,
  findReport,
  nowIso,
  requireReport,
  requireSampleRoom,
  requireSameWorld,
  touch,
  type Actor,
} from "../reports/common";
import type { EvidencePurpose } from "../reports/evidence";
import { isSafetyConcern, moderationOf, originalReaders } from "../reports/publication";
import type { EvidenceStore } from "./store";
import type { CheckedUpload } from "./validate";

export { EVIDENCE_DOCUMENTS, type EvidenceDocument };

type Milestone = 0 | 1 | null;

/** Which checks a kind of file may belong to. `null` = the whole job. */
const MILESTONES: Record<EvidenceDocument, Milestone[]> = {
  problem: [null],
  quotation: [null],
  delivery: [0],
  progress: [0, 1],
  completion: [1],
  inspection: [0, 1],
  payment_document: [null, 0, 1],
};

/** The older columns the public record and the ledger kinds still read. */
const LEGACY: Record<
  EvidenceDocument,
  { purpose: EvidencePurpose; kind: EvidenceRow["kind"] }
> = {
  problem: { purpose: "problem", kind: "report" },
  quotation: { purpose: "progress", kind: "report" },
  delivery: { purpose: "progress", kind: "repair" },
  progress: { purpose: "progress", kind: "repair" },
  completion: { purpose: "repair_claim", kind: "repair" },
  inspection: { purpose: "review", kind: "review" },
  payment_document: { purpose: "progress", kind: "repair" },
};

/** What a file made before repairs had documents counts as. */
const FROM_PURPOSE: Record<string, EvidenceDocument> = {
  problem: "problem",
  progress: "progress",
  repair_claim: "completion",
  review: "inspection",
};

export const documentOf = (
  row: Pick<EvidenceRow, "document" | "purpose">,
): EvidenceDocument => row.document ?? FROM_PURPOSE[row.purpose] ?? "problem";

const NAME: Record<EvidenceDocument, string> = {
  problem: "a problem photo",
  quotation: "a quotation",
  delivery: "delivery evidence",
  progress: "progress evidence",
  completion: "completion evidence",
  inspection: "inspection evidence",
  payment_document: "a payment document",
};

const isSchoolOf = (actor: Actor, report: ReportRow) =>
  actor.role === "school_admin" && actor.institutionId === report.institutionId;

/** Whether this is a walk-through repair. False for an unknown one. */
export async function isSampleCase(db: Db, idOrReference: string): Promise<boolean> {
  const report = await findReport(db, idOrReference);
  return report ? isSampleRepair(db, report) : false;
}

/** How this person stands on the repair. */
export type Standing = {
  school: boolean;
  seat: CasePartyRole | null;
  /** A district official or operator: reads, never adds. */
  oversight: boolean;
  /**
   * A safety concern on work under way: its people reach the files of the two
   * checks, so a payment can still be proved, and nothing about the problem.
   */
  checksOnly?: boolean;
};

/** Whether someone with this standing may open this file. */
export const mayOpen = (
  standing: Standing,
  evidence: Pick<EvidenceRow, "document" | "purpose" | "milestone">,
): boolean =>
  // The reviewer has no business with bank documents.
  !(standing.seat === "reviewer" && documentOf(evidence) === "payment_document") &&
  !(standing.checksOnly && (evidence.milestone ?? null) === null);

export async function standingOf(
  db: Db,
  report: ReportRow,
  actor: Actor,
): Promise<Standing> {
  let seat: CasePartyRole | null = null;
  for (const role of ["funder", "contractor", "reviewer"] as const) {
    const row = await findCaseParty(db, report.id, role);
    if (row && actorUserId(actor) === row.userId) seat = role;
  }
  return {
    // Being attached to a school is not enough: a reviewer can be, so that they
    // are never given its repairs.
    school: isSchoolOf(actor, report),
    seat,
    oversight:
      actor.role === "district_official" &&
      (!actor.institutionId || actor.institutionId === report.institutionId),
  };
}

/**
 * Whether this person may open the repair's private files: the repair's own
 * school, the three people seated on it, and district or operator oversight.
 * On a walk-through repair any test reviewer may too, as before. Never across
 * the wall between the walk-through and real work.
 */
export async function requireEvidenceReader(
  db: Db,
  report: ReportRow,
  actor: Actor,
  /** `checks`: the caller shows only what `mayOpen` allows. */
  input: { checks?: boolean } = {},
): Promise<Standing> {
  await requireSameWorld(db, report, actor);
  // A safeguarding report's photos follow the same rule as its words.
  const moderation = await moderationOf(db, [report.id]);
  if (isSafetyConcern(moderation.get(report.id))) {
    const readers = await originalReaders(db, [report], moderation);
    if (!readers.get(report.id)?.has(actor.id)) {
      const { seat } = await standingOf(db, report, actor);
      if (seat && !actor.test && input.checks) {
        return { seat, school: false, oversight: false, checksOnly: true };
      }
      throw new HttpError("forbidden", "The files of this report are closed.");
    }
  }
  const standing = await standingOf(db, report, actor);
  if (standing.school || standing.seat || standing.oversight) return standing;
  if (actor.role === "independent_reviewer" && (await isSampleRepair(db, report))) {
    return standing;
  }
  throw new HttpError(
    "forbidden",
    "Only this repair's school and the people working on it can open its files.",
  );
}

/** The kinds of file this person may add, with the checks each can belong to. */
export function mayAdd(
  standing: Standing,
  actor: Actor,
  report: ReportRow,
): { document: EvidenceDocument; milestones: Milestone[] }[] {
  const out: EvidenceDocument[] = [];
  if (isSchoolOf(actor, report)) out.push("problem", "quotation");
  if (standing.seat === "contractor")
    out.push("quotation", "delivery", "progress", "completion");
  if (standing.seat === "reviewer") out.push("inspection");
  if (standing.seat === "funder") out.push("payment_document");
  return out.map((document) => ({ document, milestones: MILESTONES[document] }));
}

export interface AddCaseEvidenceInput {
  reportIdOrReference: string;
  actor: Actor;
  document: EvidenceDocument;
  milestone: Milestone;
  /** The earlier file this one corrects, if any. */
  replacesId?: string | null;
  uploads: CheckedUpload[];
}

/**
 * Adds files to a repair. The time is the server's. A file whose fingerprint
 * is already on the repair is refused, so a retried upload never doubles up.
 */
export async function addCaseEvidence(
  deps: { db: Db; store: EvidenceStore },
  input: AddCaseEvidenceInput,
): Promise<EvidenceRow[]> {
  const { actor, document, milestone } = input;
  if (input.uploads.length === 0) {
    throw new HttpError("invalid_input", "Attach at least one file.");
  }
  if (!MILESTONES[document].includes(milestone)) {
    throw new HttpError(
      "invalid_input",
      milestone === null
        ? `Say which check this is for: ${NAME[document]} belongs to a check.`
        : `${NAME[document][0].toUpperCase()}${NAME[document].slice(1)} does not belong to that check.`,
    );
  }
  const at = nowIso();
  const report = await requireReport(deps.db, input.reportIdOrReference);
  await requireSameWorld(deps.db, report, actor);
  if (report.status === "rejected") {
    throw new HttpError(
      "invalid_transition",
      "This report was declined. Nothing can be added.",
    );
  }

  // The seat is checked the same way the money routes check it.
  const seatFor: Partial<Record<EvidenceDocument, CasePartyRole>> = {
    delivery: "contractor",
    progress: "contractor",
    completion: "contractor",
    inspection: "reviewer",
    payment_document: "funder",
  };
  const seat = seatFor[document];
  if (seat) {
    await requireCaseParty(deps.db, {
      reportIdOrReference: report.id,
      role: seat,
      actor,
      whenOpen: seat === "reviewer" ? "take_on_sample" : "refuse",
    });
  } else if (!isSchoolOf(actor, report)) {
    // problem, quotation: the school; a quotation also from the named contractor.
    const standing = await standingOf(deps.db, report, actor);
    if (!(document === "quotation" && standing.seat === "contractor")) {
      throw new HttpError(
        "forbidden",
        document === "quotation"
          ? "Only this repair's school or its contractor can add a quotation."
          : "Only this repair's school can add a problem photo here.",
      );
    }
  }

  return deps.db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(schema.evidenceCommitments)
      .where(eq(schema.evidenceCommitments.reportId, report.id));
    if (input.replacesId) {
      const old = existing.find((row) => row.id === input.replacesId);
      if (!old)
        throw new HttpError(
          "not_found",
          "The file being corrected is not on this repair.",
        );
      if (old.uploadedBy !== actorUserId(actor)) {
        throw new HttpError(
          "forbidden",
          "You can only correct a file you added yourself.",
        );
      }
      if (documentOf(old) !== document || (old.milestone ?? null) !== milestone) {
        throw new HttpError(
          "invalid_input",
          "A correction must be the same kind of file, for the same check.",
        );
      }
      if (input.uploads.length !== 1) {
        throw new HttpError("invalid_input", "A correction is one file.");
      }
    }
    await requireSampleRoom(tx, report, existing.length);
    const digests = new Set(existing.map((row) => row.digest));
    let version = existing.reduce((max, row) => Math.max(max, row.version), 0);
    const rows: EvidenceRow[] = [];
    for (const upload of input.uploads) {
      if (digests.has(upload.digest)) {
        throw new HttpError("conflict", "This file is already attached to this repair.");
      }
      digests.add(upload.digest);
      version += 1;
      const storageKey = await deps.store.put(upload.bytes, upload.mediaType);
      const row: EvidenceRow = {
        id: crypto.randomUUID(),
        reportId: report.id,
        version,
        algorithm: "sha256",
        digest: upload.digest,
        kind: LEGACY[document].kind,
        purpose: LEGACY[document].purpose,
        document,
        milestone,
        replacesId: input.replacesId ?? null,
        sizeBytes: upload.sizeBytes,
        mediaType: upload.mediaType,
        uploadedBy: actorUserId(actor),
        uploadedByRole: actor.role,
        storageKey,
        createdAt: at,
        receipt: null,
      };
      await tx.insert(schema.evidenceCommitments).values(row);
      await appendEvent(tx, {
        reportId: report.id,
        type: "evidence_registered",
        actor,
        actorRole: actor.role,
        occurredAt: at,
        subjectId: row.id,
        anchoredValue: row.digest,
        note: `${actor.publicLabel} added ${NAME[document]}${
          milestone === null ? "" : ` for Check ${milestone + 1}`
        }${input.replacesId ? ", correcting an earlier file" : ""}.`,
      });
      rows.push(row);
    }
    await touch(tx, report.id, at);
    return rows;
  });
}

export type CaseEvidenceItem = {
  id: string;
  version: number;
  document: EvidenceDocument;
  milestone: Milestone;
  mediaType: string;
  sizeBytes: number;
  /** SHA-256 of the file. */
  digest: string;
  /** The server's time of upload. */
  addedAt: string;
  /** Public label, e.g. "Contractor C-F236". Never a real name. */
  addedBy: string;
  yours: boolean;
  /** The earlier file this one corrects. */
  replacesId: string | null;
  /** The later file that corrects this one. */
  correctedById: string | null;
  /** When an operator removed the file. The record stays. */
  removedAt: string | null;
};

export type CaseEvidence = {
  items: CaseEvidenceItem[];
  canAdd: { document: EvidenceDocument; milestones: Milestone[] }[];
  /** Only an operator may take a file down. */
  canRemove: boolean;
};

/** The repair's files, for someone allowed to open them. Metadata only. */
export async function listCaseEvidence(
  db: Db,
  input: { reportIdOrReference: string; actor: Actor },
): Promise<CaseEvidence> {
  const report = await requireReport(db, input.reportIdOrReference);
  const standing = await requireEvidenceReader(db, report, input.actor, {
    checks: true,
  });
  const rows = await db
    .select({
      evidence: schema.evidenceCommitments,
      label: schema.users.publicLabel,
      removedAt: schema.evidenceRemovals.removedAt,
    })
    .from(schema.evidenceCommitments)
    .leftJoin(schema.users, eq(schema.users.id, schema.evidenceCommitments.uploadedBy))
    .leftJoin(
      schema.evidenceRemovals,
      eq(schema.evidenceRemovals.evidenceId, schema.evidenceCommitments.id),
    )
    .where(eq(schema.evidenceCommitments.reportId, report.id))
    .orderBy(asc(schema.evidenceCommitments.version));
  const correctedBy = new Map<string, string>();
  for (const { evidence } of rows) {
    if (evidence.replacesId) correctedBy.set(evidence.replacesId, evidence.id);
  }
  const viewer = actorUserId(input.actor);
  const items = rows
    .filter(({ evidence }) => mayOpen(standing, evidence))
    .map(({ evidence, label, removedAt }) => ({
      id: evidence.id,
      version: evidence.version,
      document: documentOf(evidence),
      milestone: (evidence.milestone ?? null) as Milestone,
      mediaType: evidence.mediaType,
      sizeBytes: evidence.sizeBytes,
      digest: evidence.digest,
      addedAt: evidence.createdAt,
      addedBy: label ?? "Community reporter",
      yours: viewer !== null && evidence.uploadedBy === viewer,
      replacesId: evidence.replacesId ?? null,
      correctedById: correctedBy.get(evidence.id) ?? null,
      removedAt: removedAt ?? null,
    }));
  return {
    items,
    canAdd: mayAdd(standing, input.actor, report),
    canRemove: Boolean((input.actor as { operator?: boolean }).operator),
  };
}
