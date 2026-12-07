/**
 * Two-step login for operators: a six-digit code from an authenticator app
 * (TOTP, RFC 6238), or one of ten recovery codes that each work once.
 *
 * Required for every operator on a production build, and always on Vercel.
 * The session cookie says whether a code was given; `readSession` treats an
 * operator's cookie without one as signed out, so no route can forget to ask.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import type { UserRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { recordAdmin } from "./audit";
import { seal, unseal } from "./secret-box";

type Source = Record<string, string | undefined>;

const STEP_SECONDS = 30;
const MAX_WRONG = 5;
const LOCK_MS = 15 * 60_000;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function twoStepRequired(source: Source = process.env): boolean {
  if (source.VERCEL) return true;
  return source.NODE_ENV === "production" && source.OPERATOR_TWO_STEP !== "off";
}

// -------------------------------------------------------------------- codes

export function base32(bytes: Uint8Array): string {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? [])
    .map((part) => ALPHABET[parseInt(part.padEnd(5, "0"), 2)])
    .join("");
}

/** The code an authenticator app shows for a 30-second step. */
export function codeFor(secretHex: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", Buffer.from(secretHex, "hex")).update(counter).digest();
  const at = hash[19] & 15;
  return String((hash.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export const stepAt = (now: number) => Math.floor(now / 1000 / STEP_SECONDS);

const tidy = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();
const hashCode = (code: string) =>
  createHash("sha256")
    .update(`bona-recovery:${tidy(code)}`)
    .digest("hex");

// -------------------------------------------------------------------- state

async function find(db: Db, userId: string) {
  const [row] = await db
    .select()
    .from(schema.twoStepLogins)
    .where(eq(schema.twoStepLogins.userId, userId))
    .limit(1);
  return row ?? null;
}

/** What an account must still do after its password: nothing, a code, or set it up. */
export type TwoStepNeed = null | "code" | "setup";

export async function twoStepNeed(
  db: Db,
  user: Pick<UserRow, "id" | "operator">,
): Promise<TwoStepNeed> {
  if (!user.operator) return null;
  if ((await find(db, user.id))?.confirmedAt) return "code";
  return twoStepRequired() ? "setup" : null;
}

/** Makes a new secret. It does nothing until a code from it is confirmed. */
export async function startTwoStep(
  db: Db,
  user: Pick<UserRow, "id" | "operator" | "email">,
  now = Date.now(),
): Promise<{ secret: string; uri: string }> {
  if (!user.operator) {
    throw new HttpError("forbidden", "Two-step login is for operators.");
  }
  const secret = randomBytes(20);
  const values = {
    secret: seal("two-step", secret.toString("hex")),
    confirmedAt: null,
    lastStep: 0,
    recoveryHashes: [],
    failed: 0,
    lockedUntil: null,
    createdAt: new Date(now).toISOString(),
  };
  // Never replaces one already in use: that takes another operator's reset.
  const done = await db
    .insert(schema.twoStepLogins)
    .values({ userId: user.id, ...values })
    .onConflictDoUpdate({
      target: schema.twoStepLogins.userId,
      set: values,
      setWhere: sql`${schema.twoStepLogins.confirmedAt} IS NULL`,
    })
    .returning({ id: schema.twoStepLogins.userId });
  if (done.length === 0) {
    throw new HttpError("conflict", "Two-step login is already on for this account.");
  }
  const text = base32(secret);
  return {
    secret: text,
    uri: `otpauth://totp/${encodeURIComponent(`BonaWork:${user.email}`)}?secret=${text}&issuer=BonaWork`,
  };
}

/**
 * Checks a code. Each app code and each recovery code works once. Five wrong
 * ones in a row lock two-step login for 15 minutes. The first right app code
 * switches it on and returns the recovery codes, which are shown once.
 */
export async function checkTwoStep(
  db: Db,
  input: { userId: string; code: string; now?: number },
): Promise<{ recoveryCodes: string[] | null }> {
  const now = input.now ?? Date.now();
  const code = tidy(input.code);
  // The wrong-code count must be saved, so nothing is thrown inside.
  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(schema.twoStepLogins)
      .where(eq(schema.twoStepLogins.userId, input.userId))
      .for("update");
    if (!row) return "none" as const;
    if (row.lockedUntil && Date.parse(row.lockedUntil) > now) return "locked" as const;
    const save = (change: Partial<typeof row>) =>
      tx
        .update(schema.twoStepLogins)
        .set(change)
        .where(eq(schema.twoStepLogins.userId, input.userId));
    const secret = unseal("two-step", row.secret);
    if (!secret) return "unreadable" as const;

    const clear = { failed: 0, lockedUntil: null };
    const current = stepAt(now);
    // One step either side, for a phone whose clock is a little off.
    const step = [current, current - 1, current + 1].find(
      (s) => s > row.lastStep && codeFor(secret, s) === code,
    );
    if (step !== undefined) {
      if (row.confirmedAt) {
        await save({ ...clear, lastStep: step });
        return { recoveryCodes: null };
      }
      const recoveryCodes = Array.from({ length: 10 }, () =>
        base32(randomBytes(10)).replace(/(.{4})(?=.)/g, "$1-"),
      );
      await save({
        ...clear,
        lastStep: step,
        confirmedAt: new Date(now).toISOString(),
        recoveryHashes: recoveryCodes.map(hashCode),
      });
      return { recoveryCodes };
    }
    const hash = hashCode(code);
    if (row.confirmedAt && row.recoveryHashes.includes(hash)) {
      await save({
        ...clear,
        recoveryHashes: row.recoveryHashes.filter((h) => h !== hash),
      });
      return { recoveryCodes: null };
    }
    const failed = row.failed + 1;
    await save(
      failed >= MAX_WRONG
        ? { failed: 0, lockedUntil: new Date(now + LOCK_MS).toISOString() }
        : { failed },
    );
    return "wrong" as const;
  });

  if (result === "none") {
    throw new HttpError("conflict", "Set up two-step login first.");
  }
  if (result === "unreadable") {
    throw new HttpError(
      "conflict",
      "Two-step login must be set up again. Ask another operator to reset it.",
    );
  }
  if (result === "wrong" || result === "locked") {
    throw new HttpError(
      "forbidden",
      `That code did not work. After ${MAX_WRONG} wrong codes, wait 15 minutes.`,
    );
  }
  if (result.recoveryCodes) {
    await recordAdmin(db, {
      actorId: input.userId,
      action: "two_step_on",
      subjectType: "account",
      subjectId: input.userId,
      summary: "Switched on two-step login.",
      now,
    });
  }
  return result;
}

/**
 * Clears an operator's two-step login after a lost phone, and signs them out
 * everywhere. Another operator does it, or whoever runs the server (`actorId`
 * null) when there is only one operator.
 */
export async function resetTwoStep(
  db: Db,
  input: { actorId: string | null; userId: string; now?: number },
): Promise<void> {
  if (input.actorId === input.userId) {
    throw new HttpError("forbidden", "Another operator must reset your two-step login.");
  }
  const [user] = await db
    .update(schema.users)
    .set({ sessionVersion: sql`${schema.users.sessionVersion} + 1` })
    .where(eq(schema.users.id, input.userId))
    .returning({ label: schema.users.publicLabel });
  if (!user) throw new HttpError("not_found", "That account does not exist.");
  await db
    .delete(schema.twoStepLogins)
    .where(eq(schema.twoStepLogins.userId, input.userId));
  await recordAdmin(db, {
    actorId: input.actorId,
    action: "two_step_reset",
    subjectType: "account",
    subjectId: input.userId,
    summary: `Reset the two-step login of ${user.label}.`,
    now: input.now,
  });
}
