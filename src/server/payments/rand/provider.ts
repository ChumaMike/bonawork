/**
 * The one shape every rand partner must fit: money from a bank account to a
 * rand token and back. Amounts are whole cents. Only the sandbox exists. Real
 * money is off in code: see docs/REAL_ESCROW.md before adding a live partner.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type ProviderKind = "deposit" | "to_token" | "to_rand" | "payout";

export type Quote = {
  kind: ProviderKind;
  amountCents: number;
  /** Charged on top, never taken out of the amount. */
  feeCents: number;
  expiresAt: string;
};

export type Operation = {
  /** Our leg id, sent as the idempotency key. */
  key: string;
  externalId: string;
  kind: ProviderKind;
  state: "pending" | "done" | "failed";
  actualCents: number;
  feeCents: number;
};

export type Ask = {
  key: string;
  amountCents: number;
};

export type Webhook = { body: string; signature: string };

export interface RandProvider {
  readonly name: string;
  /** There is no "live" here on purpose. */
  readonly mode: "test";
  quote(kind: ProviderKind, amountCents: number): Promise<Quote>;
  /** Expect an EFT from the funder. */
  deposit(ask: Ask): Promise<Operation>;
  /** Rand to token, or token to rand. */
  convert(ask: Ask & { to: "token" | "rand" }): Promise<Operation>;
  /** Pay `payee` (the partner's own id for a checked person, never an account number). */
  payout(ask: Ask & { payee: string }): Promise<Operation>;
  status(key: string): Promise<Operation | null>;
  /** Everything the partner has on its books, for reconciliation. */
  list(): Promise<Operation[]>;
  /** Checks the signature and age, or throws `BadWebhookError`. */
  readWebhook(hook: Webhook, now?: number): { id: string; key: string };
}

export class BadWebhookError extends Error {
  constructor(reason: string) {
    super(`Webhook refused: ${reason}.`);
    this.name = "BadWebhookError";
  }
}

/** Webhooks older than this are refused, so a captured one cannot be replayed later. */
const MAX_AGE_MS = 5 * 60_000;

const mac = (secret: string, text: string) =>
  createHmac("sha256", secret).update(text).digest("hex");

/** `t=<ms>,v1=<hex>`, over the time and the exact bytes of the body. */
export const signWebhook = (secret: string, body: string, now: number): string =>
  `t=${now},v1=${mac(secret, `${now}.${body}`)}`;

export function checkWebhook(secret: string, hook: Webhook, now = Date.now()): void {
  const match = /^t=(\d{1,15}),v1=([0-9a-f]{64})$/.exec(hook.signature);
  if (!match) throw new BadWebhookError("the signature is missing or malformed");
  const expected = Buffer.from(mac(secret, `${match[1]}.${hook.body}`), "hex");
  if (!timingSafeEqual(expected, Buffer.from(match[2], "hex"))) {
    throw new BadWebhookError("the signature does not match");
  }
  if (Math.abs(now - Number(match[1])) > MAX_AGE_MS) {
    throw new BadWebhookError("it is too old");
  }
}
