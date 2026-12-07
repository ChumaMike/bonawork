import { z } from "zod";
import { ok, queryOf, route } from "@/server/http";
import { findInstitution, loadBundles } from "@/server/reports/common";
import { searchReports } from "@/server/reports/search";
import { begin } from "@/server/request";
import { REPORT_STATUS_FOR, toReportCategory, toSummary } from "@/server/view";

const Filter = z.object({
  query: z.string().optional(),
  status: z.string().optional(),
  category: z.string().optional(),
  schoolId: z.string().optional(),
  sort: z.enum(["recent", "most_affected"]).optional(),
  page: z.coerce.number().int().min(0).max(5_000).default(0),
});

/** `GET /api/issues` — one page of the public feed. `x-total-count` is the number found. */
export const GET = route(async (request) => {
  const filter = Filter.parse(queryOf(request));
  const scope = await begin(request);
  const institution = filter.schoolId
    ? await findInstitution(scope.ctx.db, filter.schoolId)
    : null;
  if (filter.schoolId && !institution) return ok([], 200, { "x-total-count": "0" });
  const { rows, total } = await searchReports(scope.ctx.db, {
    text: filter.query,
    institutionId: institution?.id,
    status: filter.status ? REPORT_STATUS_FOR[filter.status] : undefined,
    category: filter.category ? toReportCategory(filter.category) : undefined,
    sort: filter.sort,
    page: filter.page,
  });
  const bundles = await loadBundles(scope.ctx.db, rows);
  return ok(
    // The public feed reads the same for everyone.
    bundles.map((b) => ({
      ...toSummary(b, null),
      endorsedByMe: scope.viewerId !== null && b.endorserIds.includes(scope.viewerId),
    })),
    200,
    { "x-total-count": String(total) },
  );
});
