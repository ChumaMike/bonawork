import { z } from "zod";
import { getContext } from "@/server/context";
import { ok, queryOf, route } from "@/server/http";
import { searchSchools } from "@/server/reports/search";
import { toSchool } from "@/server/view";

const Query = z.object({
  q: z.string().optional(),
  page: z.coerce.number().int().min(0).max(5_000).default(0),
});

/** `GET /api/schools?q=&page=` — public school search. `x-total-count` is the number found. */
export const GET = route(async (request) => {
  const { q, page } = Query.parse(queryOf(request));
  const ctx = await getContext();
  const { rows, total } = await searchSchools(ctx.db, { text: q, page });
  return ok(rows.map(toSchool), 200, { "x-total-count": String(total) });
});
