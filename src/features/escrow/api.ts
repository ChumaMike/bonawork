"use client";

/**
 * Browser calls to the escrow API (`/api/issues/:id/escrow/...`). Amounts are
 * cents of sandbox demo rand and times are unix seconds, both as strings.
 */

import type { ReviewRecord } from "@/features/agent/contracts";

export type TrancheStateName =
  "Pending" | "Claimed" | "Verified" | "Disputed" | "Released" | "Refunded";

export type EscrowTranche = {
  index: 0 | 1;
  /** "Check 1: Materials on site" or "Check 2: Work done". */
  label: string;
  detail: string;
  /** Who a release goes to, read from the escrow on chain (fixed at creation). */
  payee: { address: string; role: "supplier" | "contractor"; demo: boolean };
  amount: string;
  amountLabel: string;
  state: TrancheStateName;
  claimedAt: string;
  verifiedAt: string;
  challengeUntil: string;
  verificationDeadline: string;
  /** Unix seconds the school objected, or "0". */
  disputedAt: string;
  settledAt: string;
};

export type EscrowTx = {
  step:
    | "create"
    | "cash_in"
    | "fund"
    | "activate"
    | "claim"
    | "verify"
    | "release"
    | "refund"
    | "sweep"
    | "reassign_reviewer"
    | "dispute"
    | "resolve_refund"
    | "resolve_recheck";
  index?: 0 | 1;
  signature: string;
  at: string;
  url: string;
};

export type PublicEscrow = {
  cluster: "devnet";
  sandbox: true;
  currency: string;
  programId: string;
  escrow: { address: string; url: string };
  vault: { address: string; url: string; amount: string | null; label: string | null };
  funder: { address: string; kind: "demo" | "wallet" };
  contractor: { address: string; demo: boolean };
  reviewer: { address: string; demo: boolean };
  total: string;
  totalLabel: string;
  challengeSeconds: number;
  /** Vault tokens beyond what the open checks are owed, in cents. */
  surplus: string | null;
  surplusLabel: string | null;
  /** Made with an earlier program version; it can no longer be read here. */
  legacy: boolean;
  funded: boolean | null;
  /** Unix seconds. After it, funding that was never completed can be cancelled. */
  fundingDeadline: string | null;
  /** How long an objection may stay undecided before the check is refunded. */
  disputeSeconds: number | null;
  cancelled: boolean | null;
  tranches: EscrowTranche[] | null;
  transactions: EscrowTx[];
  readAt: string;
  chainError: string | null;
};

/** The repair budget the school confirmed with Repair Scout. Cents as numbers. */
export type RepairBudget = {
  totalCents: number;
  materialsCents: number;
  completionCents: number;
  lines: {
    description: string;
    quantity: number;
    kind: "material" | "service";
    unitPriceCents: number;
  }[];
  confirmedAt: string;
  /** Days from the money being locked to each check's deadline. */
  check1Days: number;
  check2Days: number;
  /** The times BonaWork sets for a real repair; null on a walk-through repair. */
  pilot: { challengeSeconds: number; disputeSeconds: number } | null;
};

export type ExceptionEntry =
  | {
      kind: "rejection";
      id: string;
      check: 1 | 2;
      at: string;
      by: string;
      text: string;
      answered: boolean;
    }
  | {
      kind: "dispute";
      id: string;
      check: 1 | 2;
      at: string;
      by: string;
      text: string;
      status: "open" | "refunded" | "recheck" | "timed_out";
      decidedAt: string | null;
      decision: string | null;
    }
  | { kind: "cancelled_funding"; id: string; at: string };

export type RepairExceptions = {
  entries: ExceptionEntry[];
  can: {
    reject: 1 | 2 | null;
    object: 1 | 2 | null;
    decide: 1 | 2 | null;
    resubmit: 1 | 2 | null;
    cancelFunding: boolean;
  };
};

export type Finding = { code: string; severity: "error" | "warning"; message: string };

export type PreparedVerify = {
  transaction: string;
  reviewHash: string;
  guardian: { ok: boolean; findings: Finding[] };
  description: string[];
  signer: { kind: "demo_key"; label: string; address: string };
};

export type SentStep = { signature: string; explorerUrl: string };

/** What happened to the case status after a verify (only Check 2 moves it). */
export type CaseStatusSync =
  | { changed: true; status: "verified" }
  | { changed: false; status: string; reason: string };

export type VerifySent = SentStep & { caseStatus: CaseStatusSync };

/** Where a funder's own wallet sends the sandbox rand. */
export type WalletFundingPlan = {
  escrow: string;
  vault: string;
  mint: string;
  decimals: number;
  /** Cents of sandbox rand. */
  amount: string;
  amountLabel: string;
};

export type FundTerms = {
  materials: string;
  completion: string;
  challengeSeconds: number;
  /** Who Check 1 releases to. Check 2 always releases to the contractor. */
  materialsPayee: "contractor" | "demo_supplier";
};

/** An error from the escrow API, with the program's own refusal when there is one. */
export class EscrowApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly programError: string | null = null,
    readonly findings: Finding[] = [],
  ) {
    super(message);
    this.name = "EscrowApiError";
  }
}

async function call<T>(path: string, json?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: json === undefined ? "GET" : "POST",
      credentials: "include",
      cache: "no-store",
      headers: json === undefined ? undefined : { "content-type": "application/json" },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
  } catch {
    throw new EscrowApiError("Could not reach the server. Check your connection.", 0);
  }
  let body: {
    data?: T;
    error?: { message?: string; programError?: string | null; findings?: Finding[] };
  } = {};
  try {
    body = await response.json();
  } catch {
    // Fall through to the generic error below.
  }
  if (!response.ok || body.error) {
    throw new EscrowApiError(
      body.error?.message ?? "Something went wrong. Try again.",
      response.status,
      body.error?.programError ?? null,
      body.error?.findings ?? [],
    );
  }
  return body.data as T;
}

const base = (issueId: string) => `/api/issues/${encodeURIComponent(issueId)}/escrow`;

export const escrowApi = {
  get: (issueId: string) => call<PublicEscrow | null>(base(issueId)),
  fund: (issueId: string, body: FundTerms) =>
    call<PublicEscrow>(`${base(issueId)}/fund`, body),
  /** Funding from the funder's own wallet (Pollar), step 1: create the escrow. */
  prepareWalletFunding: (issueId: string, body: FundTerms & { funderWallet: string }) =>
    call<WalletFundingPlan>(`${base(issueId)}/fund/wallet`, body),
  /** Step 2: the server reads the transfer back from Solana, then activates. */
  confirmWalletFunding: (issueId: string, signature: string) =>
    call<PublicEscrow>(`${base(issueId)}/fund/wallet/confirm`, { signature }),
  claim: (issueId: string, body: { index: 0 | 1; note: string }) =>
    call<SentStep>(`${base(issueId)}/claim`, body),
  prepareVerify: (issueId: string, body: { index: 0 | 1; review: ReviewRecord }) =>
    call<PreparedVerify>(`${base(issueId)}/verify/prepare`, body),
  submitVerify: (
    issueId: string,
    body: { index: 0 | 1; transaction: string; review: ReviewRecord },
  ) => call<VerifySent>(`${base(issueId)}/verify/submit`, body),
  release: (issueId: string, index: 0 | 1) =>
    call<SentStep>(`${base(issueId)}/release`, { index }),
  refund: (issueId: string, index: 0 | 1) =>
    call<SentStep>(`${base(issueId)}/refund`, { index }),
  /** The school's confirmed Repair Scout budget, or null. */
  budget: (issueId: string) =>
    call<RepairBudget | null>(`/api/issues/${encodeURIComponent(issueId)}/budget`),
  exceptions: (issueId: string) =>
    call<RepairExceptions>(`/api/issues/${encodeURIComponent(issueId)}/exceptions`),
  reject: (issueId: string, body: { index: 0 | 1; reasons: string }) =>
    call<RepairExceptions>(`${base(issueId)}/reject`, body),
  dispute: (issueId: string, body: { index: 0 | 1; reason: string }) =>
    call<SentStep>(`${base(issueId)}/dispute`, body),
  decide: (
    issueId: string,
    body: { index: 0 | 1; outcome: "refund" | "recheck"; decision: string },
  ) => call<SentStep>(`${base(issueId)}/dispute/decide`, body),
  cancelFunding: (issueId: string) => call<SentStep>(`${base(issueId)}/cancel`, {}),
  confirmBudget: (
    issueId: string,
    body: { lines: RepairBudget["lines"]; check1Days?: number; check2Days?: number },
  ) => call<RepairBudget>(`/api/issues/${encodeURIComponent(issueId)}/budget`, body),
  sweep: (issueId: string) =>
    call<{ sent: SentStep | null; escrow: PublicEscrow | null }>(
      `${base(issueId)}/sweep`,
      {},
    ),
};

/** "R1 234.50" from a rand amount typed by a person, as cents; null when it is not a number. */
export function randToCents(text: string): string | null {
  const clean = text.replace(/[\sR,]/g, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null;
  const [rands, cents = ""] = clean.split(".");
  return (BigInt(rands) * BigInt(100) + BigInt(cents.padEnd(2, "0") || "0")).toString();
}

/** 500000 -> "R5 000.00". */
export function formatCents(cents: number): string {
  const rands = Math.floor(cents / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `R${rands}.${String(cents % 100).padStart(2, "0")}`;
}

/** "4 min 05 s" style countdown text. */
export function formatWait(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3_600);
  const m = Math.floor((s % 3_600) / 60);
  const r = s % 60;
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m > 0) return `${m} min ${String(r).padStart(2, "0")} s`;
  return `${r} s`;
}

/** A set length of time in plain words: "48 hours", "7 days", "1 minute". */
export function plainWait(seconds: number): string {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (seconds % 86_400 === 0 && seconds >= 3 * 86_400)
    return unit(seconds / 86_400, "day");
  if (seconds % 3_600 === 0 && seconds >= 3_600) return unit(seconds / 3_600, "hour");
  if (seconds % 60 === 0 && seconds >= 60) return unit(seconds / 60, "minute");
  return formatWait(seconds);
}

/** First and last characters of an address or signature. */
export function shortKey(value: string): string {
  return value.length > 12 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value;
}
