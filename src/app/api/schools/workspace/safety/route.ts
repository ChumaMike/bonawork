import { z } from "zod";
import { requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { markSafetyConcern } from "@/server/reports/safety";
import { begin } from "@/server/request";

const Body = z.object({ reportId: z.uuid() });

/** `POST /api/schools/workspace/safety` — the report's own school marks it as a safety concern. */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireSession(scope.session);
  const { reportId } = await parseJson(request, Body);
  await markSafetyConcern(scope.ctx.db, { reportId, actor });
  return ok({ reportId }, 200, { "cache-control": "private, no-store" });
});
