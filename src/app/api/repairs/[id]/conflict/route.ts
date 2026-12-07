import { requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { begin, requireWorld } from "@/server/request";
import { ConflictSchema, stepDown } from "@/server/reviews";

/**
 * `POST /api/repairs/:id/conflict` — the assigned reviewer. `{ knows, note }`:
 * they know someone on the repair, so it goes back to the operators.
 */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const { actor } = requireSession(scope.session);
  const body = await parseJson(request, ConflictSchema);
  await stepDown(scope.ctx.db, { reportIdOrReference: id, actor, ...body });
  return ok({ steppedDown: true });
});
