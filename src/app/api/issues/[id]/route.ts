import { ok, route } from "@/server/http";
import { loadBundles, requireReport } from "@/server/reports/common";
import { settleDue } from "@/server/payments";
import { begin, deps } from "@/server/request";
import { toIssue } from "@/server/view";

/** `GET /api/issues/:idOrReference` — public issue detail. */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  let report = await requireReport(scope.ctx.db, id);
  if (report.status === "repair_claimed") {
    // The waiting time after Check 2 may have ended since the last job ran.
    await settleDue(deps(scope.ctx), [report.id]);
    report = await requireReport(scope.ctx.db, report.id);
  }
  const [bundle] = await loadBundles(scope.ctx.db, [report]);
  return ok(toIssue(bundle, scope.viewerId));
});
