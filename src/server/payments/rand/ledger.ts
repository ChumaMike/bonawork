/**
 * Our own record of test money moving through a partner: one leg at a time,
 * each written before the partner is asked and posted once, in double entry.
 *
 * In:  funder's bank, partner (rand), token, escrow.
 * Out: escrow, token, partner (rand), contractor's bank.
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import type { RandLegKind, RandLegRow } from "../../../../database/schema";
import { schema, type Db } from "../../db";
import { HttpError } from "../../http";
import type { Operation, RandProvider, Webhook } from "./provider";

/** Where each leg takes money from and puts it. */
const ROUTE: Record<RandLegKind, [from: string, to: string]> = {
  deposit: ["funder_bank", "funder_rand"],
  to_token: ["funder_rand", "funder_token"],
  lock: ["funder_token", "escrow"],
  release: ["escrow", "contractor_token"],
  refund: ["escrow", "funder_token"],
  to_rand: ["contractor_token", "contractor_rand"],
  payout: ["contractor_rand", "contractor_bank"],
};

/** The leg that must be finished, for the right amount, before this one. */
const AFTER: Partial<Record<RandLegKind, RandLegKind>> = {
  to_token: "deposit",
  lock: "to_token",
  to_rand: "release",
  payout: "to_rand",
};

export type LegInput = {
  reportId: string;
  /** For example "in", or "out:0" for Check 1. */
  trip: string;
  amountCents: number;
};

async function findLeg(db: Db, input: LegInput, kind: RandLegKind) {
  const [row] = await db
    .select()
    .from(schema.randLegs)
    .where(
      and(
        eq(schema.randLegs.reportId, input.reportId),
        eq(schema.randLegs.trip, input.trip),
        eq(schema.randLegs.kind, kind),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Writes the leg down first. The same trip and kind is always the same leg. */
async function openLeg(db: Db, kind: RandLegKind, input: LegInput): Promise<RandLegRow> {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new HttpError("invalid_input", "The amount must be whole cents above zero.");
  }
  const before = AFTER[kind];
  if (before) {
    const prior = await findLeg(db, input, before);
    if (prior?.state !== "done" || prior.amountCents !== input.amountCents) {
      throw new HttpError(
        "conflict",
        `The "${before}" step is not finished for this amount, so "${kind}" cannot start.`,
      );
    }
  }
  const at = new Date().toISOString();
  await db
    .insert(schema.randLegs)
    .values({
      id: randomUUID(),
      ...input,
      kind,
      actualCents: null,
      feeCents: 0,
      state: "pending",
      externalId: null,
      createdAt: at,
      updatedAt: at,
    })
    .onConflictDoNothing();
  const leg = await findLeg(db, input, kind);
  if (!leg || leg.amountCents !== input.amountCents) {
    throw new HttpError("conflict", "This step already exists for another amount.");
  }
  return leg;
}

/** Writes down how a leg ended. Once it has ended, nothing changes it again. */
async function finish(
  db: Db,
  legId: string,
  result: Pick<Operation, "externalId" | "state" | "actualCents" | "feeCents">,
): Promise<RandLegRow> {
  return db.transaction(async (tx) => {
    const [leg] = await tx
      .select()
      .from(schema.randLegs)
      .where(eq(schema.randLegs.id, legId))
      .for("update");
    if (leg.state !== "pending") return leg;
    const at = new Date().toISOString();
    const done = result.state === "done";
    const next: RandLegRow = {
      ...leg,
      externalId: result.externalId,
      actualCents: done ? result.actualCents : null,
      feeCents: done ? result.feeCents : 0,
      state:
        done && result.actualCents !== leg.amountCents ? "wrong_amount" : result.state,
      updatedAt: at,
    };
    await tx.update(schema.randLegs).set(next).where(eq(schema.randLegs.id, legId));
    if (done) {
      const [from, to] = ROUTE[leg.kind];
      const lines = [
        { account: from, amountCents: -(result.actualCents + result.feeCents) },
        { account: to, amountCents: result.actualCents },
        { account: "partner_fees", amountCents: result.feeCents },
      ].filter((line) => line.amountCents !== 0);
      await tx
        .insert(schema.randEntries)
        .values(lines.map((line) => ({ ...line, legId, at })));
    }
    return next;
  });
}

/**
 * Asks the partner for one leg. Safe to call again after a timeout: the leg's
 * id is the partner's idempotency key.
 */
export async function runLeg(
  db: Db,
  provider: RandProvider,
  kind: "deposit" | "to_token" | "to_rand" | "payout",
  input: LegInput & { payee?: string },
): Promise<RandLegRow> {
  const { payee, ...rest } = input;
  if (kind === "payout" && !payee) {
    throw new HttpError(
      "invalid_input",
      "A payout needs a payee the partner has checked.",
    );
  }
  const leg = await openLeg(db, kind, rest);
  if (leg.state !== "pending") return leg;
  const ask = { key: leg.id, amountCents: leg.amountCents };
  const operation =
    kind === "deposit"
      ? await provider.deposit(ask)
      : kind === "payout"
        ? await provider.payout({ ...ask, payee: payee! })
        : await provider.convert({ ...ask, to: kind === "to_token" ? "token" : "rand" });
  return finish(db, leg.id, operation);
}

/** Records a confirmed Solana transaction as a leg. The same signature counts once. */
export async function recordChainLeg(
  db: Db,
  kind: "lock" | "release" | "refund",
  input: LegInput & { signature: string },
): Promise<RandLegRow> {
  const { signature, ...rest } = input;
  const leg = await openLeg(db, kind, rest);
  return finish(db, leg.id, {
    externalId: signature,
    state: "done",
    actualCents: input.amountCents,
    feeCents: 0,
  });
}

/**
 * Handles a webhook. It is only a nudge: after the signature is checked, the
 * partner is asked what really happened, so its content is never believed.
 */
export async function receiveWebhook(
  db: Db,
  provider: RandProvider,
  hook: Webhook,
  now?: number,
): Promise<"handled" | "repeat"> {
  const notice = provider.readWebhook(hook, now);
  const [seen] = await db
    .select()
    .from(schema.randNotices)
    .where(eq(schema.randNotices.id, notice.id))
    .limit(1);
  if (seen) return "repeat";
  const operation = await provider.status(notice.key);
  const [leg] = await db
    .select()
    .from(schema.randLegs)
    .where(eq(schema.randLegs.id, notice.key))
    .limit(1);
  // A leg we do not know is left for reconciliation to show.
  if (leg && operation) await finish(db, leg.id, operation);
  // A notice that came too early must be able to come again.
  if (operation?.state === "pending") return "handled";
  const added = await db
    .insert(schema.randNotices)
    .values({ id: notice.id, receivedAt: new Date(now ?? Date.now()).toISOString() })
    .onConflictDoNothing()
    .returning();
  return added.length > 0 ? "handled" : "repeat";
}

/** What each account holds, from the entries alone. */
export async function balances(db: Db, reportId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({
      account: schema.randEntries.account,
      amount: schema.randEntries.amountCents,
    })
    .from(schema.randEntries)
    .innerJoin(schema.randLegs, eq(schema.randLegs.id, schema.randEntries.legId))
    .where(eq(schema.randLegs.reportId, reportId));
  const out = new Map<string, number>();
  for (const row of rows) out.set(row.account, (out.get(row.account) ?? 0) + row.amount);
  return out;
}
