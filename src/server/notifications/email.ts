/**
 * Emails: "it is your turn", an invite link, a password reset link.
 *
 * - The text holds a link and no private details: no names, school, repair
 *   title, amount or evidence.
 * - Sent at the time of the event. One that was refused is tried again by the
 *   next email that goes out, and by the daily job, five times at most.
 * - `dedupe_key` is unique, and a message is claimed before it is sent, so two
 *   servers never send the same one. When the provider does not answer, the
 *   message is marked `uncertain` and left alone: late is better than twice.
 * - Nothing here throws. The action that caused the email already happened.
 */
import { randomUUID } from "node:crypto";

import { and, asc, count, eq, gte, inArray, lt, lte } from "drizzle-orm";

import type { AccountLinkRow, EmailMessageRow } from "../../../database/schema";
import { seal, unseal } from "../auth/secret-box";
import { schema, type Db } from "../db";
import { isTestEmail } from "../reports/common";
import { logError } from "../usage/log";
import { emailSettings, type EmailSettings } from "./email-provider";

const MAX_ATTEMPTS = 5;
const TURN_DAYS = 3;
const STUCK_MS = 10 * 60_000;
/** Invite emails one person who is not an operator can cause in a day. */
export const INVITE_EMAILS_PER_DAY = 20;

const FOOT = "BonaWork sends this because you have, or were offered, an account.";

type NewEmail = {
  kind: EmailMessageRow["kind"];
  userId: string | null;
  linkId?: string;
  to: string;
  dedupeKey: string;
  subject: string;
  text: string;
  expiresAt: string;
};

async function sendNew(
  db: Db,
  settings: EmailSettings,
  email: NewEmail,
  now: number,
): Promise<void> {
  if (isTestEmail(email.to)) return;
  const at = new Date(now).toISOString();
  const [row] = await db
    .insert(schema.emailMessages)
    .values({
      id: randomUUID(),
      kind: email.kind,
      userId: email.userId,
      linkId: email.linkId ?? null,
      toAddress: email.to,
      dedupeKey: email.dedupeKey,
      payload: seal("email", JSON.stringify([email.subject, email.text])),
      status: "pending",
      createdAt: at,
      updatedAt: at,
      nextAttemptAt: at,
      expiresAt: email.expiresAt,
    })
    .onConflictDoNothing()
    .returning({ id: schema.emailMessages.id });
  if (row) await deliver(db, settings, row.id, now);
}

/** Whether a waiting message should still go out. */
async function stillWanted(db: Db, row: EmailMessageRow, now: number): Promise<boolean> {
  if (Date.parse(row.expiresAt) <= now) return false;
  if (row.linkId) {
    const [link] = await db
      .select()
      .from(schema.accountLinks)
      .where(eq(schema.accountLinks.id, row.linkId));
    if (!link || link.usedAt || link.revokedAt) return false;
  }
  if (row.userId) {
    const [user] = await db
      .select({ email: schema.users.email, suspendedAt: schema.users.suspendedAt })
      .from(schema.users)
      .where(eq(schema.users.id, row.userId));
    if (!user || user.suspendedAt || user.email !== row.toAddress) return false;
  }
  return true;
}

async function deliver(
  db: Db,
  settings: EmailSettings,
  id: string,
  now: number,
): Promise<void> {
  // Claim it. Another server doing the same finds it no longer pending.
  const [row] = await db
    .update(schema.emailMessages)
    .set({ status: "sending", updatedAt: new Date(now).toISOString() })
    .where(
      and(eq(schema.emailMessages.id, id), eq(schema.emailMessages.status, "pending")),
    )
    .returning();
  if (!row) return;
  const finish = (change: Partial<EmailMessageRow>) =>
    db
      .update(schema.emailMessages)
      .set({ updatedAt: new Date(now).toISOString(), ...change })
      .where(eq(schema.emailMessages.id, id));

  const text = row.payload ? unseal("email", row.payload) : null;
  if (!text || !(await stillWanted(db, row, now))) {
    await finish({ status: "cancelled", payload: null });
    return;
  }
  const [subject, body] = JSON.parse(text) as [string, string];
  const result = await settings.provider.send({ to: row.toAddress, subject, text: body });
  const attempts = row.attempts + 1;
  if (result.status === "retry" && attempts < MAX_ATTEMPTS) {
    await finish({
      status: "pending",
      attempts,
      lastError: result.error,
      nextAttemptAt: new Date(now + 5 * 60_000 * 2 ** attempts).toISOString(),
    });
    return;
  }
  await finish({
    status: result.status === "retry" ? "failed" : result.status,
    attempts,
    lastError: "error" in result ? result.error : null,
    providerId: "providerId" in result ? result.providerId : null,
    // The link is not kept once the message is finished with.
    payload: null,
  });
}

/** Sends messages whose next try is due. Returns how many were tried. */
export async function retryEmails(
  db: Db,
  options: { limit?: number; now?: number } = {},
): Promise<number> {
  const settings = emailSettings();
  if (!settings) return 0;
  const now = options.now ?? Date.now();
  // A server that stopped mid-send leaves a message we cannot be sure about.
  await db
    .update(schema.emailMessages)
    .set({ status: "uncertain", lastError: "interrupted", payload: null })
    .where(
      and(
        eq(schema.emailMessages.status, "sending"),
        lt(schema.emailMessages.updatedAt, new Date(now - STUCK_MS).toISOString()),
      ),
    );
  const due = await db
    .select({ id: schema.emailMessages.id })
    .from(schema.emailMessages)
    .where(
      and(
        eq(schema.emailMessages.status, "pending"),
        lte(schema.emailMessages.nextAttemptAt, new Date(now).toISOString()),
      ),
    )
    .orderBy(asc(schema.emailMessages.nextAttemptAt))
    .limit(options.limit ?? 50);
  await Promise.all(due.map(({ id }) => deliver(db, settings, id, now)));
  return due.length;
}

/** Tells people it is their turn. `path` is the page the link opens. */
export async function emailTurn(
  db: Db,
  input: { userIds: string[]; path: string; dedupeKey: string; now?: number },
): Promise<void> {
  try {
    const settings = emailSettings();
    if (!settings || input.userIds.length === 0) return;
    const now = input.now ?? Date.now();
    const people = await db
      .select({ id: schema.users.id, email: schema.users.email })
      .from(schema.users)
      .where(inArray(schema.users.id, input.userIds));
    await Promise.all(
      people.map((person) =>
        sendNew(
          db,
          settings,
          {
            kind: "turn",
            userId: person.id,
            to: person.email,
            dedupeKey: `turn:${person.id}:${input.dedupeKey}`,
            subject: "It is your turn on BonaWork",
            text: `Something on BonaWork is waiting for you.\n\nSign in to see what it is:\n${settings.siteUrl}${input.path}\n\n${FOOT}\n`,
            expiresAt: new Date(now + TURN_DAYS * 86_400_000).toISOString(),
          },
          now,
        ),
      ),
    );
    await retryEmails(db, { limit: 5, now });
  } catch (error) {
    logError("email.turn", error);
  }
}

/**
 * Emails an invite or reset link. The person who made it still sees it once
 * and can copy it, so a lost email never stops anyone.
 */
export async function emailLink(
  db: Db,
  input: { link: AccountLinkRow; token: string; byOperator: boolean; now?: number },
): Promise<void> {
  const { link, token } = input;
  try {
    const settings = emailSettings();
    // The first operator's link is made from the command line and stays there.
    if (!settings || !link.createdBy) return;
    const now = input.now ?? Date.now();
    let to = link.email;
    if (link.kind === "reset" && link.userId) {
      const [user] = await db
        .select({ email: schema.users.email })
        .from(schema.users)
        .where(eq(schema.users.id, link.userId));
      to = user?.email ?? null;
    }
    if (!to) return;
    if (!input.byOperator) {
      const [made] = await db
        .select({ n: count() })
        .from(schema.emailMessages)
        .innerJoin(
          schema.accountLinks,
          eq(schema.accountLinks.id, schema.emailMessages.linkId),
        )
        .where(
          and(
            eq(schema.accountLinks.createdBy, link.createdBy),
            gte(schema.emailMessages.createdAt, new Date(now - 86_400_000).toISOString()),
          ),
        );
      if (made.n >= INVITE_EMAILS_PER_DAY) return;
    }
    const invite = link.kind === "invite";
    const url = `${settings.siteUrl}/${invite ? "invite" : "reset"}/${token}`;
    await sendNew(
      db,
      settings,
      {
        kind: link.kind,
        userId: link.userId,
        linkId: link.id,
        to,
        dedupeKey: `link:${link.id}`,
        subject: invite ? "Your invite to BonaWork" : "Choose a new BonaWork password",
        text: `${
          invite
            ? "You were invited to make an account on BonaWork."
            : "BonaWork made you a link to choose a new password."
        }\n\nOpen this link. It works once:\n${url}\n\nIf you did not expect this, ignore it.\n\n${FOOT}\n`,
        expiresAt: link.expiresAt,
      },
      now,
    );
  } catch (error) {
    logError("email.link", error);
  }
}
