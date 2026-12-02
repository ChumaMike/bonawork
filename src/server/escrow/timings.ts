/**
 * The times that govern a real repair. The walk-through keeps its own short
 * test values; these apply to repairs at real schools.
 *
 *   BONAWORK_FUNDING_SECONDS          how long a funder has to send the money
 *                                     after starting, before the escrow can be
 *                                     cancelled (default 86 400: one day)
 *   BONAWORK_PILOT_CHALLENGE_SECONDS  the waiting time after the reviewer signs
 *                                     a check, in which the school can object
 *                                     (default 172 800: 48 hours)
 *   BONAWORK_PILOT_DISPUTE_SECONDS    how long an objection may stay undecided
 *                                     before the check goes back to the funder
 *                                     (default 604 800: 7 days)
 *
 * The deadline for each check is set by the school when it confirms the job,
 * in days from the moment the money is locked.
 */

type Source = Record<string, string | undefined>;

/** The Solana program's own limits for the waiting time (config on devnet). */
const CHALLENGE_MIN = 60;
const CHALLENGE_MAX = 604_800;

function seconds(value: string | undefined, fallback: number, min: number, max: number) {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export type PilotTimings = {
  fundingSeconds: number;
  challengeSeconds: number;
  disputeSeconds: number;
};

export function readPilotTimings(source: Source = process.env): PilotTimings {
  return {
    fundingSeconds: seconds(source.BONAWORK_FUNDING_SECONDS, 86_400, 60, 30 * 86_400),
    challengeSeconds: seconds(
      source.BONAWORK_PILOT_CHALLENGE_SECONDS,
      172_800,
      CHALLENGE_MIN,
      CHALLENGE_MAX,
    ),
    disputeSeconds: seconds(
      source.BONAWORK_PILOT_DISPUTE_SECONDS,
      604_800,
      60,
      90 * 86_400,
    ),
  };
}

/** Days from the money being locked to each check's deadline. */
export type CheckDays = { check1Days: number; check2Days: number };

export const DEFAULT_CHECK_DAYS: CheckDays = { check1Days: 14, check2Days: 28 };

/** What a school may choose. Check 2 can never be due before Check 1. */
export const CHECK_DAYS_LIMITS = { min: 1, check1Max: 90, check2Max: 180 } as const;

/** The reason these days are not allowed, or null when they are. */
export function checkDaysProblem(days: CheckDays): string | null {
  const { min, check1Max, check2Max } = CHECK_DAYS_LIMITS;
  const whole = Number.isInteger(days.check1Days) && Number.isInteger(days.check2Days);
  if (!whole || days.check1Days < min || days.check1Days > check1Max) {
    return `Check 1 must be due between ${min} and ${check1Max} days after the money is locked.`;
  }
  if (days.check2Days < days.check1Days || days.check2Days > check2Max) {
    return `Check 2 must be due on or after Check 1, and within ${check2Max} days.`;
  }
  return null;
}

/** "48 hours", "7 days", "1 minute": a length of time in plain words. */
export function plainDuration(totalSeconds: number): string {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (totalSeconds % 86_400 === 0 && totalSeconds >= 3 * 86_400)
    return unit(totalSeconds / 86_400, "day");
  if (totalSeconds % 3_600 === 0 && totalSeconds >= 3_600)
    return unit(totalSeconds / 3_600, "hour");
  if (totalSeconds % 60 === 0 && totalSeconds >= 60)
    return unit(totalSeconds / 60, "minute");
  return unit(totalSeconds, "second");
}
