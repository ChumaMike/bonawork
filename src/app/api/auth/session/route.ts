import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  LOCK_MINUTES,
  lockMinutesLeft,
  recordFailedSignIn,
  recordSignIn,
} from "@/server/auth/accounts";
import { verifyPassword } from "@/server/auth/password";
import {
  createSessionToken,
  sessionCookie,
  sessionFor,
  toSession,
} from "@/server/auth/session";
import { getContext } from "@/server/context";
import { schema } from "@/server/db";
import { HttpError, ok, parseJson, route } from "@/server/http";
import { begin } from "@/server/request";

const Credentials = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

/** The signed-in session, or `null`. */
export const GET = route(async (request) => {
  const { session } = await begin(request);
  return ok(session ? toSession(session) : null);
});

/**
 * Sign in with an email address and password. Five wrong passwords in a row
 * lock the account for a while; a suspended account cannot sign in.
 */
export const POST = route(async (request) => {
  const { email, password } = await parseJson(request, Credentials);
  const ctx = await getContext();
  const [user] = await ctx.db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email))
    .limit(1);
  if (!user) {
    throw new HttpError("unauthenticated", "Unknown email address or wrong password.");
  }
  const locked = lockMinutesLeft(user);
  if (locked > 0) {
    throw new HttpError(
      "forbidden",
      `Too many wrong passwords. Try again in ${locked} minute${locked === 1 ? "" : "s"}.`,
    );
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    await recordFailedSignIn(ctx.db, user);
    throw new HttpError(
      "unauthenticated",
      `Unknown email address or wrong password. Five wrong passwords lock the account for ${LOCK_MINUTES} minutes.`,
    );
  }
  if (user.suspendedAt) {
    throw new HttpError("forbidden", "This account is suspended. Contact BonaWork.");
  }
  await recordSignIn(ctx.db, user);
  const token = createSessionToken(user.id, ctx.secret);
  return ok(toSession(sessionFor(user)), 200, {
    "set-cookie": sessionCookie(token, ctx.env.NODE_ENV === "production"),
  });
});

/** Sign out. */
export const DELETE = route(async () => {
  const ctx = await getContext();
  return ok(null, 200, {
    "set-cookie": sessionCookie(null, ctx.env.NODE_ENV === "production"),
  });
});
