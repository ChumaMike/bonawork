/**
 * Real accounts: invites, password resets, suspension and the sign-in lock.
 *
 * Nobody signs themselves up. An operator (or a school, for its own
 * contractors) makes a one-time invite link and sends it; the person opens it,
 * picks a password and has an account with the role the invite names. A reset
 * works the same way. Only the hash of a link's token is stored.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import type { UserRole } from "@/shared";

import type { AccountLinkRow, UserRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import type { Actor } from "../reports/common";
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
};

function requireMayInvite(actor: AccountActor | null, invite: NewInvite): void {
  // `null` is the command line making the first operator's invite.
  if (actor === null) return;
  // The walk-through's accounts are open to anyone, so they invite nobody.
  if (actor.test) {
    throw new HttpError("forbidden", "Test accounts cannot invite people.");
  }
  if (actor.operator) return;
  if (actor.role === "school_admin" && SCHOOL_MAY_INVITE.includes(invite.role)) {
    if (invite.operator)
      throw new HttpError("forbidden", "Only an operator can invite an operator.");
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
  requireMayInvite(actor, invite);
  const now = input.now ?? Date.now();

  let institutionId = invite.institutionId ?? null;
  if (NEEDS_SCHOOL.includes(invite.role)) {
    if (!institutionId)
      throw new HttpError("invalid_input", "Choose the school this person works at.");
  } else if (invite.role !== "independent_reviewer") {
    // Funders, contractors, reporters and district officials belong to no school.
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
      .set({ passwordHash, failedSignIns: 0, lockedUntil: null })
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
}

export type AccountSummary = {
  id: string;
  displayName: string;
  email: string;
  role: UserRole;
  school: string | null;
  operator: boolean;
  suspended: boolean;
  createdAt: string;
};

/** Every account, newest first. Operators only. Test accounts are marked by their address. */
export async function listAccounts(
  db: Db,
  actor: AccountActor,
): Promise<AccountSummary[]> {
  requireOperator(actor);
  const rows = await db
    .select({ user: schema.users, school: schema.institutions.name })
    .from(schema.users)
    .leftJoin(schema.institutions, eq(schema.institutions.id, schema.users.institutionId))
    .orderBy(desc(schema.users.createdAt))
    .limit(500);
  return rows.map(({ user, school }) => ({
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    school,
    operator: user.operator,
    suspended: user.suspendedAt !== null,
    createdAt: user.createdAt,
  }));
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
    })
    .where(eq(schema.users.id, input.userId))
    .returning({ id: schema.users.id });
  if (done.length === 0) throw new HttpError("not_found", "That account does not exist.");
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
