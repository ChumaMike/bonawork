/** Browser calls for two-step login, the policies and data requests. */
import { apiErrorFrom } from "@/data/http-api";
import { ApiError } from "@/data/errors";
import type { Session } from "@/data/types";
import { POLICY_VERSION } from "./policy";

async function request<T>(path: string, method = "GET", json?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: json === undefined ? undefined : { "content-type": "application/json" },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  const body = (await response.json().catch(() => ({}))) as {
    data?: T;
    error?: { code: string; message: string };
  };
  if (!response.ok || body.error) {
    throw apiErrorFrom(
      body.error?.code,
      body.error?.message ?? `Request failed (${response.status}).`,
      response.status,
    );
  }
  return body.data as T;
}

export const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Try again.";

export type TwoStepState = {
  /** What is left before this operator is signed in. */
  need: null | "code" | "setup";
  on: boolean;
  operator: boolean;
};

export type DataRequestKind = "see" | "correct" | "delete";

export type DataRequest = {
  id: string;
  kind: DataRequestKind;
  status: "open" | "done" | "refused";
  account: { id: string; name: string; email: string } | null;
  contact: string | null;
  details: string;
  createdAt: string;
  closedAt: string | null;
  outcome: string | null;
};

const TWO_STEP = "/api/auth/two-step";
const REQUESTS = "/api/auth/data-requests";

export const privacyApi = {
  twoStep: () => request<TwoStepState>(TWO_STEP),
  startTwoStep: () =>
    request<{ secret: string; uri: string }>(TWO_STEP, "POST", { action: "start" }),
  checkTwoStep: (code: string) =>
    request<{ session: Session; recoveryCodes: string[] | null }>(TWO_STEP, "POST", {
      action: "check",
      code,
    }),
  resetTwoStep: (email: string) =>
    request<{ reset: boolean }>(`${TWO_STEP}/reset`, "POST", { email }),
  policies: () => request<{ accepted: boolean }>("/api/auth/policies"),
  acceptPolicies: () =>
    request<{ accepted: boolean }>("/api/auth/policies", "POST", {
      version: POLICY_VERSION,
    }),
  ask: (body: {
    kind: DataRequestKind;
    details: string;
    about?: { email?: string; contact?: string };
  }) => request<{ id: string }>(REQUESTS, "POST", body),
  requests: () => request<DataRequest[]>(REQUESTS),
  exportRequest: (id: string) =>
    request<Record<string, unknown>>(REQUESTS, "PATCH", { action: "export", id }),
  erase: (id: string) =>
    request<DataRequest[]>(REQUESTS, "PATCH", { action: "erase", id }),
  close: (id: string, status: "done" | "refused", outcome: string) =>
    request<DataRequest[]>(REQUESTS, "PATCH", { action: "close", id, status, outcome }),
};
