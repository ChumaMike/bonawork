import { requireSession } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { schoolWorkspace } from "@/server/reports/school-workspace";
import { begin } from "@/server/request";

/** `GET /api/schools/workspace` — the signed-in school administrator's own school. */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireSession(scope.session);
  return ok(await schoolWorkspace(scope.ctx.db, actor), 200, {
    "cache-control": "private, no-store",
  });
});
