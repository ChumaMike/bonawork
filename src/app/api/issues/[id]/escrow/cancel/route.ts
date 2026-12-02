import { recordAdmin } from "@/server/auth/audit";
import { requireSession } from "@/server/auth/session";
import { cancelUnfundedCase, escrowDeps, escrowRoute } from "@/server/escrow";
import { findCaseParty } from "@/server/escrow/parties";
import { ok } from "@/server/http";
import { notifyRepair } from "@/server/notifications";
import { requireReport } from "@/server/reports/common";
import { begin, requireWorld } from "@/server/request";

export const maxDuration = 60;

/**
 * `POST /api/issues/:id/escrow/cancel` — the repair's school, the funder who
 * started, or an operator. Cancels funding that was started and never
 * completed, once its deadline has passed, so the repair can be funded again.
 * Before the deadline the program refuses (409).
 */
export const POST = escrowRoute<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requireSession(scope.session);
  const report = await requireReport(scope.ctx.db, id);
  const funder = await findCaseParty(scope.ctx.db, report.id, "funder");
  const sent = await cancelUnfundedCase(await escrowDeps(), {
    reportIdOrReference: id,
    actor: session.actor,
  });
  if (session.actor.operator) {
    await recordAdmin(scope.ctx.db, {
      actorId: session.actor.id,
      action: "funding_cancelled",
      subjectType: "repair",
      subjectId: report.id,
      summary: "Cancelled funding that was started and not completed.",
    });
  }
  await notifyRepair(scope.ctx.db, id, {
    type: "funding_cancelled",
    id: sent.signature,
    funderUserId: funder?.userId ?? null,
  });
  return ok(sent, 201);
});
