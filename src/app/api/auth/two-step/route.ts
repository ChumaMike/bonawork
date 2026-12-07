import { z } from "zod";
import {
  createSessionToken,
  readPasswordSession,
  sessionCookie,
  sessionFor,
  toSession,
} from "@/server/auth/session";
import { checkTwoStep, startTwoStep, twoStepNeed } from "@/server/auth/two-step";
import { getContext } from "@/server/context";
import { HttpError, ok, parseJson, route } from "@/server/http";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({ action: z.literal("check"), code: z.string().trim().min(6).max(40) }),
]);

const NO_STORE = { "cache-control": "no-store" };

/**
 * `GET /api/auth/two-step` — what the person in this browser must still do to
 * finish signing in: `code`, `setup` or null. `on` is whether it is switched on.
 */
export const GET = route(async (request) => {
  const ctx = await getContext();
  const half = await readPasswordSession(request, ctx.db, ctx.secret);
  if (!half) return ok({ need: null, on: false, operator: false }, 200, NO_STORE);
  const need = await twoStepNeed(ctx.db, half.user);
  return ok(
    {
      need: half.twoStep ? null : need,
      on: need === "code",
      operator: half.user.operator,
    },
    200,
    NO_STORE,
  );
});

/**
 * `POST /api/auth/two-step` — needs the password step first. `start` returns a
 * new secret for the authenticator app. `check` takes a code; a right one
 * finishes signing in, and the first one also returns the recovery codes.
 */
export const POST = route(async (request) => {
  const ctx = await getContext();
  const half = await readPasswordSession(request, ctx.db, ctx.secret);
  if (!half) throw new HttpError("unauthenticated", "Sign in with your password first.");
  const { user } = half;
  const body = await parseJson(request, Body);
  if (body.action === "start") {
    return ok(await startTwoStep(ctx.db, user), 200, NO_STORE);
  }
  if (!user.operator)
    throw new HttpError("forbidden", "Two-step login is for operators.");
  const { recoveryCodes } = await checkTwoStep(ctx.db, {
    userId: user.id,
    code: body.code,
  });
  const token = createSessionToken(
    user.id,
    ctx.secret,
    Date.now(),
    user.sessionVersion,
    true,
  );
  return ok({ session: toSession(sessionFor(user)), recoveryCodes }, 200, {
    ...NO_STORE,
    "set-cookie": sessionCookie(token, ctx.env.NODE_ENV === "production"),
  });
});
