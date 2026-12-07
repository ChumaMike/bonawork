import { requireSession } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { myWork } from "@/server/repairs/work";
import { settleDue } from "@/server/payments";
import { begin, deps } from "@/server/request";

/**
 * `GET /api/repairs/work` — funders, contractors and reviewers. Their repairs,
 * with both checks in detail on the ones they are seated on.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireSession(scope.session);
  const repairs = await myWork(scope.ctx.db, actor);
  await settleDue(
    deps(scope.ctx),
    repairs.map((r) => r.id),
  );
  return ok(repairs, 200, {
    "cache-control": "private, no-store",
  });
});
