import { eq } from "drizzle-orm";
import { z } from "zod";
import { cronAuthorised } from "@/app/api/ledger/retry/route";
import { requireOperator, requireSession } from "@/server/auth/session";
import { resetTwoStep } from "@/server/auth/two-step";
import { schema } from "@/server/db";
import { HttpError, ok, parseJson, route } from "@/server/http";
import { begin } from "@/server/request";

const Body = z.object({ email: z.string().trim().toLowerCase().email() });

/**
 * `POST /api/auth/two-step/reset` — body `{ email }`. For an operator who lost
 * their phone and their recovery codes. Another operator does it, or whoever
 * runs the server, with `CRON_SECRET`, when there is only one operator. The
 * person still needs their password, then sets up two-step login again.
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const server = cronAuthorised(request, scope.ctx.env.CRON_SECRET);
  const actorId = server
    ? null
    : requireOperator(requireSession(scope.session)).actor.id;
  const { email } = await parseJson(request, Body);
  const [user] = await scope.ctx.db
    .select({ id: schema.users.id, operator: schema.users.operator })
    .from(schema.users)
    .where(eq(schema.users.email, email));
  if (!user?.operator) throw new HttpError("not_found", "No operator uses that address.");
  await resetTwoStep(scope.ctx.db, { actorId, userId: user.id });
  return ok({ reset: true }, 200, { "cache-control": "no-store" });
});
