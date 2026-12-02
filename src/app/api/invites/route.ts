import { z } from "zod";
import { UserRoleSchema } from "@/shared";
import { createInvite, listInvites, revokeInvite } from "@/server/auth/accounts";
import { requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { begin } from "@/server/request";

const Create = z.object({
  role: UserRoleSchema,
  institutionId: z.uuid().nullish(),
  email: z.string().trim().toLowerCase().email().max(254).nullish().or(z.literal("")),
  note: z.string().trim().max(200).nullish(),
  operator: z.boolean().optional(),
  /** The funder, contractor or reviewer organisation the person joins. */
  organisationId: z.uuid().nullish(),
  orgAdmin: z.boolean().optional(),
});

const Revoke = z.object({ id: z.uuid() });

/**
 * `GET /api/invites` — signed in. An operator sees every invite; anyone else
 * sees the ones they made. Tokens are never listed: a link is shown once.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  return ok(await listInvites(scope.ctx.db, session.actor), 200, {
    "cache-control": "no-store",
  });
});

/**
 * `POST /api/invites` — an operator (any role), a school for its own
 * contractors, or an organisation's administrator for colleagues in that
 * organisation. An account made from anyone's invite but an operator's waits
 * for an operator's approval. Returns the one-time link to send to the person. The link is
 * not stored and cannot be shown again; make a new invite if it is lost.
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  const body = await parseJson(request, Create);
  const { link, token } = await createInvite(scope.ctx.db, {
    actor: session.actor,
    invite: {
      role: body.role,
      institutionId: body.institutionId ?? null,
      email: body.email || null,
      note: body.note ?? null,
      operator: body.operator ?? false,
      organisationId: body.organisationId ?? null,
      orgAdmin: body.orgAdmin ?? false,
    },
  });
  return ok(
    {
      id: link.id,
      expiresAt: link.expiresAt,
      url: `${new URL(request.url).origin}/invite/${token}`,
    },
    201,
    { "cache-control": "no-store" },
  );
});

/** `DELETE /api/invites` — body `{ id }`. Cancels an invite that is still open. */
export const DELETE = route(async (request) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  const body = await parseJson(request, Revoke);
  await revokeInvite(scope.ctx.db, { actor: session.actor, id: body.id });
  return ok(await listInvites(scope.ctx.db, session.actor));
});
