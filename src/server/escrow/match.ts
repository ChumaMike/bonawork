/**
 * The check behind the match key. The program lets a contractor ask for a
 * payment only when the match key signs too, so the server must have compared
 * something first: the school's confirmed prices, the amounts in the escrow
 * and the contractor's own files for that check.
 */
import { createHash } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { canonicalJson } from "@/shared/commitment";

import type { EscrowCaseRow, ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { findCaseParty } from "./parties";

/** The amounts must be the school's confirmed prices, or the money is not locked. */
export async function requireAgreedAmounts(
  db: Db,
  reportId: string,
  amounts: readonly [string, string],
) {
  const [budget] = await db
    .select()
    .from(schema.repairBudgets)
    .where(eq(schema.repairBudgets.reportId, reportId))
    .limit(1);
  if (!budget) {
    throw new HttpError("conflict", "The school has not confirmed the prices yet.");
  }
  if (
    amounts[0] !== String(budget.materialsCents) ||
    amounts[1] !== String(budget.completionCents)
  ) {
    throw new HttpError(
      "conflict",
      "These amounts are not the prices the school confirmed.",
    );
  }
  return budget;
}

/** Refuses unless the prices, the escrow and the proof agree. Returns their fingerprint. */
export async function requireMatch(
  db: Db,
  report: Pick<ReportRow, "id">,
  row: Pick<EscrowCaseRow, "trancheAmounts">,
  index: 0 | 1,
): Promise<string> {
  const budget = await requireAgreedAmounts(db, report.id, row.trancheAmounts);
  const contractor = await findCaseParty(db, report.id, "contractor");
  const files = await db
    .select({
      digest: schema.evidenceCommitments.digest,
      document: schema.evidenceCommitments.document,
      by: schema.evidenceCommitments.uploadedBy,
    })
    .from(schema.evidenceCommitments)
    .where(
      and(
        eq(schema.evidenceCommitments.reportId, report.id),
        eq(schema.evidenceCommitments.milestone, index),
      ),
    );
  const proof = files
    .filter((f) => f.by === contractor?.userId && f.document !== "payment_document")
    .map((f) => f.digest)
    .sort();
  if (!contractor || proof.length === 0) {
    throw new HttpError(
      "conflict",
      `Add at least one photo or document for Check ${index + 1} first.`,
    );
  }
  return createHash("sha256")
    .update(
      canonicalJson({
        reportId: report.id,
        index,
        lines: budget.lines,
        amounts: row.trancheAmounts,
        proof,
      }),
    )
    .digest("hex");
}
