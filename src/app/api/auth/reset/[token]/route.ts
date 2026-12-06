import { z } from "zod";
import { describeReset, resetPassword } from "@/server/auth/accounts";
import {
  createSessionToken,
  sessionCookie,
  sessionFor,
  toSession,
} from "@/server/auth/session";
import { twoStepNeed } from "@/server/auth/two-step";
import { getContext } from "@/server/context";
import { HttpError, ok, parseJson, route } from "@/server/http";

const Body = z.object({ password: z.string().min(1).max(200) });

/** `GET /api/auth/reset/:token` — public. Whether the reset link can still be used. */
export const GET = route<{ token: string }>(async (_request, { token }) => {
  const ctx = await getContext();
  const reset = await describeReset(ctx.db, token);
  if (!reset) throw new HttpError("not_found", "This link is not valid.");
  return ok(reset, 200, { "cache-control": "no-store" });
});

/**
 * `POST /api/auth/reset/:token` — public. Body `{ password }`. Sets the new
 * password, clears any sign-in lock and signs the person in. Works once. An
 * operator still needs their two-step code (`twoStep` in the reply).
 */
export const POST = route<{ token: string }>(async (request, { token }) => {
  const body = await parseJson(request, Body);
  const ctx = await getContext();
  const user = await resetPassword(ctx.db, { token, password: body.password });
  if (user.suspendedAt) {
    throw new HttpError("forbidden", "This account is suspended. Contact BonaWork.");
  }
  const twoStep = await twoStepNeed(ctx.db, user);
  return ok({ ...toSession(sessionFor(user)), ...(twoStep ? { twoStep } : {}) }, 200, {
    "set-cookie": sessionCookie(
      createSessionToken(user.id, ctx.secret, Date.now(), user.sessionVersion),
      ctx.env.NODE_ENV === "production",
    ),
  });
});
