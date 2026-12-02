import { z } from "zod";
import { recordAdmin } from "@/server/auth/audit";
import { requireOperator, requireSession } from "@/server/auth/session";
import { decideCaseDispute, escrowDeps, escrowRoute } from "@/server/escrow";
import { TrancheIndexSchema } from "@/server/escrow/http";
import { ok, parseJson } from "@/server/http";
import { notifyRepair } from "@/server/notifications";
import { begin, requireWorld } from "@/server/request";

const Body = z.object({
  index: TrancheIndexSchema,
  /** `refund`: back to the funder. `recheck`: back to the reviewer. */
  outcome: z.enum(["refund", "recheck"]),
  /** The reason for the decision. Private to the repair's people. */
  decision: z.string().trim().min(10, "Give the reason for the decision.").max(2000),
});

export const maxDuration = 120;

/**
 * `POST /api/issues/:id/escrow/dispute/decide` — operators only, and never
 * one with a part in the repair. Decides an open objection. It cannot release
 * money: the check goes back to the funder or back to the reviewer.
 */
export const POST = escrowRoute<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requireOperator(requireSession(scope.session));
  const body = await parseJson(request, Body);
  const sent = await decideCaseDispute(await escrowDeps(), {
    reportIdOrReference: id,
    index: body.index,
    actor: session.actor,
    outcome: body.outcome,
    decision: body.decision,
  });
  await recordAdmin(scope.ctx.db, {
    actorId: session.actor.id,
    action: "objection_decided",
    subjectType: "repair",
    subjectId: id,
    summary: `Decided the objection to Check ${body.index + 1}: ${
      body.outcome === "refund" ? "back to the funder" : "back to the reviewer"
    }.`,
  });
  await notifyRepair(scope.ctx.db, id, {
    type: "dispute_decided",
    index: body.index,
    id: sent.signature,
    outcome: body.outcome,
  });
  return ok(sent, 201);
});
