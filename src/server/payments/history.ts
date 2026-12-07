/**
 * The hash-linked record. Each entry's hash covers the entry and the hash
 * before it, so a changed, removed or reordered entry is found by
 * `verifyHistory`. Pure, so anyone holding the entries can check them.
 */
import { createHash, randomBytes } from "node:crypto";

import { canonicalJson } from "@/shared/commitment";

import type { BankPaymentEventRow } from "../../../database/schema";

export const FIRST = "0".repeat(64);

export const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

export type HashedEntry = Pick<
  BankPaymentEventRow,
  | "reportId"
  | "commitmentId"
  | "seq"
  | "kind"
  | "index"
  | "actorId"
  | "at"
  | "payload"
  | "prevHash"
>;

export const entryHash = (e: HashedEntry): string =>
  sha256(
    canonicalJson({
      v: 1,
      reportId: e.reportId,
      commitmentId: e.commitmentId,
      seq: e.seq,
      kind: e.kind,
      index: e.index,
      actorId: e.actorId,
      at: e.at,
      payload: e.payload,
      prevHash: e.prevHash,
    }),
  );

/** The position of the first entry that does not fit, or null when all do. */
export function verifyHistory(
  entries: (HashedEntry & Pick<BankPaymentEventRow, "hash">)[],
): number | null {
  let prev = FIRST;
  for (const [i, entry] of entries.entries()) {
    if (entry.seq !== i || entry.prevHash !== prev || entryHash(entry) !== entry.hash) {
      return i;
    }
    prev = entry.hash;
  }
  return null;
}

/** A salted hash, so short words cannot be guessed from the record. */
export function sealText(text: string, salt = randomBytes(16).toString("hex")) {
  return { salt, textHash: sha256(`${salt}:${text}`) };
}
