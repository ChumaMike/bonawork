import { z } from "zod";
import { ReviewRecordSchema } from "@/features/agent/contracts";
import { recordAdmin } from "@/server/auth/audit";
import { requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import {
  ask,
  cannotPay,
  commit,
  decide,
  end,
  loadPayments,
  notReceived,
  object,
  received,
  reject,
  sent,
  settleDue,
  sign,
  start,
} from "@/server/payments";
import { requireReport } from "@/server/reports/common";
import { begin, deps, requireWorld } from "@/server/request";

const requestId = z.uuid();
const index = z.union([z.literal(0), z.literal(1)]);
const note = z.string().trim().min(10, "Write at least a sentence.").max(2000);
/** Whole cents, up to R10 million. */
const cents = z.number().int().positive().max(1_000_000_000);

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("commit"),
    requestId,
    offerHash: z.string().regex(/^[0-9a-f]{64}$/),
    understood: z.literal(true),
  }),
  z.object({ action: z.literal("start"), requestId, understood: z.literal(true) }),
  z.object({ action: z.literal("end"), requestId, note }),
  z.object({ action: z.literal("ask"), requestId, index, note }),
  z.object({ action: z.literal("reject"), requestId, index, note }),
  z.object({
    action: z.literal("sign"),
    requestId,
    index,
    review: ReviewRecordSchema,
    evidence: z.array(z.string().max(80)).max(200),
  }),
  z.object({ action: z.literal("object"), requestId, index, note }),
  z.object({
    action: z.literal("decide"),
    requestId,
    index,
    outcome: z.enum(["recheck", "not_owed"]),
    note,
  }),
  z.object({
    action: z.literal("sent"),
    requestId,
    index,
    evidenceId: z.uuid(),
    amountCents: cents,
    reference: z.string().trim().min(2, "Enter the payment reference.").max(40),
    sentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    accountConfirmed: z.literal(true),
    amountDiffers: z.boolean().optional(),
  }),
  z.object({ action: z.literal("cannot_pay"), requestId, index, note }),
  z.object({
    action: z.literal("received"),
    requestId,
    index,
    transferId: z.uuid().nullable(),
    receivedCents: cents,
  }),
  z.object({
    action: z.literal("not_received"),
    requestId,
    index,
    transferId: z.uuid(),
    note,
  }),
]);

const PRIVATE = { "cache-control": "private, no-store" };

/**
 * `GET /api/issues/:id/payments`: how the repair is paid, for anyone. The
 * commitment and its history are for the repair's own people, and the offer
 * for a funder while nobody has committed.
 */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await settleDue(deps(scope.ctx), [(await requireReport(scope.ctx.db, id)).id]);
  return ok(
    await loadPayments(scope.ctx.db, {
      reportIdOrReference: id,
      actor: scope.session?.actor ?? null,
    }),
    200,
    PRIVATE,
  );
});

/**
 * `POST /api/issues/:id/payments`: `{ requestId, action, ... }`, signed in.
 * Each action checks the person, their seat and the stage. Sending the same
 * `requestId` again changes nothing. See docs/PAYMENTS.md.
 */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const { actor } = requireSession(scope.session);
  const body = await parseJson(request, Body);
  const d = deps(scope.ctx);
  const base = { reportIdOrReference: id, actor };
  switch (body.action) {
    case "commit":
      await commit(d, { ...base, ...body });
      break;
    case "start":
      await start(d, { ...base, ...body });
      break;
    case "end":
      await end(d, { ...base, ...body });
      break;
    case "ask":
      await ask(d, { ...base, ...body });
      break;
    case "reject":
      await reject(d, { ...base, ...body });
      break;
    case "sign":
      await sign(d, { ...base, ...body });
      break;
    case "object":
      await object(d, { ...base, ...body });
      break;
    case "decide":
      await decide(d, { ...base, ...body });
      break;
    case "sent":
      await sent(d, { ...base, ...body });
      break;
    case "cannot_pay":
      await cannotPay(d, { ...base, ...body });
      break;
    case "received":
      await received(d, { ...base, ...body });
      break;
    case "not_received":
      await notReceived(d, { ...base, ...body });
      break;
  }
  if (actor.operator && (body.action === "decide" || body.action === "end")) {
    const report = await requireReport(scope.ctx.db, id);
    await recordAdmin(scope.ctx.db, {
      actorId: actor.id,
      action: body.action === "decide" ? "objection_decided" : "funding_cancelled",
      subjectType: "repair",
      subjectId: report.id,
      summary:
        body.action === "decide"
          ? `Decided the objection to Check ${body.index + 1}: ${
              body.outcome === "recheck" ? "back to the reviewer" : "not to be paid"
            }.`
          : "Ended a bank commitment.",
    });
  }
  return ok(await loadPayments(scope.ctx.db, base), 201, PRIVATE);
});
