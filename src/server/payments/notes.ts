/**
 * In-app notes for bank payments. `sendBankNotes` is the one way in. It keeps
 * the rules of src/server/notifications: only the repair's own people, no
 * names, amounts or words, never the same note twice, and a failure here
 * never undoes the step that caused it.
 *
 * `turn` marks the person who acts next, who also gets an email when email is on.
 */
import { randomUUID } from "node:crypto";

import { and, eq, inArray, isNull } from "drizzle-orm";

import type { CasePartyRole, ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { emailTurn } from "../notifications/email";
import { isTestEmail } from "../reports/common";
import { logError } from "../usage/log";

export type BankNoteKind =
  | "committed"
  | "withdrawn"
  | "ended"
  | "started"
  | "asked"
  | "rejected"
  | "signed"
  | "objected"
  | "recheck"
  | "not_owed"
  | "due"
  | "sent"
  | "received"
  | "overpaid"
  | "part"
  | "not_arrived"
  | "cannot_pay"
  | "late"
  | "silent"
  | "undecided";

type Audience = CasePartyRole | "school" | "operators";
type Note = { to: Audience[]; title: string; body: string; turn?: true };

/** What each step says, and to whom. */
export function bankNotes(
  kind: BankNoteKind,
  index: 0 | 1,
  context: { hasReviewer: boolean; again: boolean },
): Note[] {
  const check = `Check ${index + 1}`;
  switch (kind) {
    case "committed":
      return [
        {
          to: ["contractor"],
          title: "A funder committed to pay for a repair",
          body: "This is a promise. No money is being held. Read the terms, then say if you are starting.",
          turn: true,
        },
        {
          to: ["school"],
          title: "A funder committed to pay for this repair",
          body: "The contractor reads the terms next and says when they start.",
        },
      ];
    case "withdrawn":
      return [
        {
          to: ["school", "funder", "contractor"],
          title: "The commitment ended before work started",
          body: "The repair can be funded again.",
        },
      ];
    case "ended":
      return [
        {
          to: ["school", "funder", "contractor", "reviewer"],
          title: "Part of this repair was ended",
          body: "Open the repair to see which checks will not go ahead. A payment that was already due is still due.",
        },
      ];
    case "started":
      return [
        {
          to: ["school", "funder"],
          title: "The contractor is starting",
          body: "They ask for Check 1 when the materials are on site.",
        },
      ];
    case "asked":
      if (index === 1 && !context.again) {
        return [
          {
            to: ["school"],
            title: "The contractor says the work is done",
            body: "Confirm the job is finished so the reviewer can check it. If the work is not right, do not confirm.",
            turn: true,
          },
        ];
      }
      return context.hasReviewer
        ? [
            {
              to: ["reviewer"],
              title: context.again
                ? `${check} was asked for again`
                : `${check} needs your visit`,
              body: "The contractor added proof. Visit the school and check it.",
              turn: true,
            },
          ]
        : [
            {
              to: ["operators"],
              title: "A repair needs a reviewer",
              body: `The contractor asked for ${check} and no reviewer is assigned.`,
              turn: true,
            },
          ];
    case "rejected":
      return [
        {
          to: ["contractor"],
          title: `${check} was not approved yet`,
          body: "The reviewer wrote what must be put right. Fix it, then ask for the check again.",
          turn: true,
        },
        {
          to: ["school"],
          title: `${check} was not approved yet`,
          body: "The reviewer told the contractor what must be put right.",
        },
      ];
    case "signed":
      return [
        {
          to: ["school"],
          title: `${check} was signed by the reviewer`,
          body: "If something is wrong, object before the waiting time ends.",
        },
        {
          to: ["funder", "contractor"],
          title: `${check} was signed by the reviewer`,
          body: "The payment is due when the waiting time ends, if the school does not object.",
        },
      ];
    case "objected":
      return [
        {
          to: ["operators"],
          title: "An objection needs your decision",
          body: `The school objected to ${check}. Nothing is due until you decide.`,
          turn: true,
        },
        {
          to: ["funder", "contractor", "reviewer"],
          title: `The school objected to ${check}`,
          body: "Nothing is due for it until BonaWork decides.",
        },
      ];
    case "recheck":
      return [
        {
          to: ["reviewer"],
          title: `${check} needs a fresh look`,
          body: "BonaWork sent it back to you after the school's objection.",
          turn: true,
        },
        {
          to: ["school", "funder", "contractor"],
          title: `BonaWork decided the objection to ${check}`,
          body: "The reviewer checks it again. Nothing is due until they sign.",
        },
      ];
    case "not_owed":
      return [
        {
          to: ["school", "funder", "contractor", "reviewer"],
          title: `BonaWork decided the objection to ${check}`,
          body: "This check will not be paid. Open the repair for the reason.",
        },
      ];
    case "due":
      return [
        {
          to: ["funder"],
          title: `The ${check} payment is due`,
          body: "Phone the contractor on a number you already have to confirm the account. BonaWork never sends bank details.",
          turn: true,
        },
        {
          to: ["contractor"],
          title: `The ${check} payment is due`,
          body: "The funder pays you next. Expect a call to confirm your account.",
        },
      ];
    case "sent":
      return [
        {
          to: ["contractor"],
          title: `The funder says they sent the ${check} money`,
          body: "Look in your own bank account, not at the proof. Then say what arrived.",
          turn: true,
        },
      ];
    case "received":
      return [
        {
          to: ["funder", "school"],
          title: `The contractor confirmed the ${check} money`,
          body:
            index === 0
              ? "The contractor carries on with the work."
              : "Both payments are confirmed.",
        },
      ];
    case "overpaid":
      return [
        {
          to: ["funder", "operators"],
          title: `More than the ${check} amount arrived`,
          body: "The funder and the contractor settle the extra directly.",
        },
      ];
    case "part":
      return [
        {
          to: ["funder"],
          title: `Only part of the ${check} money arrived`,
          body: "Open the repair to see what is still owed.",
          turn: true,
        },
        {
          to: ["operators"],
          title: "A payment problem was reported",
          body: `Only part of the ${check} money arrived.`,
        },
      ];
    case "not_arrived":
      return [
        {
          to: ["funder"],
          title: `The contractor says the ${check} money is not there`,
          body: "Phone the contractor, then your bank. If the account was wrong, tell your bank at once.",
          turn: true,
        },
        {
          to: ["operators"],
          title: "A payment problem was reported",
          body: `The contractor says the ${check} money is not in their account.`,
        },
      ];
    case "cannot_pay":
      return [
        {
          to: ["contractor", "operators"],
          title: `The funder cannot pay ${check} yet`,
          body: "Open the repair for the reason.",
        },
      ];
    case "late":
      return [
        {
          to: ["funder"],
          title: `The ${check} payment is late`,
          body: "Pay it now, or say on the repair why you cannot pay yet.",
          turn: true,
        },
        {
          to: ["contractor", "operators"],
          title: `The ${check} payment is late`,
          body: "The funder has been reminded. BonaWork cannot make a funder pay.",
        },
      ];
    case "silent":
      return [
        {
          to: ["contractor"],
          title: `Did the ${check} money arrive?`,
          body: "Look in your bank account and say what arrived.",
          turn: true,
        },
        {
          to: ["operators"],
          title: "A contractor has not answered",
          body: `The funder said they sent the ${check} money. The contractor has not said if it arrived.`,
        },
      ];
    case "undecided":
      return [
        {
          to: ["operators"],
          title: "An objection is still waiting for you",
          body: `The school objected to ${check} and nobody has decided it.`,
          turn: true,
        },
      ];
  }
}

async function recipients(
  db: Db,
  report: ReportRow,
  to: Audience[],
  seats: Partial<Record<CasePartyRole, string>>,
): Promise<string[]> {
  const ids = new Set<string>();
  const roles = to.filter((a): a is CasePartyRole => a !== "school" && a !== "operators");
  for (const role of roles) if (seats[role]) ids.add(seats[role]);
  if (to.includes("school")) {
    const rows = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.institutionId, report.institutionId),
          eq(schema.users.role, "school_admin"),
          isNull(schema.users.suspendedAt),
        ),
      );
    for (const row of rows) ids.add(row.id);
  }
  if (to.includes("operators")) {
    const rows = await db
      .select({ id: schema.users.id, email: schema.users.email })
      .from(schema.users)
      .where(and(eq(schema.users.operator, true), isNull(schema.users.suspendedAt)));
    for (const row of rows) if (!isTestEmail(row.email)) ids.add(row.id);
  }
  return [...ids];
}

export type PendingNote = {
  /** The event that caused it. Makes the note unique. */
  eventId: string;
  kind: BankNoteKind;
  index: 0 | 1;
  again?: boolean;
  /** From the commitment: a withdrawn funder has no seat any more. */
  funderId: string;
  contractorId: string;
};

/** Sends the notes of steps that have been saved. Never throws. */
export async function sendBankNotes(
  db: Db,
  report: ReportRow,
  pending: PendingNote[],
  now: number,
): Promise<void> {
  try {
    if (pending.length === 0) return;
    const [reviewer] = await db
      .select({ userId: schema.caseParties.userId })
      .from(schema.caseParties)
      .where(
        and(
          eq(schema.caseParties.reportId, report.id),
          inArray(schema.caseParties.role, ["reviewer"]),
        ),
      )
      .limit(1);
    for (const p of pending) {
      const seats = {
        funder: p.funderId,
        contractor: p.contractorId,
        reviewer: reviewer?.userId,
      };
      const notes = bankNotes(p.kind, p.index, {
        hasReviewer: Boolean(reviewer),
        again: Boolean(p.again),
      });
      for (const note of notes) {
        const userIds = await recipients(db, report, note.to, seats);
        if (userIds.length === 0) continue;
        const added = await db
          .insert(schema.notifications)
          .values(
            userIds.map((userId) => ({
              id: randomUUID(),
              userId,
              reportId: report.id,
              kind: `bank_${p.kind}`,
              title: note.title,
              body: note.body,
              dedupeKey: `${report.id}:bank:${p.kind}:${p.eventId}`,
              createdAt: new Date(now).toISOString(),
              readAt: null,
            })),
          )
          .onConflictDoNothing({
            target: [schema.notifications.userId, schema.notifications.dedupeKey],
          })
          .returning({ userId: schema.notifications.userId });
        if (note.turn) {
          await emailTurn(db, {
            userIds: added.map((row) => row.userId),
            path: `/issues/${report.id}/escrow`,
            dedupeKey: `${report.id}:bank:${p.kind}:${p.eventId}`,
            now,
          });
        }
      }
    }
  } catch (error) {
    logError("payments.note", error);
  }
}
