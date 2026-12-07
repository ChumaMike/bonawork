import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { recordAdmin } from "@/server/auth/audit";
import { requireOperator, requireSession } from "@/server/auth/session";
import { schema } from "@/server/db";
import { listRepairsForOperator } from "@/server/escrow/mine";
import { assignReviewer } from "@/server/escrow/parties";
import { ok, parseJson, queryOf, route } from "@/server/http";
import { operatorRepairPage, reviewerLoad } from "@/server/operator/repairs";
import { isTestEmail, requireReport } from "@/server/reports/common";
import { begin, type RequestScope } from "@/server/request";
import { notifyRepair } from "@/server/notifications";

const Body = z.object({
  repairId: z.string().trim().min(1).max(80),
  reviewerId: z.uuid(),
});

const Query = z.object({
  show: z.enum(["needs", "objections", "all"]).default("all"),
  q: z.string().max(80).optional(),
  offset: z.coerce.number().int().min(0).default(0),
});

/** A page of real repairs with their seats, and the reviewers who can be assigned. */
async function board(
  scope: RequestScope,
  actor: Parameters<typeof operatorRepairPage>[1],
  request: Request,
) {
  const [page, load, people] = await Promise.all([
    operatorRepairPage(scope.ctx.db, actor, Query.parse(queryOf(request))),
    reviewerLoad(scope.ctx.db),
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
    ...page,
    reviewers: people
      .filter((p) => !isTestEmail(p.email))
      // Operators already see account emails; two reviewers can share a name.
      .map((p) => ({
        id: p.id,
        displayName: p.displayName,
        email: p.email,
        school: p.school,
        /** Repairs they are assigned to that are still going. */
        open: load.get(p.id) ?? 0,
      })),
  };
}

/**
 * `GET /api/operator/repairs` — operators only. `?show=needs|objections|all`,
 * `q` and `offset`: 25 real repairs with where each stands and who holds each
 * seat, plus the real reviewers and how many open repairs each has.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  return ok(await board(scope, session.actor, request), 200, {
    "cache-control": "no-store",
  });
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
  const report = await requireReport(scope.ctx.db, body.repairId);
  const [repair] = await listRepairsForOperator(scope.ctx.db, session.actor, {
    where: eq(schema.reports.id, report.id),
    limit: 1,
  });
  await notifyRepair(scope.ctx.db, body.repairId, {
    type: "reviewer_assigned",
    waiting:
      repair?.stage === "needs_check" && repair.check
        ? ((repair.check - 1) as 0 | 1)
        : null,
  });
  return ok(await board(scope, session.actor, request), 200, {
    "cache-control": "no-store",
  });
});
