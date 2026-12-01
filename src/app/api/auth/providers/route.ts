import { googleConfig } from "@/server/auth/google";
import { getContext } from "@/server/context";
import { ok, route } from "@/server/http";

/** `GET /api/auth/providers` — public. Which sign-in buttons this server can offer. */
export const GET = route(async () => {
  const ctx = await getContext();
  return ok({ google: googleConfig(ctx.env) !== null });
});
