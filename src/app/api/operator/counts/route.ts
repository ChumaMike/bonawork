import { and, isNull } from "drizzle-orm";
import { requireOperator, requireSession } from "@/server/auth/session";
import { schema } from "@/server/db";
import { ok, route } from "@/server/http";
import { countNeedsOperator } from "@/server/operator/repairs";
import { isTestEmail } from "@/server/reports/common";
import { begin } from "@/server/request";

/**
 * `GET /api/operator/counts` — operators only. How many things are waiting:
 * repairs with an objection to decide or no reviewer, and accounts to approve.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  requireOperator(requireSession(scope.session));
  const [repairs, pending] = await Promise.all([
    countNeedsOperator(scope.ctx.db),
    scope.ctx.db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(and(isNull(schema.users.approvedAt), isNull(schema.users.suspendedAt))),
  ]);
  return ok(
    {
      repairs,
      people: pending.filter((p) => !isTestEmail(p.email)).length,
    },
    200,
    { "cache-control": "private, no-store" },
  );
});
