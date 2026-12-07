import { requireSession } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { repairReport } from "@/server/repairs/report";
import { settleDue } from "@/server/payments";
import { requireReport } from "@/server/reports/common";
import { begin, deps, requireWorld } from "@/server/request";

/** `GET /api/repairs/:id/report` — the repair's people. What its printed report holds. */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const { actor } = requireSession(scope.session);
  await settleDue(deps(scope.ctx), [(await requireReport(scope.ctx.db, id)).id]);
  return ok(await repairReport(scope.ctx.db, { reportIdOrReference: id, actor }), 200, {
    "cache-control": "private, no-store",
  });
});
