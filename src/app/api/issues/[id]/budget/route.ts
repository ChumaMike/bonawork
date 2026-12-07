import { requirePermission, requireSession } from "@/server/auth/session";
import {
  ConfirmBudgetSchema,
  confirmRepairBudget,
  loadRepairBudget,
} from "@/server/escrow";
import { ok, parseJson, route } from "@/server/http";
import { startAssessment } from "@/server/reports/admin";
import { loadBundle, requireReport } from "@/server/reports/common";
import { begin, deps, requireWorld } from "@/server/request";

/**
 * `GET /api/issues/:id/budget` — public. The repair budget the school
 * confirmed with Repair Scout (parts, prices, and the 40/60 split), or null.
 * At a real school the parts are free text nobody checked, so the public gets
 * the prices with numbered parts.
 */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  const budget = await loadRepairBudget(scope.ctx.db, id);
  if (budget) {
    const { institution, readerIds } = await loadBundle(scope.ctx.db, id);
    const original =
      institution.sample || (scope.viewerId !== null && readerIds.has(scope.viewerId));
    if (!original) {
      budget.lines = budget.lines.map((line, i) => ({
        ...line,
        description: `${line.kind === "service" ? "Work" : "Part"} ${i + 1}`,
      }));
    }
  }
  return ok(budget, 200, { "cache-control": "no-store" });
});

/**
 * `POST /api/issues/:id/budget` — the school's own staff (`case:update`).
 * Body `{ lines }`. The split is recomputed by code. It only prefills the
 * funder's escrow terms; nothing is created on chain.
 */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requirePermission(requireSession(scope.session), "case:update");
  const body = await parseJson(request, ConfirmBudgetSchema);
  const budget = await confirmRepairBudget(scope.ctx.db, {
    reportIdOrReference: id,
    actor: session.actor,
    lines: body.lines,
    check1Days: body.check1Days,
    check2Days: body.check2Days,
  });
  // Confirming the job is the school taking the report on: a report still
  // "submitted" becomes "acknowledged", so the later steps can follow.
  const report = await requireReport(scope.ctx.db, id);
  if (report.status === "submitted") {
    await startAssessment(deps(scope.ctx), {
      reportIdOrReference: report.id,
      actor: session.actor,
      note: "The school confirmed the job and its prices.",
    });
  }
  return ok(budget, 201);
});
