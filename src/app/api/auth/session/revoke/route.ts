import { revokeSessions } from "@/server/auth/accounts";
import { requireSession, sessionCookie } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { begin } from "@/server/request";

/**
 * `POST /api/auth/session/revoke` — signed in. Signs the caller out
 * everywhere: this browser and every other device. They sign in again with
 * their password.
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  await revokeSessions(scope.ctx.db, { actor: session.actor, userId: session.actor.id });
  return ok({ signedOut: true }, 200, {
    "set-cookie": sessionCookie(null, scope.ctx.env.NODE_ENV === "production"),
    "cache-control": "no-store",
  });
});
