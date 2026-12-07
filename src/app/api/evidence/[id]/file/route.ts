import { eq } from "drizzle-orm";
import { requireSession } from "@/server/auth/session";
import { schema } from "@/server/db";
import { documentOf, requireEvidenceReader } from "@/server/evidence/case-evidence";
import { findRemoval } from "@/server/evidence/removal";
import { HttpError, route } from "@/server/http";
import { isUuid } from "@/server/reports/common";
import { begin } from "@/server/request";

/**
 * `GET /api/evidence/:id/file` — the private file behind an evidence record.
 * Only for the repair's own school, the funder, contractor and reviewer
 * seated on that repair, and district or operator oversight; never across the
 * wall between the walk-through and real work. Reporters and the public only
 * ever see metadata. The reviewer does not open payment documents.
 */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  if (!isUuid(id)) throw new HttpError("not_found", `Unknown evidence: ${id}`);
  const [evidence] = await scope.ctx.db
    .select()
    .from(schema.evidenceCommitments)
    .where(eq(schema.evidenceCommitments.id, id))
    .limit(1);
  if (!evidence) throw new HttpError("not_found", `Unknown evidence: ${id}`);
  const [report] = await scope.ctx.db
    .select()
    .from(schema.reports)
    .where(eq(schema.reports.id, evidence.reportId))
    .limit(1);
  const standing = await requireEvidenceReader(scope.ctx.db, report, session.actor);
  if (standing.seat === "reviewer" && documentOf(evidence) === "payment_document") {
    throw new HttpError("forbidden", "Payment documents are not part of a review.");
  }
  if (await findRemoval(scope.ctx.db, evidence.id)) {
    throw new HttpError("not_found", "BonaWork removed this file. Its record is kept.");
  }
  const bytes = await scope.ctx.store.get(evidence.storageKey);
  if (!bytes) throw new HttpError("not_found", "The file is no longer in storage.");
  return new Response(bytes as BodyInit, {
    status: 200,
    headers: {
      "content-type": evidence.mediaType,
      "content-length": String(bytes.byteLength),
      "content-disposition": `inline; filename="evidence-${evidence.version}.${evidence.mediaType.split("/")[1]}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-evidence-digest": evidence.digest,
    },
  });
});
