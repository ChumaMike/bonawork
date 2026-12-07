import { randomBytes } from "node:crypto";

import { cronAuthorised } from "@/app/api/ledger/retry/route";
import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { createSandboxProvider, reconcile } from "@/server/payments/rand";
import { begin } from "@/server/request";
import { getEscrowService } from "@/server/solana";

export const maxDuration = 300;

/**
 * `GET /api/cron/reconcile`: compares the partner's record, ours and the
 * chain's, and lists the differences. Read only. For a signed-in operator, or
 * a job with `CRON_SECRET`.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const { db, env } = scope.ctx;
  if (!cronAuthorised(request, env.CRON_SECRET)) {
    requireOperator(requireSession(scope.session));
  }
  const service = await getEscrowService().catch(() => null);
  // Reading the sandbox's books needs no webhook secret, so it gets a throwaway one.
  const provider = createSandboxProvider(db, { secret: randomBytes(32).toString("hex") });
  const result = await reconcile(db, provider, service);
  if (result.differences.length > 0) {
    console.warn(`[reconcile] ${result.differences.length} difference(s) to look at`);
  }
  return ok({ ...result, chainRead: service !== null }, 200, {
    "cache-control": "private, no-store",
  });
});
