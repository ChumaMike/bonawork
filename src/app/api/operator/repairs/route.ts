import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { recordAdmin } from "@/server/auth/audit";
import { requireOperator, requireSession } from "@/server/auth/session";
import { schema } from "@/server/db";
import { listRepairsForOperator } from "@/server/escrow/mine";
import { assignReviewer } from "@/server/escrow/parties";
import { ok, parseJson, route } from "@/server/http";
import { isTestEmail } from "@/server/reports/common";
import { begin, type RequestScope } from "@/server/request";
import { notifyRepair } from "@/server/notifications";

const Body = z.object({
  repairId: z.string().trim().min(1).max(80),
  reviewerId: z.uuid(),
});

/** Real repairs with their seats, and the reviewers who can be assigned. */
async function board(
  scope: RequestScope,
  actor: Parameters<typeof listRepairsForOperator>[1],
) {
  const [repairs, people] = await Promise.all([
    listRepairsForOperator(scope.ctx.db, actor),
    scope.ctx.db
      .select({
        id: schema.users.id,
        displayName: schema.users.displayName,
        email: schema.users.email,
        institutionId: schema.users.institutionId,
        school: schema.institutions.name,
      })
      .from(schema.users)
      .leftJoin(
        schema.institutions,
        eq(schema.institutions.id, schema.users.institutionId),
      )
      .where(
        and(
          eq(schema.users.role, "independent_reviewer"),
          isNull(schema.users.suspendedAt),
        ),
      )
      .orderBy(asc(schema.users.displayName)),
  ]);
  return {
    repairs,
    reviewers: people
      .filter((p) => !isTestEmail(p.email))
      // Operators already see account emails; two reviewers can share a name.
      .map((p) => ({
        id: p.id,
        displayName: p.displayName,
        email: p.email,
        school: p.school,
      })),
  };
}

/**
 * `GET /api/operator/repairs` — operators only. Every real repair with where
 * it stands and who holds each seat, plus the real reviewers.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  return ok(await board(scope, session.actor), 200, { "cache-control": "no-store" });
});

/**
 * `POST /api/operator/repairs` — operators only. `{ repairId, reviewerId }`
 * assigns the reviewer for a real repair, or replaces the one assigned.
 * Refused for a reviewer attached to the repair's school.
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  const body = await parseJson(request, Body);
  await assignReviewer(scope.ctx.db, {
    reportIdOrReference: body.repairId,
    reviewerId: body.reviewerId,
    actor: session.actor,
  });
  await recordAdmin(scope.ctx.db, {
    actorId: session.actor.id,
    action: "reviewer_assigned",
    subjectType: "repair",
    subjectId: body.repairId,
    summary: "Assigned a reviewer to a repair.",
  });
  const after = await board(scope, session.actor);
  const repair = after.repairs.find(
    (r) => r.id === body.repairId || r.reference === body.repairId,
  );
  await notifyRepair(scope.ctx.db, body.repairId, {
    type: "reviewer_assigned",
    waiting:
      repair?.stage === "needs_check" && repair.check
        ? ((repair.check - 1) as 0 | 1)
        : null,
  });
  return ok(after, 200, { "cache-control": "no-store" });
});
