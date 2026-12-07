import { z } from "zod";
import { requirePermission } from "@/server/auth/session";
import { requireAssignedReviewer } from "@/server/escrow/parties";
import { isSampleCase } from "@/server/evidence/case-evidence";
import {
  UPLOAD_PASS_HEADER,
  checkUploadPass,
  requireReporterRoom,
} from "@/server/evidence/upload-pass";
import { checkUploads } from "@/server/evidence/validate";
import { HttpError, ok, parseForm, route } from "@/server/http";
import { GUEST_REPORTER, findReport } from "@/server/reports/common";
import { addEvidence } from "@/server/reports/evidence";
import { begin, deps, requireWorld } from "@/server/request";
import { toEvidenceItem } from "@/server/view";

const Fields = z.object({
  purpose: z.enum(["problem", "progress", "repair_claim", "review"]).default("problem"),
});

/**
 * `POST /api/issues/:id/evidence` — multipart: `purpose` + `evidence` files,
 * 4 MB in total, so a page should send one file per request.
 *
 * At a real school, a signed-out visitor needs the upload pass they got when
 * they made the report (header `x-upload-pass`), and a signed-in reporter can
 * only add to their own report. Either may add problem photos only, five in
 * total. On a walk-through repair anyone may add a photo, up to the same five.
 * Staff purposes need the matching signed-in role.
 */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const actor = scope.session
    ? requirePermission(scope.session, "evidence:upload").actor
    : GUEST_REPORTER;
  const report = await findReport(scope.ctx.db, id);
  if (!report) throw new HttpError("not_found", `Unknown report: ${id}`);
  const sample = await isSampleCase(scope.ctx.db, id);
  const limited = actor.role === "reporter";
  if (actor.role === "independent_reviewer") {
    await requireAssignedReviewer(scope.ctx.db, { reportIdOrReference: id, actor });
  }
  if (limited && !sample) {
    const allowed = scope.session
      ? report.reporterId === scope.session.actor.id
      : checkUploadPass(
          request.headers.get(UPLOAD_PASS_HEADER),
          report.id,
          Date.now(),
          scope.ctx.secret,
        );
    if (!allowed) {
      throw new HttpError(
        "forbidden",
        "Only the person who made this report can add photos to it, within a day if they have no account.",
      );
    }
  }
  const { fields, files } = await parseForm(request, Fields);
  if (limited && fields.purpose !== "problem") {
    throw new HttpError("forbidden", "You can only add photos of the problem.");
  }
  const uploads = await checkUploads(files, 1, 10, { sample });
  const input = {
    reportIdOrReference: report.id,
    actor,
    purpose: fields.purpose,
    uploads,
  };
  const rows = limited
    ? await scope.ctx.db.transaction(async (tx) => {
        await requireReporterRoom(tx, report.id, uploads.length);
        return addEvidence({ ...deps(scope.ctx), db: tx }, input);
      })
    : await addEvidence(deps(scope.ctx), input);
  return ok(rows.map(toEvidenceItem), 201);
});
