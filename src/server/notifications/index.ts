/**
 * In-app notifications: a short note to the person who has to act next on a
 * repair, or who should know that something happened to it.
 *
 * Rules:
 *   - Only real repairs. The walk-through's test accounts are shared by
 *     everyone, so they get none.
 *   - Each note goes to the people seated on that repair, its school's
 *     administrators, or the operators. Nobody else.
 *   - A note says what happened and what to do, by the repair's reference and
 *     title. No names, no amounts, no evidence.
 *   - The same event never makes the same note twice for the same person
 *     (`dedupe_key`), so a retried request does not repeat it.
 *   - Sending a note never stops the action that caused it: a failure here is
 *     logged and the action still succeeds.
 */
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { CasePartyRole, NotificationRow, ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { isSampleInstitution, isTestEmail, requireReport } from "../reports/common";
import { moderationOf, originalReaders, wordingFor } from "../reports/publication";
import { logError } from "../usage/log";
import { emailTurn } from "./email";

/** Something that happened on a repair that someone should hear about. */
export type RepairEvent =
  | { type: "contractor_named" }
  | { type: "money_locked" }
  /** `nth`: how many times this check has been asked for (2 or more = after a fix). */
  | { type: "check_asked"; index: 0 | 1; nth?: number }
  | { type: "check_rejected"; index: 0 | 1; id: string }
  | { type: "dispute_opened"; index: 0 | 1; id: string }
  | { type: "dispute_decided"; index: 0 | 1; id: string; outcome: "refund" | "recheck" }
  | { type: "funding_cancelled"; id: string; funderUserId: string | null }
  /** `waiting`: the check already asked for when the reviewer was assigned, if any. */
  | { type: "reviewer_assigned"; waiting?: 0 | 1 | null }
  | { type: "school_confirmed_finished" }
  | { type: "check_signed"; index: 0 | 1 }
  | { type: "check_released"; index: 0 | 1 };

type Audience = CasePartyRole | "school" | "operators" | { userId: string };

/** `turn`: this person acts next, so they also get an email when email is on. */
type Note = { to: Audience[]; title: string; body: string; turn?: true };

const check = (index: 0 | 1) => `Check ${index + 1}`;

/** What each event says, and to whom. `hasReviewer` is whether one is assigned. */
function notesFor(event: RepairEvent, hasReviewer: boolean): Note[] {
  switch (event.type) {
    case "contractor_named":
      return [
        {
          to: ["contractor"],
          title: "A school named you as its contractor",
          body: "You can see the job now and send a quote. Do not start or buy anything until a funder commits.",
        },
      ];
    case "money_locked":
      return [
        {
          to: ["contractor"],
          title: "The money is locked",
          body: "Ask for Check 1 when the materials are on site.",
          turn: true,
        },
        {
          to: ["school"],
          title: "The money is locked",
          body: "A funder locked the money for this repair. The contractor can start.",
        },
      ];
    case "check_rejected":
      return [
        {
          to: ["contractor"],
          title: `${check(event.index)} was not approved yet`,
          body: "The reviewer wrote what must be put right. Fix it and ask for the check again before its deadline.",
          turn: true,
        },
        {
          to: ["school"],
          title: `${check(event.index)} was not approved yet`,
          body: "The reviewer told the contractor what must be put right.",
        },
      ];
    case "dispute_opened":
      return [
        {
          to: ["operators"],
          title: "An objection needs your decision",
          body: `The school objected to ${check(event.index)}. Its money is frozen until you decide.`,
          turn: true,
        },
        {
          to: ["funder", "contractor", "reviewer"],
          title: `The school objected to ${check(event.index)}`,
          body: "Its money is frozen until BonaWork decides.",
        },
      ];
    case "dispute_decided":
      return [
        {
          to: ["school", "funder", "contractor", "reviewer"],
          title: `BonaWork decided the objection to ${check(event.index)}`,
          body:
            event.outcome === "refund"
              ? "Its money went back to the funder."
              : "It goes back to the reviewer for a fresh look.",
        },
      ];
    case "funding_cancelled":
      return [
        {
          to: event.funderUserId
            ? ["school", { userId: event.funderUserId }]
            : ["school"],
          title: "The funding that was started was cancelled",
          body: "It was not completed in time. The repair can be funded again.",
        },
      ];
    case "check_asked":
      if ((event.nth ?? 1) > 1) {
        return hasReviewer
          ? [
              {
                to: ["reviewer"],
                title: `${check(event.index)} was asked for again`,
                body: "The contractor says it is put right. It needs your visit.",
                turn: true,
              },
            ]
          : [];
      }
      if (event.index === 1) {
        return [
          {
            to: ["school"],
            title: "The contractor says the work is done",
            body: "Confirm the job is finished so the reviewer can check it. If the work is not right, do not confirm.",
            turn: true,
          },
        ];
      }
      return hasReviewer
        ? [
            {
              to: ["reviewer"],
              title: "Check 1 needs your visit",
              body: "The contractor says the materials are on site.",
              turn: true,
            },
          ]
        : [
            {
              to: ["operators"],
              title: "A repair needs a reviewer",
              body: "The contractor asked for Check 1 and no reviewer is assigned yet.",
              turn: true,
            },
          ];
    case "reviewer_assigned":
      return [
        {
          to: ["reviewer"],
          title: "You were assigned a repair to check",
          body:
            event.waiting === 0 || event.waiting === 1
              ? `${check(event.waiting)} is ready for your visit now.`
              : "It is on your checks page. You will hear again when a check is ready for your visit.",
          ...(event.waiting === 0 || event.waiting === 1 ? { turn: true as const } : {}),
        },
      ];
    case "school_confirmed_finished":
      return hasReviewer
        ? [
            {
              to: ["reviewer"],
              title: "Check 2 needs your visit",
              body: "The school confirmed the job is finished.",
              turn: true,
            },
          ]
        : [
            {
              to: ["operators"],
              title: "A repair needs a reviewer",
              body: "The school confirmed the job is finished and no reviewer is assigned.",
              turn: true,
            },
          ];
    case "check_signed":
      return [
        {
          to: ["school", "funder", "contractor"],
          title: `${check(event.index)} was signed by the reviewer`,
          body: "Its money can be released once the waiting time has passed.",
        },
      ];
    case "check_released":
      return [
        {
          to: ["contractor"],
          title: `${check(event.index)} was released`,
          body:
            event.index === 0
              ? "Ask for Check 2 when the work is done."
              : "Both checks are released. This repair is done on BonaWork.",
          ...(event.index === 0 ? { turn: true as const } : {}),
        },
        {
          to: ["school", "funder"],
          title: `${check(event.index)} was released`,
          body:
            event.index === 0
              ? "The first part of the money was released."
              : "Both checks are released. This repair is done on BonaWork.",
        },
      ];
  }
}

async function recipients(
  db: Db,
  report: ReportRow,
  audiences: Audience[],
): Promise<string[]> {
  const ids = new Set<string>();
  for (const a of audiences) if (typeof a === "object") ids.add(a.userId);
  const seats = audiences.filter(
    (a): a is CasePartyRole =>
      typeof a === "string" && a !== "school" && a !== "operators",
  );
  if (seats.length > 0) {
    const rows = await db
      .select({ userId: schema.caseParties.userId })
      .from(schema.caseParties)
      .where(
        and(
          eq(schema.caseParties.reportId, report.id),
          inArray(schema.caseParties.role, seats),
        ),
      );
    for (const row of rows) ids.add(row.userId);
  }
  if (audiences.includes("school")) {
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
  if (audiences.includes("operators")) {
    const rows = await db
      .select({ id: schema.users.id, email: schema.users.email })
      .from(schema.users)
      .where(and(eq(schema.users.operator, true), isNull(schema.users.suspendedAt)));
    for (const row of rows) if (!isTestEmail(row.email)) ids.add(row.id);
  }
  return [...ids];
}

/**
 * Tells the right people about an event on a repair. Never throws: the action
 * that caused the event has already happened and must not fail because of a
 * note.
 */
export async function notifyRepair(
  db: Db,
  reportIdOrReference: string,
  event: RepairEvent,
  options: { now?: number } = {},
): Promise<void> {
  try {
    const report = await requireReport(db, reportIdOrReference);
    if (await isSampleInstitution(db, report.institutionId)) return;
    const [reviewer] = await db
      .select({ id: schema.caseParties.id })
      .from(schema.caseParties)
      .where(
        and(
          eq(schema.caseParties.reportId, report.id),
          eq(schema.caseParties.role, "reviewer"),
        ),
      )
      .limit(1);
    const createdAt = new Date(options.now ?? Date.now()).toISOString();
    const key = [
      event.type,
      "index" in event ? event.index : "",
      "id" in event ? event.id : "",
      "nth" in event && event.nth ? event.nth : "",
    ].join(":");
    for (const note of notesFor(event, Boolean(reviewer))) {
      const userIds = await recipients(db, report, note.to);
      if (userIds.length === 0) continue;
      const added = await db
        .insert(schema.notifications)
        .values(
          userIds.map((userId) => ({
            id: crypto.randomUUID(),
            userId,
            reportId: report.id,
            kind: event.type,
            title: note.title,
            body: note.body,
            dedupeKey: `${report.id}:${key}`,
            createdAt,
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
          dedupeKey: `${report.id}:${key}`,
          now: options.now,
        });
      }
    }
  } catch (error) {
    logError("notifications.repair", error);
  }
}

/**
 * A new report at a real school: the school reads it, and the operators decide
 * what the public may read. The operators' note carries no report, because it
 * leads to the approval page. Never throws.
 */
export async function notifyNewReport(
  db: Db,
  report: ReportRow,
  bySchool: boolean,
): Promise<void> {
  try {
    if (await isSampleInstitution(db, report.institutionId)) return;
    const send = async (
      to: "school" | "operators",
      note: { kind: string; title: string; body: string; path: string },
    ) => {
      const userIds = await recipients(db, report, [to]);
      if (userIds.length === 0) return;
      const dedupeKey = `${note.kind}:${report.id}`;
      const added = await db
        .insert(schema.notifications)
        .values(
          userIds.map((userId) => ({
            id: crypto.randomUUID(),
            userId,
            reportId: to === "school" ? report.id : null,
            kind: note.kind,
            title: note.title,
            body: note.body,
            dedupeKey,
            createdAt: new Date().toISOString(),
            readAt: null,
          })),
        )
        .onConflictDoNothing({
          target: [schema.notifications.userId, schema.notifications.dedupeKey],
        })
        .returning({ userId: schema.notifications.userId });
      await emailTurn(db, {
        userIds: added.map((row) => row.userId),
        path: note.path,
        dedupeKey,
      });
    };
    await send("operators", {
      kind: "report_waiting",
      title: "A new report needs your check",
      body: `Read ${report.reference} today. It may be about someone's safety. Then decide what the public may read.`,
      path: "/operator/reports",
    });
    if (!bySchool) {
      await send("school", {
        kind: "report_received",
        title: "Someone reported a problem at your school",
        body: "Read it, then take it on or say why not.",
        path: "/school",
      });
    }
  } catch (error) {
    logError("notifications.new_report", error);
  }
}

/**
 * Tells people about an account, not a repair: an account is waiting for
 * approval (to the operators), or was approved (to its owner). No names.
 */
export async function notifyAccount(
  db: Db,
  input:
    | { type: "account_pending"; accountId: string }
    | { type: "account_approved"; accountId: string },
): Promise<void> {
  try {
    let userIds: string[];
    let title: string;
    let body: string;
    if (input.type === "account_pending") {
      const rows = await db
        .select({ id: schema.users.id, email: schema.users.email })
        .from(schema.users)
        .where(and(eq(schema.users.operator, true), isNull(schema.users.suspendedAt)));
      userIds = rows.filter((r) => !isTestEmail(r.email)).map((r) => r.id);
      title = "An account is waiting for your approval";
      body =
        "Someone made an account, by an invite or by signing up. They cannot work on a repair until you check who they are and approve it.";
    } else {
      userIds = [input.accountId];
      title = "BonaWork approved your account";
      body = "You can now work on repairs.";
    }
    if (userIds.length === 0) return;
    const added = await db
      .insert(schema.notifications)
      .values(
        userIds.map((userId) => ({
          id: crypto.randomUUID(),
          userId,
          reportId: null,
          kind: input.type,
          title,
          body,
          dedupeKey: `${input.type}:${input.accountId}`,
          createdAt: new Date().toISOString(),
          readAt: null,
        })),
      )
      .onConflictDoNothing({
        target: [schema.notifications.userId, schema.notifications.dedupeKey],
      })
      .returning({ userId: schema.notifications.userId });
    await emailTurn(db, {
      userIds: added.map((row) => row.userId),
      path: input.type === "account_pending" ? "/operator/people" : "/account",
      dedupeKey: `${input.type}:${input.accountId}`,
    });
  } catch (error) {
    logError("notifications.account", error);
  }
}

export type PublicNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  /** The repair it is about. */
  repair: { id: string; reference: string; title: string } | null;
  /** Where the note leads, inside the app. */
  href: string;
  createdAt: string;
  read: boolean;
};

/** Notes that are not about one repair's page. */
const HREF: Record<string, string> = {
  account_pending: "/operator/people",
  safety_concern: "/operator/reports",
  report_waiting: "/operator/reports",
};

const view = (
  row: NotificationRow,
  report: Pick<ReportRow, "id" | "reference" | "title"> | null,
): PublicNotification => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  body: row.body,
  repair: report
    ? { id: report.id, reference: report.reference, title: report.title }
    : null,
  href: !report
    ? (HREF[row.kind] ?? "/account")
    : row.kind === "report_received"
      ? `/school/reports/${report.id}`
      : `/issues/${report.id}/escrow`,
  createdAt: row.createdAt,
  read: row.readAt !== null,
});

/** A person's own notes, newest first, and how many are unread. */
export async function listNotifications(
  db: Db,
  userId: string,
  limit = 50,
): Promise<{ unread: number; items: PublicNotification[] }> {
  const rows = await db
    .select({
      note: schema.notifications,
      report: schema.reports,
      sample: schema.institutions.sample,
    })
    .from(schema.notifications)
    .leftJoin(schema.reports, eq(schema.reports.id, schema.notifications.reportId))
    .leftJoin(
      schema.institutions,
      eq(schema.institutions.id, schema.reports.institutionId),
    )
    .where(eq(schema.notifications.userId, userId))
    .orderBy(desc(schema.notifications.createdAt), desc(schema.notifications.id))
    .limit(limit);
  const reports = [
    ...new Map(rows.flatMap((r) => (r.report ? [[r.report.id, r.report]] : []))).values(),
  ];
  const moderation = await moderationOf(
    db,
    reports.map((r) => r.id),
  );
  const readers = await originalReaders(db, reports, moderation);
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.notifications)
    .where(
      and(eq(schema.notifications.userId, userId), isNull(schema.notifications.readAt)),
    );
  return {
    unread: Number(count?.n ?? 0),
    items: rows.map(({ note, report, sample }) => {
      if (!report) return view(note, null);
      // An old note must not give away wording its reader may no longer read.
      const title = readers.get(report.id)?.has(userId)
        ? report.title
        : wordingFor(
            report,
            { sample: Boolean(sample) },
            moderation.get(report.id) ?? null,
          ).title;
      return view(note, { id: report.id, reference: report.reference, title });
    }),
  };
}

/** Marks a person's own notes as read: the ones named, or all of them. */
export async function markRead(
  db: Db,
  input: { userId: string; ids?: string[]; now?: number },
): Promise<void> {
  const mine = and(
    eq(schema.notifications.userId, input.userId),
    isNull(schema.notifications.readAt),
  );
  await db
    .update(schema.notifications)
    .set({ readAt: new Date(input.now ?? Date.now()).toISOString() })
    .where(
      input.ids && input.ids.length > 0
        ? and(mine, inArray(schema.notifications.id, input.ids))
        : mine,
    );
}
