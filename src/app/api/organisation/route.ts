import { myOrganisation } from "@/server/auth/organisations";
import { requireSession } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { begin } from "@/server/request";

/**
 * `GET /api/organisation` — signed in. The caller's own organisation, or
 * null. An administrator gets its members; nobody gets another organisation.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  return ok(await myOrganisation(scope.ctx.db, session.actor.id), 200, {
    "cache-control": "private, no-store",
  });
});
