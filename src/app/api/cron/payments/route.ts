import { cronAuthorised } from "@/app/api/ledger/retry/route";
import { getContext } from "@/server/context";
import { HttpError, ok, route } from "@/server/http";
import { settleAll } from "@/server/payments";
import { deps } from "@/server/request";

export const maxDuration = 300;

/**
 * `GET|POST /api/cron/payments`: marks bank payments due once the waiting time
 * has passed, and sends the one-time reminders. It moves no money. Guarded by
 * `CRON_SECRET`.
 */
export const GET = route(async (request) => {
  const ctx = await getContext();
  if (!cronAuthorised(request, ctx.env.CRON_SECRET)) {
    throw new HttpError("forbidden", "A valid x-cron-secret header is required.");
  }
  return ok(await settleAll(deps(ctx)));
});

export const POST = GET;
