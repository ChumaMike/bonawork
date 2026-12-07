import { requireSession } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { repairReport } from "@/server/repairs/report";
import { begin, requireWorld } from "@/server/request";

/** `GET /api/repairs/:id/report` — the repair's people. What its printed report holds. */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const { actor } = requireSession(scope.session);
  return ok(await repairReport(scope.ctx.db, { reportIdOrReference: id, actor }), 200, {
    "cache-control": "private, no-store",
  });
});
