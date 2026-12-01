import { requireSession } from "@/server/auth/session";
import { listMyRepairs } from "@/server/escrow/mine";
import { ok, route } from "@/server/http";
import { begin } from "@/server/request";

/**
 * `GET /api/repairs/mine` — signed in. The repairs this account works on:
 * a school's own repairs, a funder's and the ones waiting for a funder, a
 * contractor's jobs, a reviewer's checks and the ones waiting for a check.
 * Each says where it stands and whether it is this account's move.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  return ok(await listMyRepairs(scope.ctx.db, session.actor), 200, {
    "cache-control": "no-store",
  });
});
