import { requireSession } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { myWork } from "@/server/repairs/work";
import { begin } from "@/server/request";

/**
 * `GET /api/repairs/work` — funders, contractors and reviewers. Their repairs,
 * with both checks in detail on the ones they are seated on.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireSession(scope.session);
  return ok(await myWork(scope.ctx.db, actor), 200, {
    "cache-control": "private, no-store",
  });
});
