import { z } from "zod";
import {
  approveAccount,
  createResetLink,
  listAccounts,
  revokeSessions,
  setSuspended,
} from "@/server/auth/accounts";
import { notifyAccount } from "@/server/notifications";
import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { begin } from "@/server/request";

const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("suspend"), userId: z.uuid() }),
  z.object({ action: z.literal("restore"), userId: z.uuid() }),
  z.object({ action: z.literal("reset_link"), userId: z.uuid() }),
  z.object({ action: z.literal("approve"), userId: z.uuid() }),
  z.object({ action: z.literal("sign_out"), userId: z.uuid() }),
]);

/** `GET /api/operator/accounts` — operators only. Every account, newest first. */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  return ok(await listAccounts(scope.ctx.db, session.actor), 200, {
    "cache-control": "no-store",
  });
});

/**
 * `POST /api/operator/accounts` — operators only. Body `{ action, userId }`:
 * `suspend`, `restore`, `approve` and `sign_out` (signs that account out
 * everywhere) return the account list; `reset_link` returns a one-time
 * password reset link for the operator to send to that person.
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  const body = await parseJson(request, Action);
  const { db } = scope.ctx;
  if (body.action === "reset_link") {
    const { link, token } = await createResetLink(db, {
      actor: session.actor,
      userId: body.userId,
    });
    return ok(
      {
        expiresAt: link.expiresAt,
        url: `${new URL(request.url).origin}/reset/${token}`,
      },
      201,
      { "cache-control": "no-store" },
    );
  }
  if (body.action === "approve") {
    await approveAccount(db, { actor: session.actor, userId: body.userId });
    await notifyAccount(db, { type: "account_approved", accountId: body.userId });
    return ok(await listAccounts(db, session.actor));
  }
  if (body.action === "sign_out") {
    await revokeSessions(db, { actor: session.actor, userId: body.userId });
    return ok(await listAccounts(db, session.actor));
  }
  await setSuspended(db, {
    actor: session.actor,
    userId: body.userId,
    suspended: body.action === "suspend",
  });
  return ok(await listAccounts(db, session.actor));
});
