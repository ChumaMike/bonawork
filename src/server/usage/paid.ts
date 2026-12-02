/**
 * The guard on every route that costs money per call: Bona AI (the AI
 * gateway), voice (ElevenLabs) and shop price lookups.
 *
 * Who may call: a signed-in account, or a browser inside the walk-through
 * (it holds the signed walk-through cookie). Nobody else.
 *
 * How much: counted per day in the database, so the count holds across server
 * instances and restarts.
 *
 *   BONAWORK_PAID_CALLS_PER_ACCOUNT_DAY  one real account, per day   (default 100)
 *   BONAWORK_PAID_CALLS_PER_IP_DAY       one network address, per day, for
 *                                        test accounts and the walk-through (default 150)
 *   BONAWORK_PAID_CALLS_PER_DAY          the whole deployment, per day (default 2000)
 *
 * The defaults are engineering limits to stop a runaway bill, not prices.
 * A value of 0 switches that kind of caller off.
 */
import { createHmac } from "node:crypto";

import { lt, sql } from "drizzle-orm";

import { readSession, type AuthenticatedSession } from "../auth/session";
import { getContext, type ServerContext } from "../context";
import { schema, type Db } from "../db";
import { clientIp } from "../demo/limits";
import { readDemoCookie } from "../demo/guided";
import { HttpError } from "../http";

type Source = Record<string, string | undefined>;

export type PaidLimits = { perAccountDay: number; perIpDay: number; perDay: number };

function limit(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

export function readPaidLimits(source: Source = process.env): PaidLimits {
  return {
    perAccountDay: limit(source.BONAWORK_PAID_CALLS_PER_ACCOUNT_DAY, 100),
    perIpDay: limit(source.BONAWORK_PAID_CALLS_PER_IP_DAY, 150),
    perDay: limit(source.BONAWORK_PAID_CALLS_PER_DAY, 2000),
  };
}

/** The UTC day a call counts towards, e.g. `2026-12-02`. */
export const dayOf = (now = Date.now()): string => new Date(now).toISOString().slice(0, 10);

/** Adds one to a bucket for the day and returns the new count. */
async function bump(db: Db, day: string, bucket: string): Promise<number> {
  const [row] = await db
    .insert(schema.paidCalls)
    .values({ day, bucket, count: 1 })
    .onConflictDoUpdate({
      target: [schema.paidCalls.day, schema.paidCalls.bucket],
      set: { count: sql`${schema.paidCalls.count} + 1` },
    })
    .returning({ count: schema.paidCalls.count });
  return row?.count ?? 1;
}

/** Network addresses are counted by a keyed hash, never stored as they are. */
const ipBucket = (ip: string, secret: string): string =>
  `ip:${createHmac("sha256", `bona-paid:${secret}`).update(ip).digest("hex").slice(0, 32)}`;

export type PaidCaller = {
  /** The signed-in account, when there is one. */
  session: AuthenticatedSession | null;
  /** The address the proxy reports. */
  ip: string;
  /** True when the browser holds a valid walk-through cookie. */
  walkThrough: boolean;
};

/**
 * Counts one paid call for this caller and refuses it when the caller, or the
 * whole deployment, has used the day's allowance.
 */
export async function countPaidCall(
  ctx: Pick<ServerContext, "db" | "secret">,
  caller: PaidCaller,
  options: { limits?: PaidLimits; now?: number } = {},
): Promise<void> {
  if (!caller.session && !caller.walkThrough) {
    throw new HttpError(
      "unauthenticated",
      "Sign in, or open the walk-through, to use Bona AI and voice.",
    );
  }
  const limits = options.limits ?? readPaidLimits();
  const day = dayOf(options.now);
  // Test accounts are shared by everyone in the walk-through, so they are
  // counted by network address. A real account is counted as itself.
  const real = caller.session !== null && !caller.session.actor.test;
  const own = real ? `user:${caller.session!.actor.id}` : ipBucket(caller.ip, ctx.secret);
  const ownLimit = real ? limits.perAccountDay : limits.perIpDay;
  if ((await bump(ctx.db, day, own)) > ownLimit) {
    throw new HttpError(
      "rate_limited",
      "You have used today's Bona AI and voice allowance. It resets at midnight UTC.",
    );
  }
  const total = await bump(ctx.db, day, "all");
  if (total > limits.perDay) {
    throw new HttpError(
      "rate_limited",
      "Bona AI and voice have reached today's limit for everyone. Try again tomorrow.",
    );
  }
  // First call of a day: drop counts older than a month.
  if (total === 1) {
    const cutoff = dayOf((options.now ?? Date.now()) - 31 * 86_400_000);
    await ctx.db
      .delete(schema.paidCalls)
      .where(lt(schema.paidCalls.day, cutoff));
  }
}

/**
 * For route handlers: reads who is calling and counts the call. Returns the
 * session so the handler does not read it twice.
 */
export async function requirePaidAccess(
  request: Request,
): Promise<{ ctx: ServerContext; session: AuthenticatedSession | null }> {
  const ctx = await getContext();
  const session = await readSession(request, ctx.db, ctx.secret);
  await countPaidCall(ctx, {
    session,
    ip: clientIp(request),
    walkThrough: readDemoCookie(request, ctx.secret) !== null,
  });
  return { ctx, session };
}
