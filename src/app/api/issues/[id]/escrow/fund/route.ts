import { z } from "zod";
import { requirePermission, requireSession } from "@/server/auth/session";
import {
  MIN_CHALLENGE_SECONDS,
  escrowDeps,
  escrowRoute,
  fundCaseWithDemoFunder,
  loadPublicEscrow,
  requireCaseParty,
  takeSeat,
} from "@/server/escrow";
import {
  CentsSchema,
  MaterialsPayeeSchema,
  toMaterialsPayee,
} from "@/server/escrow/http";
import { ok, parseJson } from "@/server/http";
import { begin, requireWorld } from "@/server/request";
import { notifyRepair } from "@/server/notifications";

const Body = z.object({
  materials: CentsSchema,
  completion: CentsSchema,
  challengeSeconds: z.number().int().default(MIN_CHALLENGE_SECONDS),
  materialsPayee: MaterialsPayeeSchema,
});

/** Solana needs several seconds per step; funding takes up to four steps. */
export const maxDuration = 120;

/**
 * `POST /api/issues/:id/escrow/fund` — funder (`order:approve`). Body
 * `{ materials, completion }` in cents of SANDBOX demo rand, optional
 * `challengeSeconds` and `materialsPayee`. Creates the escrow, cashes in sandbox rand to the demo
 * funder, moves it into the vault and activates. No real money moves.
 */
export const POST = escrowRoute<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requirePermission(requireSession(scope.session), "order:approve");
  const body = await parseJson(request, Body);
  // Another funder's repair is refused now; an empty seat is taken only once
  // the money is locked, so nobody holds a repair by starting and walking away.
  await requireCaseParty(scope.ctx.db, {
    reportIdOrReference: id,
    role: "funder",
    actor: session.actor,
    whenOpen: "pass",
  });
  const deps = await escrowDeps();
  await fundCaseWithDemoFunder(deps, {
    reportIdOrReference: id,
    terms: {
      amounts: [body.materials, body.completion],
      challengeSeconds: body.challengeSeconds,
    },
    actorId: session.actor.id,
    materialsPayee: toMaterialsPayee(body.materialsPayee),
  });
  await takeSeat(scope.ctx.db, {
    reportIdOrReference: id,
    role: "funder",
    actor: session.actor,
  });
  await notifyRepair(scope.ctx.db, id, { type: "money_locked" });
  return ok(await loadPublicEscrow(deps, id), 201);
});
