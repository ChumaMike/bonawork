import { requireSession } from "@/server/auth/session";
import { ok, queryOf, route } from "@/server/http";
import { toCsv } from "@/server/repairs/csv";
import { funderSummary, summaryRows } from "@/server/repairs/report";
import { begin } from "@/server/request";

/** `GET /api/repairs/summary` — a funder's own repairs. `?format=csv` downloads them. */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireSession(scope.session);
  const summary = await funderSummary(scope.ctx.db, actor);
  if (queryOf(request).format !== "csv") {
    return ok(summary, 200, { "cache-control": "private, no-store" });
  }
  return new Response(toCsv(summaryRows(summary)), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="bonawork-repairs-${summary.madeAt.slice(0, 10)}.csv"`,
      "cache-control": "private, no-store",
    },
  });
});
