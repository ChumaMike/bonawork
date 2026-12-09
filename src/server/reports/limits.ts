/**
 * Limits on reports made without signing in.
 *
 *   BONAWORK_REPORTS_PER_IP_HOUR     one network address, per hour (default 10)
 *   BONAWORK_REPORTS_PER_IP_DAY      one network address, per day  (default 30)
 *   BONAWORK_REPORTS_PER_SCHOOL_DAY  one school, per day           (default 40)
 *
 * Many phones share one address on South African mobile networks, so the
 * address limits are loose and the school limit catches what they let through.
 */
import { createHmac } from "node:crypto";

import { lt, sql } from "drizzle-orm";

import { schema, type Db } from "../db";
import { HttpError } from "../http";

type Source = Record<string, string | undefined>;

const whole = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return value?.trim() && Number.isInteger(n) && n >= 0 ? n : fallback;
};

export const readReportLimits = (source: Source = process.env) => ({
  perIpHour: whole(source.BONAWORK_REPORTS_PER_IP_HOUR, 10),
  perIpDay: whole(source.BONAWORK_REPORTS_PER_IP_DAY, 30),
  perSchoolDay: whole(source.BONAWORK_REPORTS_PER_SCHOOL_DAY, 40),
});

async function bump(db: Db, window: string, bucket: string): Promise<number> {
  const [row] = await db
    .insert(schema.reportLimits)
    .values({ window, bucket, count: 1 })
    .onConflictDoUpdate({
      target: [schema.reportLimits.window, schema.reportLimits.bucket],
      set: { count: sql`${schema.reportLimits.count} + 1` },
    })
    .returning({ count: schema.reportLimits.count });
  return row.count;
}

/** Counts one signed-out report and refuses it when a limit is passed. */
export async function countGuestReport(
  db: Db,
  input: {
    ip: string;
    secret: string;
    institutionId: string;
    now?: number;
    limits?: ReturnType<typeof readReportLimits>;
  },
): Promise<void> {
  const now = input.now ?? Date.now();
  const limits = input.limits ?? readReportLimits();
  const hour = new Date(now).toISOString().slice(0, 13);
  const day = hour.slice(0, 10);
  // The day is part of the key, so one address cannot be followed across days.
  const ip = `ip:${createHmac("sha256", `bona-report:${day}:${input.secret}`)
    .update(input.ip)
    .digest("hex")
    .slice(0, 32)}`;
  await db
    .delete(schema.reportLimits)
    .where(
      lt(
        schema.reportLimits.window,
        new Date(now - 2 * 86_400_000).toISOString().slice(0, 10),
      ),
    );
  if (
    (await bump(db, hour, ip)) > limits.perIpHour ||
    (await bump(db, day, ip)) > limits.perIpDay
  ) {
    throw new HttpError(
      "rate_limited",
      "Many reports came from this network today. Your report is kept on this phone. Try again in an hour.",
    );
  }
  if ((await bump(db, day, `school:${input.institutionId}`)) > limits.perSchoolDay) {
    throw new HttpError(
      "rate_limited",
      "This school has had many reports today. Your report is kept on this phone. Try again tomorrow.",
    );
  }
}

/** At most this many accounts made from one network address, per hour and per day. */
const SIGN_UPS = { perIpHour: 5, perIpDay: 20 };

/** Counts one sign-up and refuses it past the limit. */
export async function countSignUp(
  db: Db,
  input: { ip: string; secret: string; now?: number },
): Promise<void> {
  const now = input.now ?? Date.now();
  const hour = `signup:${new Date(now).toISOString().slice(0, 13)}`;
  const day = hour.slice(0, 17);
  const ip = `ip:${createHmac("sha256", `bona-signup:${day}:${input.secret}`)
    .update(input.ip)
    .digest("hex")
    .slice(0, 32)}`;
  if (
    (await bump(db, hour, ip)) > SIGN_UPS.perIpHour ||
    (await bump(db, day, ip)) > SIGN_UPS.perIpDay
  ) {
    throw new HttpError(
      "rate_limited",
      "Many accounts were made from this network today. Try again in an hour.",
    );
  }
}
