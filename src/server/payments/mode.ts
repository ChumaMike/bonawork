/**
 * How a repair is paid, and the settings a commitment copies. See
 * docs/PAYMENTS.md.
 */
import { and, eq } from "drizzle-orm";

import type { ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { isSampleInstitution } from "../reports/common";

type Source = Record<string, string | undefined>;

export type PaymentMode = "bank" | "escrow_sandbox";

/** Real schools use bank mode. Devnet tests may switch; production cannot. */
export function realSchoolMode(source: Source = process.env): PaymentMode {
  return source.BONAWORK_REAL_SCHOOL_MODE === "escrow_sandbox" &&
    source.VERCEL_ENV !== "production"
    ? "escrow_sandbox"
    : "bank";
}

/** Days the funder has to pay once a payment is due: 1 to 60, 7 by default. */
export function payDays(source: Source = process.env): number {
  const n = Number(source.BONAWORK_BANK_PAY_DAYS ?? "");
  return Number.isInteger(n) && n >= 1 && n <= 60 ? n : 7;
}

/** The fee in hundredths of a percent. 0 unless both settings are given; at most 10%. */
export function feeBps(source: Source = process.env): number {
  if (source.BONAWORK_FEE_ENABLED !== "true") return 0;
  const n = Number(source.BONAWORK_FEE_BPS ?? "");
  return Number.isInteger(n) && n > 0 && n <= 1_000 ? n : 0;
}

/** The fee in whole cents, rounded down. */
export const feeCents = (totalCents: number, bps: number): number =>
  Number((BigInt(totalCents) * BigInt(bps)) / BigInt(10_000));

/** What the repair already uses, or what it will use when it is funded. */
export async function paymentMode(
  db: Db,
  report: Pick<ReportRow, "id" | "institutionId">,
): Promise<PaymentMode> {
  const [commitment] = await db
    .select({ id: schema.bankCommitments.id })
    .from(schema.bankCommitments)
    .where(eq(schema.bankCommitments.reportId, report.id))
    .limit(1);
  if (commitment) return "bank";
  for (const table of [schema.escrowCases, schema.cancelledEscrows]) {
    const [row] = await db
      .select({ id: table.id })
      .from(table)
      .where(eq(table.reportId, report.id))
      .limit(1);
    if (row) return "escrow_sandbox";
  }
  if (await isSampleInstitution(db, report.institutionId)) return "escrow_sandbox";
  return realSchoolMode();
}

/** Refuses a change to the prices or the contractor once a funder has committed. */
export async function requireNotCommitted(db: Db, reportId: string): Promise<void> {
  const [row] = await db
    .select({ id: schema.bankCommitments.id })
    .from(schema.bankCommitments)
    .where(
      and(
        eq(schema.bankCommitments.reportId, reportId),
        eq(schema.bankCommitments.reopened, false),
      ),
    )
    .limit(1);
  if (row) {
    throw new HttpError(
      "conflict",
      "A funder has committed to this repair, so its prices and contractor cannot change.",
    );
  }
}
