import { requireSession } from "@/server/auth/session";
import { listExceptions } from "@/server/escrow";
import { ok, route } from "@/server/http";
import { begin, requireWorld } from "@/server/request";

/**
 * `GET /api/issues/:id/exceptions` — signed in. What went off plan on this
 * repair (a check not approved, an objection and its decision, cancelled
 * funding) in its people's own words, and what the caller may do now. Only
 * for the repair's school, the people seated on it and oversight.
 */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requireSession(scope.session);
  return ok(
    await listExceptions(scope.ctx.db, { reportIdOrReference: id, actor: session.actor }),
    200,
    { "cache-control": "private, no-store" },
  );
});
