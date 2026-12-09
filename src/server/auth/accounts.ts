/**
 * Real accounts: invites, password resets, suspension and the sign-in lock.
 *
 * Two ways in. An operator (or a school, for its own contractors) makes a
 * one-time invite link; the person opens it, picks a password and has an
 * account with the role the invite names. Or a person signs themselves up
 * (`signUp`): the account waits, attached to no school or organisation, until
 * an operator has checked who they are and approves it. A reset works like an
 * invite. Only the hash of a link's token is stored.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import type { UserRole } from "@/shared";

import type { AccountLinkRow, OrganisationRow, UserRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import type { Actor } from "../reports/common";
import { emailLink } from "../notifications/email";
import { recordAdmin } from "./audit";
import { ORGANISATION_ROLE, findOrganisation } from "./organisations";
import { hashPassword } from "./password";

export const MIN_PASSWORD_LENGTH = 10;
const INVITE_DAYS = 7;
const RESET_HOURS = 24;
export const MAX_FAILED_SIGN_INS = 5;
export const LOCK_MINUTES = 15;

/** What an operator's flag adds to an actor. */
export type AccountActor = Actor & { operator: boolean };

/** Roles a school may invite on its own: the contractors it works with. */
const SCHOOL_MAY_INVITE: readonly UserRole[] = ["supplier"];
/** Roles that belong to one school. */
const NEEDS_SCHOOL: readonly UserRole[] = ["school_admin", "receiving_officer"];

const PUBLIC_LABEL: Record<UserRole, (code: string) => string> = {
  reporter: (code) => `Reporter R-${code}`,
  school_admin: () => "School admin",
  district_official: () => "District official",
  independent_reviewer: (code) => `Reviewer R-${code}`,
  buyer: (code) => `Funder F-${code}`,
  supplier: (code) => `Contractor C-${code}`,
  receiving_officer: () => "Receiving officer",
  payment_approver: () => "Payment approver",
};

/** Each role in plain words, with its article, for the activity record. */
const ROLE_WORDS: Record<UserRole, string> = {
  reporter: "a community reporter",
  school_admin: "a school admin",
  district_official: "a district official",
  independent_reviewer: "a reviewer",
  buyer: "a funder",
  supplier: "a contractor",
  receiving_officer: "a receiving officer",
  payment_approver: "a payment approver",
};

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
const isoIn = (ms: number, now: number) => new Date(now + ms).toISOString();

export function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(
      "invalid_input",
      `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`,
    );
  }
  if (password.length > 200) {
    throw new HttpError("invalid_input", "That password is too long.");
  }
}

// ------------------------------------------------------------------ invites

export type NewInvite = {
  role: UserRole;
  institutionId?: string | null;
  /** When set, only this address can accept. */
  email?: string | null;
  note?: string | null;
  operator?: boolean;
  /** The organisation the new account joins, and whether as its administrator. */
  organisationId?: string | null;
  orgAdmin?: boolean;
};

/** What the inviter's own account adds to the question of whether they may invite. */
type Inviter = { approved: boolean; organisationId: string | null; orgAdmin: boolean };

function requireMayInvite(
  actor: AccountActor | null,
  invite: NewInvite,
  inviter: Inviter | null,
): void {
  // `null` is the command line making the first operator's invite.
  if (actor === null) return;
  // The walk-through's accounts are open to anyone, so they invite nobody.
  if (actor.test) {
    throw new HttpError("forbidden", "Test accounts cannot invite people.");
  }
  if (actor.operator) return;
  if (!inviter?.approved) {
    throw new HttpError(
      "forbidden",
      "BonaWork has not approved your account yet, so you cannot invite people.",
    );
  }
  if (invite.operator)
    throw new HttpError("forbidden", "Only an operator can invite an operator.");
  if (invite.orgAdmin) {
    throw new HttpError(
      "forbidden",
      "Only an operator can make someone an organisation's administrator.",
    );
  }
  // A school invites colleagues to its own office. They wait for approval too.
  if (actor.role === "school_admin" && invite.role === "school_admin") {
    if (!actor.institutionId || invite.institutionId !== actor.institutionId) {
      throw new HttpError(
        "forbidden",
        "You can invite colleagues to your own school only.",
      );
    }
    if (invite.organisationId) {
      throw new HttpError("forbidden", "A school cannot add people to an organisation.");
    }
    return;
  }
  // A school invites the contractors it works with.
  if (actor.role === "school_admin" && SCHOOL_MAY_INVITE.includes(invite.role)) {
    if (invite.organisationId) {
      throw new HttpError("forbidden", "A school cannot add people to an organisation.");
    }
    return;
  }
  // An organisation's administrator invites colleagues into their own
  // organisation, with the role that organisation holds.
  if (
    inviter.orgAdmin &&
    inviter.organisationId &&
    invite.organisationId === inviter.organisationId &&
    invite.role === actor.role
  ) {
    return;
  }
  throw new HttpError("forbidden", "You cannot invite people with that role.");
}

/** Makes an invite and returns its token, which is shown once and never stored. */
export async function createInvite(
  db: Db,
  input: {
    actor: AccountActor | null;
    invite: NewInvite;
    now?: number;
    /** How long the link works. Default: seven days. */
    expiresInMs?: number;
  },
): Promise<{ link: AccountLinkRow; token: string }> {
  const { actor, invite } = input;
  let inviter: Inviter | null = null;
  if (actor) {
    const [row] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, actor.id))
      .limit(1);
    inviter = row
      ? {
          approved: row.approvedAt !== null || Boolean(actor.test),
          organisationId: row.organisationId,
          orgAdmin: row.orgAdmin,
        }
      : null;
  }
  requireMayInvite(actor, invite, inviter);
  const now = input.now ?? Date.now();

  const organisationId = invite.organisationId ?? null;
  if (organisationId) {
    const organisation = await findOrganisation(db, organisationId);
    if (!organisation) {
      throw new HttpError("not_found", "That organisation is not on BonaWork.");
    }
    if (ORGANISATION_ROLE[organisation.kind] !== invite.role) {
      throw new HttpError(
        "invalid_input",
        `A ${organisation.kind} organisation takes ${organisation.kind}s only.`,
      );
    }
  } else if (invite.orgAdmin) {
    throw new HttpError("invalid_input", "Choose the organisation they will administer.");
  }

  let institutionId = invite.institutionId ?? null;
  if (NEEDS_SCHOOL.includes(invite.role)) {
    if (!institutionId)
      throw new HttpError("invalid_input", "Choose the school this person works at.");
  } else if (invite.role !== "independent_reviewer" || (actor && !actor.operator)) {
    // Funders, contractors, reporters and district officials belong to no school,
    // and only an operator can attach a reviewer to one.
    institutionId = null;
  }
  if (institutionId) {
    const [school] = await db
      .select({ id: schema.institutions.id, sample: schema.institutions.sample })
      .from(schema.institutions)
      .where(eq(schema.institutions.id, institutionId))
      .limit(1);
    if (!school) throw new HttpError("not_found", "That school is not on BonaWork.");
    if (school.sample) {
      throw new HttpError(
        "invalid_input",
        "That is a sample school used by the walk-through. Add the real school first.",
      );
    }
  }

  const email = invite.email?.trim().toLowerCase() || null;
  if (email) {
    const [taken] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);
    if (taken)
      throw new HttpError("conflict", "An account already uses that email address.");
  }

  const token = newToken();
  const link: AccountLinkRow = {
    id: randomUUID(),
    kind: "invite",
    tokenHash: hashToken(token),
    role: invite.role,
    institutionId,
    email,
    operator: invite.operator ?? false,
    organisationId,
    orgAdmin: invite.orgAdmin ?? false,
    userId: null,
    note: invite.note?.trim() || null,
    createdBy: actor?.id ?? null,
    createdAt: new Date(now).toISOString(),
    expiresAt: isoIn(input.expiresInMs ?? INVITE_DAYS * 86_400_000, now),
    usedAt: null,
    usedBy: null,
    revokedAt: null,
  };
  await db.insert(schema.accountLinks).values(link);
  await recordAdmin(db, {
    actorId: actor?.id ?? null,
    action: "invite_made",
    subjectType: "invite",
    subjectId: link.id,
    summary: `Made an invite for ${ROLE_WORDS[invite.role]}${
      invite.operator ? " who is also an operator" : ""
    }${organisationId ? (invite.orgAdmin ? ", as an organisation's administrator" : ", into an organisation") : ""}.`,
    now,
  });
  await emailLink(db, { link, token, byOperator: actor?.operator ?? false, now });
  return { link, token };
}

export type LinkState = "open" | "used" | "expired" | "revoked";

export function linkState(link: AccountLinkRow, now = Date.now()): LinkState {
  if (link.usedAt) return "used";
  if (link.revokedAt) return "revoked";
  if (Date.parse(link.expiresAt) < now) return "expired";
  return "open";
}

async function findLink(
  db: Db,
  kind: AccountLinkRow["kind"],
  token: string,
): Promise<AccountLinkRow | null> {
  const [row] = await db
    .select()
    .from(schema.accountLinks)
    .where(
      and(
        eq(schema.accountLinks.tokenHash, hashToken(token)),
        eq(schema.accountLinks.kind, kind),
      ),
    )
    .limit(1);
  return row ?? null;
}

const CLOSED: Record<Exclude<LinkState, "open">, string> = {
  used: "This link has already been used.",
  expired: "This link has expired. Ask for a new one.",
  revoked: "This link was cancelled. Ask for a new one.",
};

async function requireOpenLink(
  db: Db,
  kind: AccountLinkRow["kind"],
  token: string,
  now: number,
): Promise<AccountLinkRow> {
  const link = await findLink(db, kind, token);
  if (!link) throw new HttpError("not_found", "This link is not valid.");
  const state = linkState(link, now);
  if (state !== "open") throw new HttpError("conflict", CLOSED[state]);
  return link;
}

/** Marks a link used. False when someone else used it first. */
async function useLink(db: Db, link: AccountLinkRow, userId: string, now: number) {
  const done = await db
    .update(schema.accountLinks)
    .set({ usedAt: new Date(now).toISOString(), usedBy: userId })
    .where(
      and(
        eq(schema.accountLinks.id, link.id),
        isNull(schema.accountLinks.usedAt),
        isNull(schema.accountLinks.revokedAt),
      ),
    )
    .returning({ id: schema.accountLinks.id });
  return done.length === 1;
}

export type PublicInvite = {
  state: LinkState;
  role: UserRole;
  /** The school the account will belong to, when it has one. */
  school: string | null;
  /** The only address that can accept, when the invite names one. */
  email: string | null;
  operator: boolean;
};

/** What the invite page shows. Null when the token matches nothing. */
export async function describeInvite(
  db: Db,
  token: string,
  now = Date.now(),
): Promise<PublicInvite | null> {
  const link = await findLink(db, "invite", token);
  if (!link || !link.role) return null;
  let school: string | null = null;
  if (link.institutionId) {
    const [row] = await db
      .select({ name: schema.institutions.name })
      .from(schema.institutions)
      .where(eq(schema.institutions.id, link.institutionId))
      .limit(1);
    school = row?.name ?? null;
  }
  return {
    state: linkState(link, now),
    role: link.role,
    school,
    email: link.email,
    operator: link.operator,
  };
}

/**
 * Makes the account an invite names. `passwordHash` is null for an account
 * that signs in with Google only: it gets a hash no password can match.
 */
export async function acceptInvite(
  db: Db,
  input: {
    token: string;
    displayName: string;
    email: string;
    password: string | null;
    now?: number;
  },
): Promise<UserRow> {
  const now = input.now ?? Date.now();
  const email = input.email.trim().toLowerCase();
  const displayName = input.displayName.trim();
  if (displayName.length < 2 || displayName.length > 120) {
    throw new HttpError("invalid_input", "Type your full name.");
  }
  if (input.password !== null) checkPassword(input.password);
  const passwordHash =
    input.password === null ? "none$google" : await hashPassword(input.password);

  return db.transaction(async (tx) => {
    const link = await requireOpenLink(tx, "invite", input.token, now);
    if (!link.role) throw new HttpError("not_found", "This link is not valid.");
    if (link.email && link.email !== email) {
      throw new HttpError(
        "forbidden",
        "This invite was made for a different email address.",
      );
    }
    const [taken] = await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);
    if (taken) {
      throw new HttpError(
        "conflict",
        "An account already uses that email address. Sign in instead.",
      );
    }
    // An operator's invite is the approval. Anyone else's invite makes an
    // account that waits for an operator.
    let approved = link.createdBy === null;
    if (link.createdBy) {
      const [creator] = await tx
        .select({ operator: schema.users.operator })
        .from(schema.users)
        .where(eq(schema.users.id, link.createdBy))
        .limit(1);
      approved = creator?.operator ?? false;
    }
    const id = randomUUID();
    const code = id.replace(/-/g, "").slice(0, 4).toUpperCase();
    await tx.insert(schema.users).values({
      id,
      email,
      passwordHash,
      role: link.role,
      institutionId: link.institutionId,
      displayName,
      publicLabel: PUBLIC_LABEL[link.role](code),
      operator: link.operator,
      organisationId: link.organisationId,
      orgAdmin: link.orgAdmin,
      approvedAt: approved ? new Date(now).toISOString() : null,
      createdAt: new Date(now).toISOString(),
    });
    if (!(await useLink(tx, link, id, now))) {
      throw new HttpError("conflict", CLOSED.used);
    }
    const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, id));
    return user;
  });
}

// ------------------------------------------------------------------- resets

function requireOperator(actor: AccountActor): void {
  if (!actor.operator) throw new HttpError("forbidden", "Only an operator can do this.");
}

/** An operator makes a reset link for someone and sends it to them. */
export async function createResetLink(
  db: Db,
  input: { actor: AccountActor; userId: string; now?: number },
): Promise<{ link: AccountLinkRow; token: string }> {
  requireOperator(input.actor);
  const now = input.now ?? Date.now();
  const [user] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.id, input.userId))
    .limit(1);
  if (!user) throw new HttpError("not_found", "That account does not exist.");
  const token = newToken();
  const link: AccountLinkRow = {
    id: randomUUID(),
    kind: "reset",
    tokenHash: hashToken(token),
    role: null,
    institutionId: null,
    email: null,
    operator: false,
    organisationId: null,
    orgAdmin: false,
    userId: user.id,
    note: null,
    createdBy: input.actor.id,
    createdAt: new Date(now).toISOString(),
    expiresAt: isoIn(RESET_HOURS * 3_600_000, now),
    usedAt: null,
    usedBy: null,
    revokedAt: null,
  };
  await db.insert(schema.accountLinks).values(link);
  await recordAdmin(db, {
    actorId: input.actor.id,
    action: "reset_link_made",
    subjectType: "account",
    subjectId: input.userId,
    summary: "Made a password reset link for an account.",
    now,
  });
  await emailLink(db, { link, token, byOperator: true, now });
  return { link, token };
}

/** Whether a reset link can still be used, for the reset page. */
export async function describeReset(
  db: Db,
  token: string,
  now = Date.now(),
): Promise<{ state: LinkState } | null> {
  const link = await findLink(db, "reset", token);
  return link ? { state: linkState(link, now) } : null;
}

export async function resetPassword(
  db: Db,
  input: { token: string; password: string; now?: number },
): Promise<UserRow> {
  const now = input.now ?? Date.now();
  checkPassword(input.password);
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const link = await requireOpenLink(tx, "reset", input.token, now);
    if (!link.userId) throw new HttpError("not_found", "This link is not valid.");
    if (!(await useLink(tx, link, link.userId, now))) {
      throw new HttpError("conflict", CLOSED.used);
    }
    await tx
      .update(schema.users)
      .set({
        passwordHash,
        failedSignIns: 0,
        lockedUntil: null,
        // Whoever held an old session, with the old password or without, is out.
        sessionVersion: sql`${schema.users.sessionVersion} + 1`,
      })
      .where(eq(schema.users.id, link.userId));
    const [user] = await tx
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, link.userId));
    return user;
  });
}

// ------------------------------------------------------------ operator lists

export type InviteSummary = {
  id: string;
  state: LinkState;
  role: UserRole;
  school: string | null;
  email: string | null;
  note: string | null;
  operator: boolean;
  createdAt: string;
  expiresAt: string;
};

/** Invites the actor may see: all of them for an operator, their own otherwise. */
export async function listInvites(
  db: Db,
  actor: AccountActor,
  now = Date.now(),
): Promise<InviteSummary[]> {
  const mine = eq(schema.accountLinks.createdBy, actor.id);
  const rows = await db
    .select({ link: schema.accountLinks, school: schema.institutions.name })
    .from(schema.accountLinks)
    .leftJoin(
      schema.institutions,
      eq(schema.institutions.id, schema.accountLinks.institutionId),
    )
    .where(
      actor.operator
        ? eq(schema.accountLinks.kind, "invite")
        : and(eq(schema.accountLinks.kind, "invite"), mine),
    )
    .orderBy(desc(schema.accountLinks.createdAt))
    .limit(200);
  return rows.flatMap(({ link, school }) =>
    link.role
      ? [
          {
            id: link.id,
            state: linkState(link, now),
            role: link.role,
            school,
            email: link.email,
            note: link.note,
            operator: link.operator,
            createdAt: link.createdAt,
            expiresAt: link.expiresAt,
          },
        ]
      : [],
  );
}

/** Cancels an open invite. An operator can cancel any; others only their own. */
export async function revokeInvite(
  db: Db,
  input: { actor: AccountActor; id: string; now?: number },
): Promise<void> {
  const [link] = await db
    .select()
    .from(schema.accountLinks)
    .where(
      and(eq(schema.accountLinks.id, input.id), eq(schema.accountLinks.kind, "invite")),
    )
    .limit(1);
  if (!link) throw new HttpError("not_found", "That invite does not exist.");
  if (!input.actor.operator && link.createdBy !== input.actor.id) {
    throw new HttpError("forbidden", "You can only cancel invites you made.");
  }
  if (linkState(link, input.now) !== "open") return;
  await db
    .update(schema.accountLinks)
    .set({ revokedAt: new Date(input.now ?? Date.now()).toISOString() })
    .where(eq(schema.accountLinks.id, link.id));
  await recordAdmin(db, {
    actorId: input.actor.id,
    action: "invite_cancelled",
    subjectType: "invite",
    subjectId: link.id,
    summary: "Cancelled an invite that had not been used.",
    now: input.now,
  });
}

export type AccountSummary = {
  id: string;
  displayName: string;
  email: string;
  role: UserRole;
  school: string | null;
  operator: boolean;
  suspended: boolean;
  /** Waiting for an operator's approval. */
  pending: boolean;
  organisation: string | null;
  orgAdmin: boolean;
  createdAt: string;
  /** For an account that signed itself up and waits: what it says it is. */
  request: {
    emis: string | null;
    schoolName: string | null;
    /** The school on BonaWork with that EMIS number, if there is one. */
    school: string | null;
    organisationName: string | null;
    note: string | null;
  } | null;
};

/** Every account, newest first. Operators only. Test accounts are marked by their address. */
export async function listAccounts(
  db: Db,
  actor: AccountActor,
): Promise<AccountSummary[]> {
  requireOperator(actor);
  const rows = await db
    .select({
      user: schema.users,
      school: schema.institutions.name,
      organisation: schema.organisations.name,
    })
    .from(schema.users)
    .leftJoin(schema.institutions, eq(schema.institutions.id, schema.users.institutionId))
    .leftJoin(
      schema.organisations,
      eq(schema.organisations.id, schema.users.organisationId),
    )
    .orderBy(desc(schema.users.createdAt))
    .limit(500);
  const requests = new Map(
    (
      await db
        .select()
        .from(schema.signUpRequests)
        .where(isNull(schema.signUpRequests.decidedAt))
    ).map((r) => [r.userId, r]),
  );
  const out: AccountSummary[] = [];
  for (const { user, school, organisation } of rows) {
    const request = user.approvedAt === null ? requests.get(user.id) : undefined;
    out.push({
      id: user.id,
      displayName: user.displayName,
      email: user.email,
      role: user.role,
      school,
      operator: user.operator,
      suspended: user.suspendedAt !== null,
      pending: user.approvedAt === null && !user.email.endsWith(".demo"),
      organisation,
      orgAdmin: user.orgAdmin,
      createdAt: user.createdAt,
      request: request
        ? {
            emis: request.emis,
            schoolName: request.schoolName,
            school: (await schoolByEmis(db, request.emis))?.name ?? null,
            organisationName: request.organisationName,
            note: request.note,
          }
        : null,
    });
  }
  return out;
}

/** Suspends or restores an account. An operator cannot suspend themselves. */
export async function setSuspended(
  db: Db,
  input: { actor: AccountActor; userId: string; suspended: boolean; now?: number },
): Promise<void> {
  requireOperator(input.actor);
  if (input.userId === input.actor.id) {
    throw new HttpError("conflict", "You cannot suspend your own account.");
  }
  const done = await db
    .update(schema.users)
    .set({
      suspendedAt: input.suspended
        ? new Date(input.now ?? Date.now()).toISOString()
        : null,
      // A suspension also ends every session; a restored account signs in again.
      ...(input.suspended
        ? { sessionVersion: sql`${schema.users.sessionVersion} + 1` }
        : {}),
    })
    .where(eq(schema.users.id, input.userId))
    .returning({ id: schema.users.id, label: schema.users.publicLabel });
  if (done.length === 0) throw new HttpError("not_found", "That account does not exist.");
  await recordAdmin(db, {
    actorId: input.actor.id,
    action: input.suspended ? "account_suspended" : "account_restored",
    subjectType: "account",
    subjectId: input.userId,
    summary: `${input.suspended ? "Suspended" : "Restored"} the account of ${done[0].label}.`,
    now: input.now,
  });
}

// ------------------------------------------------------------------ sign up

/** What a person can sign up as, and the role each gives. */
export const SIGN_UP_ROLE = {
  school: "school_admin",
  funder: "buyer",
  contractor: "supplier",
  reviewer: "independent_reviewer",
} as const satisfies Record<string, UserRole>;
export type SignUpKind = keyof typeof SIGN_UP_ROLE;

const ORGANISATION_OF: Partial<Record<SignUpKind, OrganisationRow["kind"]>> = {
  funder: "funder",
  contractor: "contractor",
  reviewer: "reviewer",
};

const tidyText = (value: string | null | undefined, max: number) =>
  value?.trim().replace(/\s+/g, " ").slice(0, max) || null;
const digitsOnly = (value: string | null | undefined) =>
  value?.replace(/\D/g, "").replace(/^0+/, "") || null;

/** The real school with this EMIS number, ignoring zeros at the front. */
async function schoolByEmis(db: Db, emis: string | null) {
  if (!emis) return null;
  const [row] = await db
    .select({ id: schema.institutions.id, name: schema.institutions.name })
    .from(schema.institutions)
    .where(
      and(
        eq(schema.institutions.sample, false),
        sql`ltrim(${schema.institutions.externalRef}, '0') = ${emis}`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * A person makes their own account. It waits for an operator, holds no school
 * or organisation, and its request says which one it claims.
 */
export async function signUp(
  db: Db,
  input: {
    kind: SignUpKind;
    displayName: string;
    email: string;
    password: string;
    emis?: string | null;
    schoolName?: string | null;
    organisationName?: string | null;
    note?: string | null;
    now?: number;
  },
): Promise<UserRow> {
  const now = input.now ?? Date.now();
  const email = input.email.trim().toLowerCase();
  const displayName = input.displayName.trim();
  if (displayName.length < 2 || displayName.length > 120) {
    throw new HttpError("invalid_input", "Type your full name.");
  }
  if (email.endsWith(".demo")) {
    throw new HttpError("invalid_input", "Use your own email address.");
  }
  checkPassword(input.password);
  const emis = digitsOnly(input.emis);
  const schoolName = tidyText(input.schoolName, 160);
  if (input.kind === "school" && !emis) {
    throw new HttpError("invalid_input", "Give the school's EMIS number.");
  }
  const role = SIGN_UP_ROLE[input.kind];
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const [taken] = await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);
    if (taken) {
      throw new HttpError(
        "conflict",
        "An account already uses that email address. Sign in instead.",
      );
    }
    const id = randomUUID();
    const code = id.replace(/-/g, "").slice(0, 4).toUpperCase();
    const at = new Date(now).toISOString();
    await tx.insert(schema.users).values({
      id,
      email,
      passwordHash,
      role,
      institutionId: null,
      displayName,
      publicLabel: PUBLIC_LABEL[role](code),
      approvedAt: null,
      createdAt: at,
    });
    await tx.insert(schema.signUpRequests).values({
      userId: id,
      emis,
      schoolName,
      organisationName: ORGANISATION_OF[input.kind]
        ? tidyText(input.organisationName, 120)
        : null,
      note: tidyText(input.note, 500),
      createdAt: at,
    });
    await recordAdmin(tx, {
      actorId: id,
      action: "account_signed_up",
      subjectType: "account",
      subjectId: id,
      summary: `Signed up as ${ROLE_WORDS[role]}.`,
      now,
    });
    const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, id));
    return user;
  });
}

/** What a waiting account said about itself, for the operator who checks it. */
export async function signUpRequestOf(db: Db, userId: string) {
  const [row] = await db
    .select()
    .from(schema.signUpRequests)
    .where(eq(schema.signUpRequests.userId, userId))
    .limit(1);
  if (!row) return null;
  const school = await schoolByEmis(db, row.emis);
  return { ...row, school };
}

/**
 * Puts a signed-up account in the school or organisation it asked for. Runs
 * inside the approval. A school must already be on BonaWork.
 */
async function applySignUp(tx: Db, user: UserRow, now: number): Promise<string> {
  const request = await signUpRequestOf(tx, user.id);
  if (!request || request.decidedAt) return "";
  const kind = (Object.keys(SIGN_UP_ROLE) as SignUpKind[]).find(
    (k) => SIGN_UP_ROLE[k] === user.role,
  );
  const change: Partial<typeof schema.users.$inferInsert> = {};
  let said = "";
  if (kind === "school") {
    if (!request.school) {
      throw new HttpError(
        "conflict",
        `Add the school with EMIS number ${request.emis} first, then approve this account.`,
      );
    }
    change.institutionId = request.school.id;
    said = ` for ${request.school.name}`;
  } else if (kind && request.organisationName) {
    const orgKind = ORGANISATION_OF[kind]!;
    const [existing] = await tx
      .select()
      .from(schema.organisations)
      .where(
        and(
          eq(schema.organisations.kind, orgKind),
          sql`lower(${schema.organisations.name}) = lower(${request.organisationName})`,
        ),
      )
      .limit(1);
    let organisationId = existing?.id;
    if (!organisationId) {
      organisationId = randomUUID();
      await tx.insert(schema.organisations).values({
        id: organisationId,
        kind: orgKind,
        name: request.organisationName,
        createdBy: user.id,
        createdAt: new Date(now).toISOString(),
      });
      // Whoever brought the organisation in runs its team.
      change.orgAdmin = true;
    }
    change.organisationId = organisationId;
    said = existing
      ? `, who joins ${existing.name}`
      : `, who runs the new organisation ${request.organisationName}`;
  }
  if (Object.keys(change).length > 0) {
    await tx.update(schema.users).set(change).where(eq(schema.users.id, user.id));
  }
  await tx
    .update(schema.signUpRequests)
    .set({ decidedAt: new Date(now).toISOString() })
    .where(eq(schema.signUpRequests.userId, user.id));
  return said;
}

/**
 * An operator approves an account that someone else invited, or that signed
 * itself up, so it can work on repairs. A signed-up account then joins the
 * school or organisation it asked for. Approving twice changes nothing.
 */
export async function approveAccount(
  db: Db,
  input: { actor: AccountActor; userId: string; now?: number },
): Promise<void> {
  requireOperator(input.actor);
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, input.userId))
    .limit(1);
  if (!user) throw new HttpError("not_found", "That account does not exist.");
  if (user.approvedAt) return;
  const now = input.now ?? Date.now();
  await db.transaction(async (tx) => {
    const said = await applySignUp(tx, user, now);
    await tx
      .update(schema.users)
      .set({ approvedAt: new Date(now).toISOString() })
      .where(eq(schema.users.id, user.id));
    await recordAdmin(tx, {
      actorId: input.actor.id,
      action: "account_approved",
      subjectType: "account",
      subjectId: user.id,
      summary: `Approved the account of ${user.publicLabel}${said}.`,
      now,
    });
  });
}

/**
 * Signs an account out everywhere. A person does it for themselves; an
 * operator does it for anyone, for example after a lost phone.
 */
export async function revokeSessions(
  db: Db,
  input: { actor: AccountActor; userId: string; now?: number },
): Promise<number> {
  const self = input.actor.id === input.userId;
  if (!self) requireOperator(input.actor);
  const done = await db
    .update(schema.users)
    .set({ sessionVersion: sql`${schema.users.sessionVersion} + 1` })
    .where(eq(schema.users.id, input.userId))
    .returning({ version: schema.users.sessionVersion, label: schema.users.publicLabel });
  if (done.length === 0) throw new HttpError("not_found", "That account does not exist.");
  await recordAdmin(db, {
    actorId: input.actor.id,
    action: "sessions_revoked",
    subjectType: "account",
    subjectId: input.userId,
    summary: self
      ? "Signed themselves out everywhere."
      : `Signed ${done[0].label} out everywhere.`,
    now: input.now,
  });
  return done[0].version;
}

/** Whether this account may work on repairs: approved, or one of the walk-through's. */
export async function requireApproved(db: Db, userId: string): Promise<void> {
  const [user] = await db
    .select({ approvedAt: schema.users.approvedAt, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!user) throw new HttpError("forbidden", "That account does not exist.");
  if (user.approvedAt === null && !user.email.endsWith(".demo")) {
    throw new HttpError(
      "forbidden",
      "BonaWork has not approved this account yet. It can work on a repair once it is approved.",
    );
  }
}

// ------------------------------------------------------------- sign-in lock

/** Minutes left on a lock, or 0 when the account is not locked. */
export function lockMinutesLeft(user: UserRow, now = Date.now()): number {
  if (!user.lockedUntil) return 0;
  const left = Date.parse(user.lockedUntil) - now;
  return left > 0 ? Math.ceil(left / 60_000) : 0;
}

/** Counts a wrong password; the fifth in a row locks the account for a while. */
export async function recordFailedSignIn(
  db: Db,
  user: UserRow,
  now = Date.now(),
): Promise<void> {
  const failed = user.failedSignIns + 1;
  const lock = failed >= MAX_FAILED_SIGN_INS;
  await db
    .update(schema.users)
    .set({
      failedSignIns: lock ? 0 : sql`${schema.users.failedSignIns} + 1`,
      lockedUntil: lock ? isoIn(LOCK_MINUTES * 60_000, now) : user.lockedUntil,
    })
    .where(eq(schema.users.id, user.id));
}

export async function recordSignIn(db: Db, user: UserRow): Promise<void> {
  if (user.failedSignIns === 0 && !user.lockedUntil) return;
  await db
    .update(schema.users)
    .set({ failedSignIns: 0, lockedUntil: null })
    .where(eq(schema.users.id, user.id));
}
