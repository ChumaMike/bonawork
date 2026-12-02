import { z } from "zod";
import { acceptInvite, describeInvite } from "@/server/auth/accounts";
import {
  createSessionToken,
  sessionCookie,
  sessionFor,
  toSession,
} from "@/server/auth/session";
import { getContext } from "@/server/context";
import { HttpError, ok, parseJson, route } from "@/server/http";
import { notifyAccount } from "@/server/notifications";

const Accept = z.object({
  displayName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
});

/**
 * `GET /api/invites/:token` — public. What the invite is for (role, school,
 * the email it is tied to) and whether it can still be used.
 */
export const GET = route<{ token: string }>(async (_request, { token }) => {
  const ctx = await getContext();
  const invite = await describeInvite(ctx.db, token);
  if (!invite) throw new HttpError("not_found", "This link is not valid.");
  return ok(invite, 200, { "cache-control": "no-store" });
});

/**
 * `POST /api/invites/:token` — public. Body `{ displayName, email, password }`.
 * Makes the account the invite names and signs it in. The link works once.
 */
export const POST = route<{ token: string }>(async (request, { token }) => {
  const body = await parseJson(request, Accept);
  const ctx = await getContext();
  const user = await acceptInvite(ctx.db, { token, ...body });
  // Invited by a school or an organisation: an operator approves it first.
  if (user.approvedAt === null) {
    await notifyAccount(ctx.db, { type: "account_pending", accountId: user.id });
  }
  return ok(toSession(sessionFor(user)), 201, {
    "set-cookie": sessionCookie(
      createSessionToken(user.id, ctx.secret, Date.now(), user.sessionVersion),
      ctx.env.NODE_ENV === "production",
    ),
  });
});
