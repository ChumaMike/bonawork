import { listAdminAudit } from "@/server/auth/audit";
import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { begin } from "@/server/request";

/**
 * `GET /api/operator/audit` — operators only. The latest things operators and
 * administrators did, newest first.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  return ok(await listAdminAudit(scope.ctx.db, session.actor), 200, {
    "cache-control": "no-store",
  });
});
