/**
 * The one way a bank payment changes. The repair is locked, a repeated request
 * is recognised, anything the clock has moved is written down first, and each
 * step adds one entry to the hash-linked record.
 */
import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, inArray } from "drizzle-orm";

import { canonicalJson } from "@/shared/commitment";
import type { LedgerPort } from "@/shared";

import type {
  BankCheck,
  BankCommitmentRow,
  BankPaymentEventRow,
  BankTransferRow,
  ReportRow,
} from "../../../database/schema";
import { schema, type Db } from "../db";
import type { EvidenceStore } from "../evidence/store";
import { HttpError } from "../http";
import {
  actorOf,
  appendEvent,
  requireReport,
  requireSameWorld,
  touch,
  type Actor,
} from "../reports/common";
import { submitVerification } from "../reports/review";
import { logError } from "../usage/log";
import { FIRST, entryHash, sealText } from "./history";
import { sendBankNotes, type BankNoteKind, type PendingNote } from "./notes";
import { REMIND_DAYS, addDays, checkNow, isLate, iso, type CheckIndex } from "./state";

export type PaymentDeps = { db: Db; ledger: LedgerPort; store: EvidenceStore };
export type PaymentActor = Actor & { operator?: boolean };

export type Change = {
  tx: Db;
  deps: PaymentDeps;
  report: ReportRow;
  now: number;
  notes: PendingNote[];
};

/** The commitment that occupies the repair, if any. */
export async function findCommitment(
  db: Db,
  reportId: string,
): Promise<BankCommitmentRow | null> {
  const [row] = await db
    .select()
    .from(schema.bankCommitments)
    .where(
      and(
        eq(schema.bankCommitments.reportId, reportId),
        eq(schema.bankCommitments.reopened, false),
      ),
    )
    .limit(1);
  return row ?? null;
}

export const transfersOf = (db: Db, commitmentId: string): Promise<BankTransferRow[]> =>
  db
    .select()
    .from(schema.bankTransfers)
    .where(eq(schema.bankTransfers.commitmentId, commitmentId))
    .orderBy(asc(schema.bankTransfers.createdAt));

export async function openObjection(db: Db, reportId: string, index: number) {
  const [row] = await db
    .select()
    .from(schema.repairDisputes)
    .where(
      and(
        eq(schema.repairDisputes.reportId, reportId),
        eq(schema.repairDisputes.index, index),
        eq(schema.repairDisputes.status, "open"),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Adds one entry to the record, and the words that go with it. */
export async function record(
  c: Change,
  row: BankCommitmentRow,
  entry: {
    kind: string;
    index?: CheckIndex | null;
    actorId: string | null;
    payload?: Record<string, unknown>;
    text?: string;
    requestId?: string;
  },
): Promise<BankPaymentEventRow> {
  const [last] = await c.tx
    .select({ seq: schema.bankPaymentEvents.seq, hash: schema.bankPaymentEvents.hash })
    .from(schema.bankPaymentEvents)
    .where(eq(schema.bankPaymentEvents.reportId, c.report.id))
    .orderBy(desc(schema.bankPaymentEvents.seq))
    .limit(1);
  const sealed = entry.text ? sealText(entry.text) : null;
  const unhashed = {
    id: randomUUID(),
    reportId: c.report.id,
    commitmentId: row.id,
    seq: last ? last.seq + 1 : 0,
    kind: entry.kind,
    index: entry.index ?? null,
    actorId: entry.actorId,
    at: iso(c.now),
    payload: {
      ...(entry.payload ?? {}),
      ...(sealed ? { textHash: sealed.textHash } : {}),
    } as Record<string, unknown>,
    prevHash: last?.hash ?? FIRST,
  };
  const event: BankPaymentEventRow = {
    ...unhashed,
    hash: entryHash(unhashed),
    requestId: entry.requestId ?? null,
  };
  await c.tx.insert(schema.bankPaymentEvents).values(event);
  // "Waiting for X, N days" counts from here, so a reminder must not restart it.
  if (!entry.kind.startsWith("reminded_")) await touch(c.tx, c.report.id, event.at);
  if (sealed && entry.text) {
    await c.tx
      .insert(schema.bankNotes)
      .values({ eventId: event.id, text: entry.text, salt: sealed.salt });
  }
  return event;
}

/** Queues a note. It is sent only after the change is saved. */
export function tell(
  c: Change,
  row: BankCommitmentRow,
  event: { id: string },
  kind: BankNoteKind,
  index: CheckIndex = 0,
  again = false,
): void {
  c.notes.push({
    eventId: event.id,
    kind,
    index,
    again,
    funderId: row.funderId,
    contractorId: row.contractorId,
  });
}

export const saveChecks = (c: Change, row: BankCommitmentRow) =>
  c.tx
    .update(schema.bankCommitments)
    .set({ checks: row.checks, startedAt: row.startedAt, endedAt: row.endedAt })
    .where(eq(schema.bankCommitments.id, row.id));

/** A line in the public history: that a step happened, never what was said. */
export async function publicLine(c: Change, actor: Actor, text: string): Promise<void> {
  await appendEvent(c.tx, {
    reportId: c.report.id,
    type: "status_changed",
    actor,
    actorRole: actor.role,
    occurredAt: iso(c.now),
    note: text,
  });
}

/**
 * The repair becomes `verified` under the name of the reviewer who signed
 * Check 2, once the school can no longer object. `verified` cannot be undone.
 */
async function markVerified(c: Change, check: BankCheck): Promise<void> {
  if (c.report.status !== "repair_claimed" || !check.signedBy) return;
  const [reviewer] = await c.tx
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, check.signedBy))
    .limit(1);
  if (!reviewer) return;
  await submitVerification(
    { ...c.deps, db: c.tx },
    {
      reportIdOrReference: c.report.id,
      actor: actorOf(reviewer),
      outcome: "verified",
      note: "The independent reviewer signed Check 2: Work done. The school did not object in the waiting time.",
      uploads: [],
      anchorMode: "defer",
      at: iso(c.now),
    },
  );
}

/** Writes down what the clock has moved: payments now due, and reminders. */
async function settle(c: Change, row: BankCommitmentRow): Promise<void> {
  let changed = false;
  const old = (at: string | null) =>
    at !== null && c.now >= Date.parse(addDays(Date.parse(at), REMIND_DAYS));
  for (const index of [0, 1] as const) {
    const before = row.checks[index];
    const check = { ...checkNow(before, row.payDays, c.now) };
    if (check.payment !== before.payment) {
      const event = await record(c, row, {
        kind: "payment_due",
        index,
        actorId: null,
        payload: { amountCents: row.amounts[index], dueAt: check.dueAt },
      });
      tell(c, row, event, "due", index);
      if (index === 1) await markVerified(c, check);
    }
    const remind = async (kind: "late" | "silent" | "undecided", due: boolean) => {
      if (!due || check.reminded.includes(kind)) return;
      check.reminded = [...check.reminded, kind];
      const event = await record(c, row, {
        kind: `reminded_${kind}`,
        index,
        actorId: null,
      });
      tell(c, row, event, kind, index);
    };
    await remind("late", isLate(check, c.now));
    await remind("silent", check.payment === "funder_says_sent" && old(check.sentAt));
    if (check.work === "objected") {
      const open = await openObjection(c.tx, c.report.id, index);
      await remind("undecided", old(open?.openedAt ?? null));
    }
    if (canonicalJson(check) !== canonicalJson(before)) {
      row.checks[index] = check;
      changed = true;
    }
  }
  if (changed) await saveChecks(c, row);
}

/**
 * Runs one change on a locked repair. A request id that was already used by
 * the same person for the same step changes nothing; any other reuse is
 * refused.
 */
export async function change(
  deps: PaymentDeps,
  input: {
    reportIdOrReference: string;
    actor: PaymentActor | null;
    requestId?: string;
    kind: string;
    now?: number;
  },
  act: (c: Change, row: BankCommitmentRow | null) => Promise<void>,
): Promise<void> {
  const now = input.now ?? Date.now();
  const found = await requireReport(deps.db, input.reportIdOrReference);
  if (input.actor) await requireSameWorld(deps.db, found, input.actor);
  const notes: PendingNote[] = [];
  await deps.db.transaction(async (tx) => {
    const [report] = await tx
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, found.id))
      .for("update");
    if (input.requestId) {
      const [seen] = await tx
        .select()
        .from(schema.bankPaymentEvents)
        .where(
          and(
            eq(schema.bankPaymentEvents.reportId, report.id),
            eq(schema.bankPaymentEvents.requestId, input.requestId),
          ),
        )
        .limit(1);
      if (seen) {
        if (seen.actorId === input.actor?.id && seen.kind === input.kind) return;
        throw new HttpError(
          "conflict",
          "That request was already used. Reload the page.",
        );
      }
    }
    const c: Change = { tx, deps, report, now, notes };
    const row = await findCommitment(tx, report.id);
    if (row) await settle(c, row);
    await act(c, row);
  });
  await sendBankNotes(deps.db, found, notes, now);
}

/** Writes down what the clock has moved on one repair. Safe to call any time. */
export const settleRepair = (deps: PaymentDeps, reportId: string, now?: number) =>
  change(
    deps,
    { reportIdOrReference: reportId, actor: null, kind: "clock", now },
    async () => {},
  );

/**
 * Called when someone opens a page: the daily job may not have run yet, so a
 * payment whose waiting time ended is written down now (with its notes, and
 * `verified` after Check 2). A failure never stops the page.
 */
export async function settleDue(
  deps: PaymentDeps,
  reportIds: string[],
  now = Date.now(),
): Promise<void> {
  if (reportIds.length === 0) return;
  try {
    const rows = await deps.db
      .select()
      .from(schema.bankCommitments)
      .where(
        and(
          inArray(schema.bankCommitments.reportId, reportIds),
          eq(schema.bankCommitments.reopened, false),
        ),
      );
    for (const row of rows) {
      const due = row.checks.some(
        (c) => checkNow(c, row.payDays, now).payment !== c.payment,
      );
      if (due) await settleRepair(deps, row.reportId, now);
    }
  } catch (error) {
    logError("payments.settle", error);
  }
}

/** Every live commitment, one at a time. One failure does not stop the rest. */
export async function settleAll(deps: PaymentDeps, now?: number) {
  const rows = await deps.db
    .select({
      reportId: schema.bankCommitments.reportId,
      checks: schema.bankCommitments.checks,
    })
    .from(schema.bankCommitments)
    .where(eq(schema.bankCommitments.reopened, false));
  const done = (check: BankCheck) =>
    check.payment === "contractor_confirmed" || check.work === "ended";
  const live = rows.filter((row) => !row.checks.every(done));
  let failed = 0;
  for (const row of live) {
    try {
      await settleRepair(deps, row.reportId, now);
    } catch (error) {
      failed += 1;
      logError("payments.clock", error);
    }
  }
  return { scanned: live.length, failed };
}
