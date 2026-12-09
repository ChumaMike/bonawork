import { z } from "zod";
import { POLICY_VERSION } from "@/app/privacy/policy";
import { SIGN_UP_ROLE, signUp } from "@/server/auth/accounts";
import { acceptPolicies } from "@/server/auth/privacy";
import {
  createSessionToken,
  sessionCookie,
  sessionFor,
  toSession,
} from "@/server/auth/session";
import { getContext } from "@/server/context";
import { clientIp } from "@/server/demo/limits";
import { HttpError, ok, parseJson, route } from "@/server/http";
import { notifyAccount } from "@/server/notifications";
import { countSignUp } from "@/server/reports/limits";

const Body = z.object({
  kind: z.enum(Object.keys(SIGN_UP_ROLE) as [keyof typeof SIGN_UP_ROLE]),
  displayName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
  emis: z.string().max(40).optional(),
  schoolName: z.string().max(160).optional(),
  organisationName: z.string().max(120).optional(),
  note: z.string().max(500).optional(),
  /** The privacy notice and terms the person read and accepted. */
  policyVersion: z.string(),
  /** Accounts are for adults: a child's information needs a parent's consent. */
  adult: z.literal(true, { message: "Accounts are for people aged 18 or older." }),
  /** The bot trap: a field people cannot see. */
  leave_empty: z.string().optional(),
});

/**
 * `POST /api/auth/sign-up` — public. Makes an account that waits for an
 * operator, and signs it in. It joins no school or organisation until then.
 */
export const POST = route(async (request) => {
  const body = await parseJson(request, Body);
  if (body.leave_empty) {
    throw new HttpError("invalid_input", "The account was not made. Reload the page.");
  }
  if (body.policyVersion !== POLICY_VERSION) {
    throw new HttpError(
      "conflict",
      "The privacy notice and terms have changed. Reload the page and read them again.",
    );
  }
  const ctx = await getContext();
  await countSignUp(ctx.db, { ip: clientIp(request), secret: ctx.secret });
  const user = await signUp(ctx.db, body);
  await acceptPolicies(ctx.db, { userId: user.id, version: body.policyVersion });
  await notifyAccount(ctx.db, { type: "account_pending", accountId: user.id });
  return ok(toSession(sessionFor(user)), 201, {
    "set-cookie": sessionCookie(
      createSessionToken(user.id, ctx.secret, Date.now(), user.sessionVersion),
      ctx.env.NODE_ENV === "production",
    ),
  });
});
