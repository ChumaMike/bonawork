import { requireSession } from "@/server/auth/session";
import { listMyRepairs } from "@/server/escrow/mine";
import { ok, route } from "@/server/http";
import { settleDue } from "@/server/payments";
import { begin, deps } from "@/server/request";

/**
 * `GET /api/repairs/mine` — signed in. The repairs this account works on:
 * a school's own repairs, a funder's and the ones waiting for a funder, a
 * contractor's jobs, and the repairs a reviewer was assigned.
 * Each says where it stands and whether it is this account's move.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  const repairs = await listMyRepairs(scope.ctx.db, session.actor);
  await settleDue(
    deps(scope.ctx),
    repairs.map((r) => r.id),
  );
  return ok(repairs, 200, {
    "cache-control": "no-store",
  });
});
