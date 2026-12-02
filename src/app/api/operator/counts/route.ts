import { and, isNull } from "drizzle-orm";
import { requireOperator, requireSession } from "@/server/auth/session";
import { schema } from "@/server/db";
import { listRepairsForOperator } from "@/server/escrow/mine";
import { ok, route } from "@/server/http";
import { isTestEmail } from "@/server/reports/common";
import { begin } from "@/server/request";

/**
 * `GET /api/operator/counts` — operators only. How many things are waiting:
 * repairs with an objection to decide or no reviewer, and accounts to approve.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  const [repairs, pending] = await Promise.all([
    listRepairsForOperator(scope.ctx.db, session.actor),
    scope.ctx.db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(and(isNull(schema.users.approvedAt), isNull(schema.users.suspendedAt))),
  ]);
  return ok(
    {
      repairs: repairs.filter((r) => r.needsReviewer || r.stage === "disputed").length,
      people: pending.filter((p) => !isTestEmail(p.email)).length,
    },
    200,
    { "cache-control": "private, no-store" },
  );
});
