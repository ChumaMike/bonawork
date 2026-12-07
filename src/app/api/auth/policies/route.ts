import { z } from "zod";
import { POLICY_VERSION } from "@/app/privacy/policy";
import { acceptPolicies, hasAcceptedPolicies } from "@/server/auth/privacy";
import { readPasswordSession } from "@/server/auth/session";
import { getContext } from "@/server/context";
import { HttpError, ok, parseJson, route } from "@/server/http";
import { isTestEmail } from "@/server/reports/common";

const Body = z.object({ version: z.string().max(40) });
const NO_STORE = { "cache-control": "no-store" };

/**
 * `GET /api/auth/policies` — whether the signed-in person accepted the current
 * privacy notice and terms. Test accounts are never asked.
 */
export const GET = route(async (request) => {
  const ctx = await getContext();
  const found = await readPasswordSession(request, ctx.db, ctx.secret);
  if (!found) throw new HttpError("unauthenticated", "Sign in to continue.");
  const accepted =
    isTestEmail(found.user.email) || (await hasAcceptedPolicies(ctx.db, found.user.id));
  return ok({ version: POLICY_VERSION, accepted }, 200, NO_STORE);
});

/** `POST /api/auth/policies` — body `{ version }`. Records the acceptance. */
export const POST = route(async (request) => {
  const ctx = await getContext();
  const found = await readPasswordSession(request, ctx.db, ctx.secret);
  if (!found) throw new HttpError("unauthenticated", "Sign in to continue.");
  const { version } = await parseJson(request, Body);
  await acceptPolicies(ctx.db, { userId: found.user.id, version });
  return ok({ version, accepted: true }, 200, NO_STORE);
});
