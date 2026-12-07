import { z } from "zod";
import { requireSession } from "@/server/auth/session";
import { requireAssignedReviewer } from "@/server/escrow/parties";
import { isSampleCase } from "@/server/evidence/case-evidence";
import { checkUploads } from "@/server/evidence/validate";
import { HttpError, parseForm, route } from "@/server/http";
import { submitVerification } from "@/server/reports/review";
import { begin, deps, issueResponse, requireWorld } from "@/server/request";

const Fields = z.object({
  outcome: z.enum(["verified", "disputed"]),
  note: z.string().trim().min(1).max(5000),
});

/**
 * `POST /api/issues/:id/verification` — multipart `outcome`, `note` + `evidence` (0..n).
 * `registerEvidence(review)*`, then `verifyRepair` or `disputeRepair`.
 * Walk-through repairs only: a real one is signed on its own page.
 */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requireSession(scope.session);
  if (session.actor.role === "independent_reviewer") {
    await requireAssignedReviewer(scope.ctx.db, {
      reportIdOrReference: id,
      actor: session.actor,
    });
  }
  // A real repair is verified by its signed Check 2, after the school's time to object.
  if (!(await isSampleCase(scope.ctx.db, id))) {
    throw new HttpError("conflict", "Sign or reject the check on the repair's own page.");
  }
  const { fields, files } = await parseForm(request, Fields);
  const uploads = await checkUploads(files);
  const reportId = await submitVerification(deps(scope.ctx), {
    reportIdOrReference: id,
    actor: session.actor,
    outcome: fields.outcome,
    note: fields.note,
    uploads,
  });
  return issueResponse(scope, reportId);
});
