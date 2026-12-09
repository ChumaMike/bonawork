/** Browser calls for invites, resets and the operator page. */
import { workspaceFor } from "@/data/audience";
import { apiErrorFrom } from "@/data/http-api";
import type { Session, SessionRole } from "@/data/types";
import type { MyRepair } from "@/features/repairs/api";
import { BENCH } from "@/features/demo/cast";
import { personForRole } from "@/features/demo/steps";

async function request<T>(path: string, method = "GET", json?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: json === undefined ? undefined : { "content-type": "application/json" },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  let body: { data?: T; error?: { code: string; message: string } } = {};
  try {
    body = await response.json();
  } catch {
    // Not JSON: the status check below reports it.
  }
  if (!response.ok || body.error) {
    throw apiErrorFrom(
      body.error?.code,
      body.error?.message ?? `Request failed (${response.status}).`,
      response.status,
    );
  }
  return body.data as T;
}

export type LinkState = "open" | "used" | "expired" | "revoked";

export type PublicInvite = {
  state: LinkState;
  role: SessionRole;
  school: string | null;
  email: string | null;
  operator: boolean;
};

export type InviteSummary = {
  id: string;
  state: LinkState;
  role: SessionRole;
  school: string | null;
  email: string | null;
  note: string | null;
  operator: boolean;
  createdAt: string;
  expiresAt: string;
};

export type AccountSummary = {
  id: string;
  displayName: string;
  email: string;
  role: SessionRole;
  school: string | null;
  operator: boolean;
  suspended: boolean;
  /** Waiting for an operator's approval. */
  pending: boolean;
  organisation: string | null;
  orgAdmin: boolean;
  createdAt: string;
  /** An account that signed itself up: what it says it is. */
  request: {
    emis: string | null;
    schoolName: string | null;
    school: string | null;
    organisationName: string | null;
    note: string | null;
  } | null;
};

export type OrganisationKind = "funder" | "contractor" | "reviewer";

export const ORGANISATION_KIND_NAME: Record<OrganisationKind, string> = {
  funder: "Funder",
  contractor: "Contractor",
  reviewer: "Reviewer",
};

/** The account role each kind of organisation holds. */
export const ORGANISATION_ROLE: Record<OrganisationKind, SessionRole> = {
  funder: "buyer",
  contractor: "supplier",
  reviewer: "independent_reviewer",
};

export type OrganisationSummary = {
  id: string;
  kind: OrganisationKind;
  name: string;
  members: number;
  admins: number;
};

export type MyOrganisation = {
  id: string;
  kind: OrganisationKind;
  name: string;
  admin: boolean;
  members: {
    id: string;
    displayName: string;
    email: string | null;
    admin: boolean;
    pending: boolean;
    suspended: boolean;
    you: boolean;
  }[];
};

export type AuditEntry = {
  id: string;
  at: string;
  action: string;
  by: string;
  summary: string;
};

export type MadeLink = { url: string; expiresAt: string };

export type OperatorRepair = MyRepair & {
  reviewerId: string | null;
  needsReviewer: boolean;
};

export type OperatorBoard = {
  repairs: OperatorRepair[];
  reviewers: { id: string; displayName: string; email: string; school: string | null }[];
};

const token = (value: string) => encodeURIComponent(value);

/** What a person fills in to make their own account. */
export type SignUpForm = {
  kind: "school" | "funder" | "contractor" | "reviewer";
  displayName: string;
  email: string;
  password: string;
  emis?: string;
  schoolName?: string;
  organisationName?: string;
  note?: string;
  policyVersion: string;
  leave_empty?: string;
};

export const accountsApi = {
  providers: () => request<{ google: boolean }>("/api/auth/providers"),
  invite: (t: string) => request<PublicInvite>(`/api/invites/${token(t)}`),
  acceptInvite: (
    t: string,
    body: { displayName: string; email: string; password: string },
  ) => request<Session>(`/api/invites/${token(t)}`, "POST", body),
  signUp: (body: SignUpForm) =>
    request<Session>("/api/auth/sign-up", "POST", { ...body, adult: true }),
  resetState: (t: string) => request<{ state: LinkState }>(`/api/auth/reset/${token(t)}`),
  resetPassword: (t: string, password: string) =>
    request<Session>(`/api/auth/reset/${token(t)}`, "POST", { password }),
  invites: () => request<InviteSummary[]>("/api/invites"),
  createInvite: (body: {
    role: SessionRole;
    institutionId: string | null;
    email: string;
    note: string;
    operator: boolean;
    organisationId?: string | null;
    orgAdmin?: boolean;
  }) => request<MadeLink & { id: string }>("/api/invites", "POST", body),
  cancelInvite: (id: string) =>
    request<InviteSummary[]>("/api/invites", "DELETE", { id }),
  accounts: () => request<AccountSummary[]>("/api/operator/accounts"),
  setSuspended: (userId: string, suspended: boolean) =>
    request<AccountSummary[]>("/api/operator/accounts", "POST", {
      action: suspended ? "suspend" : "restore",
      userId,
    }),
  approve: (userId: string) =>
    request<AccountSummary[]>("/api/operator/accounts", "POST", {
      action: "approve",
      userId,
    }),
  signOut: (userId: string) =>
    request<AccountSummary[]>("/api/operator/accounts", "POST", {
      action: "sign_out",
      userId,
    }),
  signOutEverywhere: () =>
    request<{ signedOut: boolean }>("/api/auth/session/revoke", "POST", {}),
  organisations: () => request<OrganisationSummary[]>("/api/operator/organisations"),
  addOrganisation: (body: { kind: OrganisationKind; name: string }) =>
    request<OrganisationSummary[]>("/api/operator/organisations", "POST", body),
  myOrganisation: () => request<MyOrganisation | null>("/api/organisation"),
  audit: () => request<AuditEntry[]>("/api/operator/audit"),
  resetLink: (userId: string) =>
    request<MadeLink>("/api/operator/accounts", "POST", { action: "reset_link", userId }),
  repairs: () => request<OperatorBoard>("/api/operator/repairs"),
  assignReviewer: (repairId: string, reviewerId: string) =>
    request<OperatorBoard>("/api/operator/repairs", "POST", { repairId, reviewerId }),
  schools: () =>
    request<{ id: string; name: string; town: string }[]>("/api/operator/schools"),
  addSchool: (body: {
    name: string;
    town: string;
    district: string;
    province: string;
    phase: string;
    externalRef: string | null;
  }) => request<{ id: string; name: string }>("/api/operator/schools", "POST", body),
};

/** What people call each account role. */
export const ROLE_NAME: Record<SessionRole, string> = {
  reporter: "Community reporter",
  school_admin: "School admin",
  district_official: "District official",
  independent_reviewer: "Reviewer",
  buyer: "Funder",
  supplier: "Contractor",
  receiving_officer: "Receiving officer",
  payment_approver: "Payment approver",
};

/** The role inside a sentence: "You were invited as a contractor." */
export const ROLE_AS: Record<SessionRole, string> = {
  reporter: "a community reporter",
  school_admin: "a school admin",
  district_official: "a district official",
  independent_reviewer: "a reviewer",
  buyer: "a funder",
  supplier: "a contractor",
  receiving_officer: "a receiving officer",
  payment_approver: "a payment approver",
};

/** What each role does on a repair, in one line. */
export const ROLE_DOES: Record<SessionRole, string> = {
  reporter: "Reports problems at a school and follows what happens to them.",
  school_admin: "Confirms the job, names the contractor and can object to a check.",
  district_official: "Reads every repair and its record. Cannot move money.",
  independent_reviewer:
    "Visits the site and signs each check. Works for none of the others.",
  buyer: "Commits to pay for a repair, and pays the contractor as each check is passed.",
  supplier: "Does the work and asks for each check.",
  receiving_officer: "Records what was delivered to the school.",
  payment_approver: "Authorises a release instruction.",
};

/** Where an account lands after signing in. */
export function homeFor(user: Session["user"]): string {
  if (user.operator) return "/operator";
  const person = personForRole(user.role);
  if (person && person !== "public") return BENCH[person];
  return workspaceFor(user.role)?.href ?? "/";
}

export const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
