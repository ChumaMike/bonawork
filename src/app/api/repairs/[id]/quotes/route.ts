import { requirePermission, requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import {
  DecideQuoteSchema,
  SendQuoteSchema,
  decideQuote,
  listQuotes,
  sendQuote,
} from "@/server/quotes";
import { startAssessment } from "@/server/reports/admin";
import { requireReport } from "@/server/reports/common";
import { begin, deps, requireWorld } from "@/server/request";

const PRIVATE = { "cache-control": "private, no-store" };

/** `GET /api/repairs/:id/quotes` — the repair's people. The quotes they may read. */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const { actor } = requireSession(scope.session);
  return ok(
    await listQuotes(scope.ctx.db, { reportIdOrReference: id, actor }),
    200,
    PRIVATE,
  );
});

/** `POST /api/repairs/:id/quotes` — the named contractor. `{ lines, note, evidenceId? }`. */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const { actor } = requireSession(scope.session);
  const body = await parseJson(request, SendQuoteSchema);
  await sendQuote(scope.ctx.db, { reportIdOrReference: id, actor, ...body });
  return ok(
    await listQuotes(scope.ctx.db, { reportIdOrReference: id, actor }),
    201,
    PRIVATE,
  );
});

/**
 * `PATCH /api/repairs/:id/quotes` — the repair's own school. `accept` makes the
 * quote the repair's price; `ask_changes` needs a reason.
 */
export const PATCH = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const { actor } = requirePermission(requireSession(scope.session), "case:update");
  const body = await parseJson(request, DecideQuoteSchema);
  await decideQuote(scope.ctx.db, { reportIdOrReference: id, actor, ...body });
  // As when the school confirms its own prices: it has taken the report on.
  const report = await requireReport(scope.ctx.db, id);
  if (body.action === "accept" && report.status === "submitted") {
    await startAssessment(deps(scope.ctx), {
      reportIdOrReference: report.id,
      actor,
      note: "The school confirmed the job and its prices.",
    });
  }
  return ok(
    await listQuotes(scope.ctx.db, { reportIdOrReference: id, actor }),
    200,
    PRIVATE,
  );
});
