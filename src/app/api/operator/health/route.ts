import { z } from "zod";
import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, queryOf, route } from "@/server/http";
import { emailLog } from "@/server/operator/email";
import { begin } from "@/server/request";

const Query = z.object({ offset: z.coerce.number().int().min(0).default(0) });

/**
 * `GET /api/operator/health` — operators only. The email delivery log, 25 at a
 * time, or null where email is not built in. The rest is at `/api/health`.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  requireOperator(requireSession(scope.session));
  const { offset } = Query.parse(queryOf(request));
  return ok({ email: await emailLog(scope.ctx.db, { offset, limit: 25 }) }, 200, {
    "cache-control": "private, no-store",
  });
});
