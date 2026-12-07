/**
 * Remembers when each scheduled job last ran, so the health check can say
 * when one is late. Vercel's free plan runs each job once a day, at some
 * point in the hour it is set for.
 */
import { sql } from "drizzle-orm";

import { schema, type Db } from "../db";
import { errorFacts, logError } from "./log";

export const JOBS = ["ledger", "watchdog", "email", "payments"] as const;
export type JobName = (typeof JOBS)[number];

/** A day, plus the hour Vercel may take, plus an hour to spare. */
const LATE_MS = 26 * 3_600_000;

/** Runs a job and records how it went. A failed job still throws. */
export async function runJob<T>(
  db: Db,
  name: JobName,
  work: () => Promise<T>,
  now = Date.now(),
): Promise<T> {
  const startedAt = new Date(now).toISOString();
  await db
    .insert(schema.jobRuns)
    .values({ name, startedAt })
    .onConflictDoUpdate({ target: schema.jobRuns.name, set: { startedAt } });
  const finish = (set: { okAt?: string; lastError: string | null }) =>
    db
      .update(schema.jobRuns)
      .set(set)
      .where(sql`${schema.jobRuns.name} = ${name}`);
  try {
    const result = await work();
    await finish({ okAt: startedAt, lastError: null });
    return result;
  } catch (error) {
    logError(`job.${name}`, error);
    await finish({ lastError: errorFacts(error).kind });
    throw error;
  }
}

export type JobState = "ok" | "late" | "never_run";

/** Late means no good run for 26 hours, whether it failed or never started. */
export async function jobStates(
  db: Db,
  now = Date.now(),
): Promise<Record<JobName, JobState>> {
  const rows = await db.select().from(schema.jobRuns);
  const state = (name: JobName): JobState => {
    const row = rows.find((r) => r.name === name);
    if (!row) return "never_run";
    return row.okAt && now - Date.parse(row.okAt) < LATE_MS ? "ok" : "late";
  };
  return {
    ledger: state("ledger"),
    watchdog: state("watchdog"),
    email: state("email"),
    payments: state("payments"),
  };
}
