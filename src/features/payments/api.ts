"use client";

/** Browser calls to `/api/issues/:id/payments`. Amounts are whole cents. */
import type { ReviewRecord } from "@/features/agent/contracts";
import type { PaymentAction, PaymentsView } from "@/server/payments/view";
import { EscrowApiError } from "@/features/escrow/api";

export type { PaymentAction, PaymentsView };
export type Commitment = NonNullable<PaymentsView["commitment"]>;
export type Offer = NonNullable<PaymentsView["offer"]>;
export type CheckView = Commitment["checks"][number];
export type Transfer = NonNullable<Commitment["transfers"]>[number];

export type PaymentRequest =
  | { action: "commit"; offerHash: string; understood: true }
  | { action: "start"; understood: true }
  | { action: "end"; note: string }
  | { action: "ask" | "reject" | "object" | "cannot_pay"; index: 0 | 1; note: string }
  | { action: "sign"; index: 0 | 1; review: ReviewRecord; evidence: string[] }
  | { action: "decide"; index: 0 | 1; outcome: "recheck" | "not_owed"; note: string }
  | {
      action: "sent";
      index: 0 | 1;
      evidenceId: string;
      amountCents: number;
      reference: string;
      sentOn: string;
      accountConfirmed: true;
      amountDiffers: boolean;
    }
  | {
      action: "received";
      index: 0 | 1;
      transferId: string | null;
      receivedCents: number;
    }
  | { action: "not_received"; index: 0 | 1; transferId: string; note: string };

async function call(issueId: string, json?: unknown): Promise<PaymentsView> {
  let response: Response;
  try {
    response = await fetch(`/api/issues/${encodeURIComponent(issueId)}/payments`, {
      method: json === undefined ? "GET" : "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: json === undefined ? undefined : { "content-type": "application/json" },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
  } catch {
    throw new EscrowApiError(
      "Could not reach BonaWork. Check your connection and try again. Trying again is safe.",
      0,
    );
  }
  const body = (await response.json().catch(() => ({}))) as {
    data?: PaymentsView;
    error?: { message?: string };
  };
  if (!response.ok || !body.data) {
    throw new EscrowApiError(
      body.error?.message ?? "Something went wrong. Try again.",
      response.status,
    );
  }
  return body.data;
}

export const paymentsApi = {
  get: (issueId: string) => call(issueId),
  /** Send the same `requestId` again after a failure: it cannot act twice. */
  act: (issueId: string, requestId: string, request: PaymentRequest) =>
    call(issueId, { ...request, requestId }),
};
