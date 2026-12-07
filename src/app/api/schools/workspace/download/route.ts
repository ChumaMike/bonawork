import { toCsv } from "@/features/schools/csv";
import { requireSession } from "@/server/auth/session";
import { route } from "@/server/http";
import { repairRows, schoolWorkspace } from "@/server/reports/school-workspace";
import { begin } from "@/server/request";

/** `GET /api/schools/workspace/download` — the school's own repairs as a CSV file. */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireSession(scope.session);
  const workspace = await schoolWorkspace(scope.ctx.db, actor);
  return new Response(toCsv(repairRows(workspace)), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="school-repairs-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
});
