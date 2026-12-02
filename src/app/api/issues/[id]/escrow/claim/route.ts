import { z } from "zod";
import { requirePermission, requireSession } from "@/server/auth/session";
import {
  claimCaseTranche,
  findEscrowCase,
  escrowDeps,
  escrowRoute,
  requireCaseParty,
} from "@/server/escrow";
import { TrancheIndexSchema } from "@/server/escrow/http";
import { ok, parseJson } from "@/server/http";
import { begin, requireWorld } from "@/server/request";
import { checkStates } from "@/server/escrow/mine";
import { notifyRepair } from "@/server/notifications";
import { requireReport } from "@/server/reports/common";

const Body = z.object({
  index: TrancheIndexSchema,
  note: z.string().trim().min(1).max(2000),
});

export const maxDuration = 60;

/**
 * `POST /api/issues/:id/escrow/claim` — contractor (`invoice:submit`). Body
 * `{ index, note }`. Only the contractor the school named for this repair may
 * ask. Signed with the demo contractor key and the match key.
 */
export const POST = escrowRoute<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requirePermission(requireSession(scope.session), "invoice:submit");
  const body = await parseJson(request, Body);
  await requireCaseParty(scope.ctx.db, {
    reportIdOrReference: id,
    role: "contractor",
    actor: session.actor,
  });
  const deps = await escrowDeps();
  const sent = await claimCaseTranche(deps, {
    reportIdOrReference: id,
    index: body.index,
    note: body.note,
  });
  const row = await findEscrowCase(
    scope.ctx.db,
    (await requireReport(scope.ctx.db, id)).id,
  );
  await notifyRepair(scope.ctx.db, id, {
    type: "check_asked",
    index: body.index,
    nth: row ? checkStates(row).checks[body.index].claims : 1,
  });
  return ok(sent, 201);
});
