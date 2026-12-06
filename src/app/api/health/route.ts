import { randomBytes } from "node:crypto";
import { count, inArray, sql } from "drizzle-orm";
import { cronAuthorised } from "@/app/api/ledger/retry/route";
import { assistantMode } from "@/server/ai/assistant";
import { getContext, type ServerContext } from "@/server/context";
import { schema } from "@/server/db";
import { filesPastRetention, retentionDays } from "@/server/evidence/removal";
import { storeIsPermanent } from "@/server/evidence/store";
import { HttpError, queryOf, route } from "@/server/http";
import { emailState } from "@/server/notifications/email-provider";
import { jobStates } from "@/server/usage/jobs";
import { logError } from "@/server/usage/log";

/** Writes a small file, reads it back and deletes it. */
async function tryStorage(ctx: ServerContext): Promise<"ok" | "failed"> {
  try {
    const bytes = new Uint8Array(randomBytes(64));
    const key = await ctx.store.put(bytes, "application/pdf");
    const back = await ctx.store.get(key);
    await ctx.store.remove(key);
    return back && Buffer.from(back).equals(Buffer.from(bytes)) ? "ok" : "failed";
  } catch (error) {
    logError("health.storage", error);
    return "failed";
  }
}

/**
 * `GET /api/health` — public. What is in use, and `attention`: the parts that
 * need someone to look (`storage`, `database`, `email`, `jobs`). The site is
 * up while `status` is `ok`.
 *
 * `?deep=1` with `CRON_SECRET` also writes and deletes a test file, and counts
 * emails that did not arrive and files past the retention period.
 */
export const GET = route(async (request) => {
  const deep = queryOf(request).deep === "1";
  try {
    const ctx = await getContext();
    if (deep && !cronAuthorised(request, ctx.env.CRON_SECRET)) {
      throw new HttpError("forbidden", "A valid x-cron-secret header is required.");
    }
    await ctx.db.execute(sql`select 1`);
    const production = ctx.env.NODE_ENV === "production";
    const email = emailState();
    const jobs = await jobStates(ctx.db);
    const permanent = storeIsPermanent(ctx.store);
    const attention: string[] = [];
    if (!permanent) attention.push("storage");
    if (production && ctx.database !== "postgres") attention.push("database");
    if (email === "incomplete") attention.push("email");
    if (production && Object.values(jobs).some((s) => s !== "ok")) attention.push("jobs");

    let details = {};
    if (deep) {
      const storageTest = await tryStorage(ctx);
      if (storageTest === "failed" && permanent) attention.push("storage");
      const [undelivered] = await ctx.db
        .select({ n: count() })
        .from(schema.emailMessages)
        .where(inArray(schema.emailMessages.status, ["failed", "uncertain"]));
      const days = retentionDays();
      details = {
        storageTest,
        emailsUndelivered: undelivered.n,
        filesPastRetention: days ? await filesPastRetention(ctx.db, days) : null,
      };
    }
    return Response.json(
      {
        status: "ok",
        service: "bona",
        ledger: ctx.ledgerMode,
        database: ctx.database,
        evidenceStore: ctx.store.kind,
        evidencePermanent: permanent,
        assistant: assistantMode(ctx.env),
        email,
        jobs,
        attention,
        ...details,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof HttpError) throw error;
    logError("health", error);
    return Response.json(
      { status: "degraded", service: "bona", error: "database unavailable" },
      { status: 503 },
    );
  }
});
