/**
 * People signing with their own keys. Off, and devnet only: it needs
 * BONAWORK_OWN_KEYS=true and never runs in production.
 *
 * Any wallet that can sign bytes fits: an embedded wallet, a hardware key or
 * the device key in src/features/payments/device-key.ts. The server never sees
 * a private key. It keeps the address, after the person proved they hold it.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import {
  address,
  getBase58Encoder,
  getPublicKeyFromAddress,
  isAddress,
  signatureBytes,
  verifySignature,
  type Address,
} from "@solana/kit";
import { eq } from "drizzle-orm";

import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { findCaseParty } from "./parties";

const LINK_MS = 10 * 60_000;

export function ownKeysOn(source: Record<string, string | undefined> = process.env) {
  return source.BONAWORK_OWN_KEYS === "true" && source.VERCEL_ENV !== "production";
}

export function requireOwnKeys(): void {
  if (!ownKeysOn()) {
    throw new HttpError("not_found", "Signing with your own key is switched off.");
  }
}

/** An HMAC for one purpose, so one kind of token can never be used as another. */
export const seal = (secret: string, purpose: string, text: string): string =>
  createHmac("sha256", secret).update(`${purpose}:${text}`).digest("hex");

export function sameSeal(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The text a person signs to show that they hold the key. */
export function linkMessage(
  secret: string,
  userId: string,
  wallet: string,
  expires: number,
): string {
  const text = `BonaWork (Solana devnet)\nUse ${wallet} for my account.\nAccount ${userId}\nValid until ${expires}`;
  return `${text}\n${seal(secret, "own-key-link", text)}`;
}

export function startLink(
  secret: string,
  userId: string,
  wallet: string,
  now = Date.now(),
) {
  requireOwnKeys();
  if (!isAddress(wallet)) throw new HttpError("invalid_input", "Not a Solana address.");
  const expires = now + LINK_MS;
  return { expires, message: linkMessage(secret, userId, wallet, expires) };
}

/** Keeps the address once its signature over the message is right. It cannot be swapped here. */
export async function finishLink(
  db: Db,
  secret: string,
  input: { userId: string; wallet: string; expires: number; signature: string },
  now = Date.now(),
): Promise<Address> {
  requireOwnKeys();
  if (!isAddress(input.wallet)) {
    throw new HttpError("invalid_input", "Not a Solana address.");
  }
  if (input.expires < now || input.expires > now + LINK_MS) {
    throw new HttpError("conflict", "That took too long. Start again.");
  }
  const message = linkMessage(secret, input.userId, input.wallet, input.expires);
  if (!(await signedBy(input.wallet, input.signature, Buffer.from(message)))) {
    throw new HttpError("forbidden", "The signature does not match this key.");
  }
  await db
    .insert(schema.personWallets)
    .values({
      userId: input.userId,
      address: input.wallet,
      createdAt: new Date(now).toISOString(),
    })
    .onConflictDoNothing();
  if ((await walletOf(db, input.userId)) !== input.wallet) {
    throw new HttpError(
      "conflict",
      "This account already uses another key, or this key belongs to another account.",
    );
  }
  return input.wallet;
}

async function signedBy(wallet: Address, signature: string, bytes: Uint8Array) {
  try {
    return await verifySignature(
      await getPublicKeyFromAddress(wallet),
      signatureBytes(Uint8Array.from(getBase58Encoder().encode(signature))),
      bytes,
    );
  } catch {
    return false;
  }
}

export async function walletOf(db: Db, userId: string | null): Promise<Address | null> {
  if (!userId) return null;
  const [row] = await db
    .select()
    .from(schema.personWallets)
    .where(eq(schema.personWallets.userId, userId))
    .limit(1);
  return row ? address(row.address) : null;
}

export type OwnAddresses = Record<
  "funder" | "contractor" | "school" | "reviewer",
  Address
>;

/**
 * The four people's own addresses for a new escrow. Refused until all four
 * have one, so an escrow never mixes people's keys with keys we hold.
 */
export async function ownAddresses(
  db: Db,
  reportId: string,
  funderId: string | null,
): Promise<OwnAddresses> {
  requireOwnKeys();
  const [budget] = await db
    .select({ by: schema.repairBudgets.confirmedBy })
    .from(schema.repairBudgets)
    .where(eq(schema.repairBudgets.reportId, reportId))
    .limit(1);
  const found = {
    funder: await walletOf(db, funderId),
    contractor: await walletOf(
      db,
      (await findCaseParty(db, reportId, "contractor"))?.userId ?? null,
    ),
    // The person who confirmed the prices speaks for the school.
    school: await walletOf(db, budget?.by ?? null),
    reviewer: await walletOf(
      db,
      (await findCaseParty(db, reportId, "reviewer"))?.userId ?? null,
    ),
  };
  const missing = Object.entries(found)
    .filter(([, wallet]) => !wallet)
    .map(([role]) => role);
  if (missing.length > 0) {
    throw new HttpError(
      "conflict",
      `These people have not set up their own key yet: ${missing.join(", ")}.`,
    );
  }
  return found as OwnAddresses;
}
