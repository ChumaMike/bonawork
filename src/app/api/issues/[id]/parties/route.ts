import { z } from "zod";
import { requirePermission, requireSession } from "@/server/auth/session";
import { assignContractor, listCaseParties } from "@/server/escrow";
import { ok, parseJson, route } from "@/server/http";
import { begin, requireWorld } from "@/server/request";
import { notifyRepair } from "@/server/notifications";

const Body = z.object({
  role: z.literal("contractor"),
  /** The contractor's account email. */
  email: z.string().trim().email().max(254),
});

/**
 * `GET /api/issues/:id/parties` — signed in. The filled seats on this repair
 * (funder, contractor, reviewer) by public label, and which one is yours.
 */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requireSession(scope.session);
  return ok(
    await listCaseParties(scope.ctx.db, {
      reportIdOrReference: id,
      viewerId: session.actor.id,
    }),
    200,
    { "cache-control": "no-store" },
  );
});

/**
 * `POST /api/issues/:id/parties` — the repair's own school (`case:update`).
 * Body `{ role: "contractor", email }`. Names the contractor for this repair.
 * It can be changed until money is locked. The funder and the reviewer take
 * their seats themselves, when they lock money and when they start a check.
 */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requirePermission(requireSession(scope.session), "case:update");
  const body = await parseJson(request, Body);
  await assignContractor(scope.ctx.db, {
    reportIdOrReference: id,
    email: body.email,
    actor: session.actor,
  });
  await notifyRepair(scope.ctx.db, id, { type: "contractor_named" });
  return ok(
    await listCaseParties(scope.ctx.db, {
      reportIdOrReference: id,
      viewerId: session.actor.id,
    }),
    201,
  );
});
