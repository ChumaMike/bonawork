import * as watchdog from "@/app/api/cron/watchdog/route";
import * as ledger from "@/app/api/ledger/retry/route";
import { getContext } from "@/server/context";
import { HttpError, ok, route } from "@/server/http";
import { retryEmails } from "@/server/notifications/email";
import { JOBS, runJob, type JobName } from "@/server/usage/jobs";

export const maxDuration = 300;

/** Thrown so a job that answered with an error counts as failed. */
class JobFailed extends Error {
  override name = "JobFailed";
  constructor(readonly response: Response) {
    super();
  }
}

const passed = (response: Response) => {
  if (!response.ok) throw new JobFailed(response);
  return response;
};

/**
 * `GET /api/health/jobs/:name` — what `vercel.json` calls each day: `ledger`,
 * `watchdog` or `email`. Runs the job and records the time, so
 * `GET /api/health` can say when one is late. Guarded by `CRON_SECRET`.
 */
export const GET = route<{ name: string }>(async (request, { name }) => {
  const ctx = await getContext();
  if (!ledger.cronAuthorised(request, ctx.env.CRON_SECRET)) {
    throw new HttpError("forbidden", "A valid x-cron-secret header is required.");
  }
  if (!(JOBS as readonly string[]).includes(name)) {
    throw new HttpError("not_found", "There is no such job.");
  }
  const work: Record<JobName, () => Promise<Response>> = {
    ledger: async () => passed(await ledger.GET(request)),
    watchdog: async () =>
      passed(await watchdog.GET(request, { params: Promise.resolve({}) })),
    email: async () => ok({ tried: await retryEmails(ctx.db) }),
  };
  try {
    return await runJob(ctx.db, name as JobName, work[name as JobName]);
  } catch (error) {
    if (error instanceof JobFailed) return error.response;
    throw error;
  }
});
