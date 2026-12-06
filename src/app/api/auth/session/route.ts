import { createHash, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  LOCK_MINUTES,
  MAX_FAILED_SIGN_INS,
  lockMinutesLeft,
  recordFailedSignIn,
  recordSignIn,
} from "@/server/auth/accounts";
import { twoStepNeed } from "@/server/auth/two-step";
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
import { testAccountPassword } from "@/server/env";
import { isTestEmail } from "@/server/reports/common";

const Credentials = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

/** Compares two strings without leaking where they differ. */
function sameText(given: string, expected: string | null): boolean {
  if (expected === null) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** A well-formed scrypt hash of nothing in particular, to keep failures the same speed. */
const TIMING_HASH = "scrypt$16384$dGltaW5nLXNhbHQtMDAwMA$" + "A".repeat(86);

/** The signed-in session, or `null`. */
export const GET = route(async (request) => {
  const { session } = await begin(request);
  return ok(session ? toSession(session) : null);
});

/**
 * Sign in with an email address and password. Five wrong passwords in a row
 * lock the account for a while; a suspended account cannot sign in. For an
 * operator the reply has `twoStep`: they are signed in after
 * `POST /api/auth/two-step`.
 */
export const POST = route(async (request) => {
  const { email, password } = await parseJson(request, Credentials);
  const ctx = await getContext();
  const [user] = await ctx.db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email))
    .limit(1);
  // One answer for an unknown address, a wrong password and a locked account,
  // so the reply never says whether an account exists or is locked.
  const refused = new HttpError(
    "unauthenticated",
    `That email and password did not sign you in. After ${MAX_FAILED_SIGN_INS} wrong tries an account is locked for ${LOCK_MINUTES} minutes.`,
  );
  if (!user) {
    // Spend the same time as a real check.
    await verifyPassword(password, TIMING_HASH);
    throw refused;
  }
  if (lockMinutesLeft(user) > 0) {
    await verifyPassword(password, TIMING_HASH);
    throw refused;
  }
  // A test account's password is the configured one, checked against the
  // setting so a database seeded earlier with the public default stops
  // accepting it. With none configured (production) it has no password.
  const passwordOk = isTestEmail(user.email)
    ? sameText(password, testAccountPassword(ctx.env))
    : await verifyPassword(password, user.passwordHash);
  if (!passwordOk) {
    await recordFailedSignIn(ctx.db, user);
    throw refused;
  }
  if (user.suspendedAt) {
    throw new HttpError("forbidden", "This account is suspended. Contact BonaWork.");
  }
  await recordSignIn(ctx.db, user);
  const token = createSessionToken(user.id, ctx.secret, Date.now(), user.sessionVersion);
  const twoStep = await twoStepNeed(ctx.db, user);
  return ok({ ...toSession(sessionFor(user)), ...(twoStep ? { twoStep } : {}) }, 200, {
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
