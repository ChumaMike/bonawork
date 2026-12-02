import { z } from "zod";
import { requirePermission, requireSession } from "@/server/auth/session";
import { listExceptions, rejectCheck } from "@/server/escrow";
import { TrancheIndexSchema } from "@/server/escrow/http";
import { ok, parseJson, route } from "@/server/http";
import { notifyRepair } from "@/server/notifications";
import { begin, requireWorld } from "@/server/request";

const Body = z.object({
  index: TrancheIndexSchema,
  /** What must be put right, in the reviewer's words. */
  reasons: z.string().trim().min(10, "Say what must be put right.").max(2000),
});

/**
 * `POST /api/issues/:id/escrow/reject` — the reviewer assigned to the repair
 * (`repair:verify`). Records that a check is not approved yet and why.
 * Nothing is signed on Solana. The contractor then asks for the check again.
 */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requirePermission(requireSession(scope.session), "repair:verify");
  const body = await parseJson(request, Body);
  await rejectCheck(scope.ctx.db, {
    reportIdOrReference: id,
    index: body.index,
    actor: session.actor,
    reasons: body.reasons,
  });
  const after = await listExceptions(scope.ctx.db, {
    reportIdOrReference: id,
    actor: session.actor,
  });
  const made = after.entries.filter((e) => e.kind === "rejection").at(-1);
  await notifyRepair(scope.ctx.db, id, {
    type: "check_rejected",
    index: body.index,
    id: made?.id ?? "",
  });
  return ok(after, 201, { "cache-control": "private, no-store" });
});
