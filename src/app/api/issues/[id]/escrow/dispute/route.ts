import { z } from "zod";
import { requirePermission, requireSession } from "@/server/auth/session";
import { escrowDeps, escrowRoute, openCaseDispute } from "@/server/escrow";
import { TrancheIndexSchema } from "@/server/escrow/http";
import { ok, parseJson } from "@/server/http";
import { notifyRepair } from "@/server/notifications";
import { begin, requireWorld } from "@/server/request";

const Body = z.object({
  index: TrancheIndexSchema,
  /** Why the school objects, in its own words. Private to the repair's people. */
  reason: z.string().trim().min(10, "Say what is wrong.").max(2000),
});

export const maxDuration = 60;

/**
 * `POST /api/issues/:id/escrow/dispute` — the repair's own school
 * (`case:update`). Objects to a check the reviewer signed, before the waiting
 * time ends. The check is frozen on Solana until an operator decides. After
 * the waiting time the program refuses (409).
 */
export const POST = escrowRoute<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requirePermission(requireSession(scope.session), "case:update");
  const body = await parseJson(request, Body);
  const made = await openCaseDispute(await escrowDeps(), {
    reportIdOrReference: id,
    index: body.index,
    actor: session.actor,
    reason: body.reason,
  });
  await notifyRepair(scope.ctx.db, id, {
    type: "dispute_opened",
    index: body.index,
    id: made.id,
  });
  return ok(made.sent, 201);
});
