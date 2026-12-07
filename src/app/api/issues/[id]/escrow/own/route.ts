import { z } from "zod";
import { ReviewRecordSchema } from "@/features/agent/contracts";
import { requireSession } from "@/server/auth/session";
import {
  escrowDeps,
  escrowRoute,
  finishLink,
  prepareOwnStep,
  requireOwnKeys,
  startLink,
  submitOwnStep,
} from "@/server/escrow";
import { TrancheIndexSchema } from "@/server/escrow/http";
import { ok, parseJson } from "@/server/http";
import { begin, requireWorld } from "@/server/request";

const index = TrancheIndexSchema;
const text = z.string().trim().min(1).max(2000);
const Step = z.discriminatedUnion("step", [
  z.object({ step: z.literal("fund") }),
  z.object({ step: z.literal("claim"), index, note: text }),
  z.object({ step: z.literal("verify"), index, review: ReviewRecordSchema }),
  z.object({ step: z.literal("dispute"), index, reason: text }),
]);
const wallet = z.string().min(32).max(44);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("link"), wallet }),
  z.object({
    action: z.literal("linked"),
    wallet,
    expires: z.number().int(),
    signature: z.string().max(100),
  }),
  z.object({ action: z.literal("prepare"), step: Step }),
  z.object({
    action: z.literal("submit"),
    step: Step,
    signed: z.object({
      transaction: z.string().max(4_000),
      lastValidBlockHeight: z.string().regex(/^\d{1,18}$/),
      ticket: z.string().length(64),
    }),
  }),
]);

export const maxDuration = 120;

/**
 * `POST /api/issues/:id/escrow/own`: people signing with their own key. Answers
 * 404 unless BONAWORK_OWN_KEYS is on, and never works in production.
 */
export const POST = escrowRoute<{ id: string }>(async (request, { id }) => {
  requireOwnKeys();
  const scope = await begin(request);
  await requireWorld(scope, id);
  const { actor } = requireSession(scope.session);
  const { db, secret } = scope.ctx;
  const body = await parseJson(request, Body);
  if (body.action === "link") return ok(startLink(secret, actor.id, body.wallet));
  if (body.action === "linked") {
    return ok({ wallet: await finishLink(db, secret, { ...body, userId: actor.id }) });
  }
  const input = { reportIdOrReference: id, actor, step: body.step };
  const deps = await escrowDeps();
  return body.action === "prepare"
    ? ok(await prepareOwnStep(deps, secret, input))
    : ok(await submitOwnStep(deps, secret, { ...input, signed: body.signed }), 201);
});
