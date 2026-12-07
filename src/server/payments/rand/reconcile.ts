/**
 * Compares three records of the same money: the partner's, ours and the
 * chain's. It changes nothing. Every difference goes to an operator.
 */
import { address } from "@solana/kit";
import { and, desc, gte, or, eq } from "drizzle-orm";

import type { EscrowTxRecord } from "../../../../database/schema";
import type { EscrowService } from "@/server/solana";

import { schema, type Db } from "../../db";
import type { RandProvider } from "./provider";

export type Difference = {
  where: "partner" | "record" | "chain";
  /** The repair's reference, when it is known. */
  repair: string | null;
  /** One plain sentence for the operator. */
  what: string;
};

export type Reconciliation = {
  at: string;
  legs: number;
  escrows: number;
  /** True when there were more escrows than one run reads. */
  more: boolean;
  differences: Difference[];
};

const DAY = 86_400_000;
const MAX_ESCROWS = 50;
/** A transaction in flight is not a difference yet. */
const SETTLING_MS = 5 * 60_000;

const rand = (cents: number | bigint) => {
  const n = BigInt(cents);
  const abs = n < BigInt(0) ? -n : n;
  return `${n < BigInt(0) ? "-" : ""}R${abs / BigInt(100)}.${String(abs % BigInt(100)).padStart(2, "0")}`;
};

/** What our own list of transactions says the vault should hold. */
export function recordedVault(
  amounts: readonly [string, string],
  transactions: readonly EscrowTxRecord[],
): bigint {
  const funded = transactions.some((t) => t.step === "fund" || t.step === "activate");
  if (!funded) return BigInt(0);
  const settled = new Set(
    transactions
      .filter((t) => ["release", "refund", "resolve_refund"].includes(t.step))
      .map((t) => t.index),
  );
  return ([0, 1] as const)
    .filter((i) => !settled.has(i))
    .reduce((sum, i) => sum + BigInt(amounts[i]), BigInt(0));
}

export async function reconcile(
  db: Db,
  provider: RandProvider | null,
  service: Pick<EscrowService, "getCaseOnChain"> | null,
  now = Date.now(),
): Promise<Reconciliation> {
  const differences: Difference[] = [];
  const legs = await db
    .select({ leg: schema.randLegs, repair: schema.reports.reference })
    .from(schema.randLegs)
    .innerJoin(schema.reports, eq(schema.reports.id, schema.randLegs.reportId));

  // Ours against itself: every leg's entries add up to zero, and match its state.
  const sums = new Map<string, { total: number; lines: number }>();
  for (const entry of await db.select().from(schema.randEntries)) {
    const sum = sums.get(entry.legId) ?? { total: 0, lines: 0 };
    sums.set(entry.legId, {
      total: sum.total + entry.amountCents,
      lines: sum.lines + 1,
    });
  }
  for (const { leg, repair } of legs) {
    const sum = sums.get(leg.id);
    const moved = leg.state === "done" || leg.state === "wrong_amount";
    if (moved ? !sum || sum.lines < 2 || sum.total !== 0 : sum) {
      differences.push({
        where: "record",
        repair,
        what: `The entries for "${leg.kind}" do not balance.`,
      });
    }
    if (leg.state === "wrong_amount") {
      differences.push({
        where: "partner",
        repair,
        what: `"${leg.kind}" moved ${rand(leg.actualCents ?? 0)} instead of ${rand(leg.amountCents)}.`,
      });
    }
    if (leg.state === "failed") {
      differences.push({ where: "partner", repair, what: `"${leg.kind}" failed.` });
    }
    if (leg.state === "pending" && now - Date.parse(leg.createdAt) > DAY) {
      differences.push({
        where: "partner",
        repair,
        what: `"${leg.kind}" for ${rand(leg.amountCents)} has been waiting for more than a day.`,
      });
    }
  }

  // Ours against the partner's.
  if (provider) {
    const theirs = new Map((await provider.list()).map((op) => [op.key, op]));
    const chainKinds = new Set(["lock", "release", "refund"]);
    for (const { leg, repair } of legs) {
      if (chainKinds.has(leg.kind)) continue;
      const op = theirs.get(leg.id);
      theirs.delete(leg.id);
      if (!op) {
        if (leg.state !== "pending") {
          differences.push({
            where: "partner",
            repair,
            what: `We have "${leg.kind}" for ${rand(leg.amountCents)}; the partner does not.`,
          });
        }
        continue;
      }
      const ours = leg.state === "wrong_amount" ? "done" : leg.state;
      if (op.state !== ours) {
        differences.push({
          where: "partner",
          repair,
          what: `"${leg.kind}" is ${op.state} at the partner and ${ours} in our record.`,
        });
      } else if (
        ours === "done" &&
        (op.actualCents !== leg.actualCents || op.feeCents !== leg.feeCents)
      ) {
        differences.push({
          where: "partner",
          repair,
          what: `"${leg.kind}" is ${rand(op.actualCents)} at the partner and ${rand(leg.actualCents ?? 0)} in our record.`,
        });
      }
    }
    for (const op of theirs.values()) {
      differences.push({
        where: "partner",
        repair: null,
        what: `The partner has a "${op.kind}" of ${rand(op.actualCents)} that we did not ask for.`,
      });
    }
  }

  // Ours against the chain's.
  const rows = service
    ? await db
        .select({ row: schema.escrowCases, repair: schema.reports.reference })
        .from(schema.escrowCases)
        .innerJoin(schema.reports, eq(schema.reports.id, schema.escrowCases.reportId))
        .where(
          and(
            gte(schema.escrowCases.layout, 2),
            or(
              eq(schema.escrowCases.watch, true),
              gte(schema.escrowCases.updatedAt, new Date(now - 7 * DAY).toISOString()),
            ),
          ),
        )
        .orderBy(desc(schema.escrowCases.updatedAt))
        .limit(MAX_ESCROWS + 1)
    : [];
  const checked = rows.slice(0, MAX_ESCROWS);
  for (const { row, repair } of checked) {
    if (now - Date.parse(row.updatedAt) < SETTLING_MS) continue;
    const ours = recordedVault(row.trancheAmounts, row.transactions);
    try {
      const held = (await service!.getCaseOnChain(address(row.escrowAddress))).vault
        .amount;
      if (held !== ours) {
        differences.push({
          where: "chain",
          repair,
          what: `The escrow holds ${rand(held)} on Solana. Our record says ${rand(ours)}.`,
        });
      }
    } catch {
      differences.push({
        where: "chain",
        repair,
        what: "The escrow could not be read on Solana, so it was not compared.",
      });
    }
  }
  return {
    at: new Date(now).toISOString(),
    legs: legs.length,
    escrows: checked.length,
    more: rows.length > MAX_ESCROWS,
    differences,
  };
}
