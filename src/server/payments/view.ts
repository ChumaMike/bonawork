/** What each person may read about a repair's bank payments, and do next. */
import { and, asc, eq, inArray } from "drizzle-orm";

import type {
  BankCheck,
  BankCommitmentRow,
  BankPaymentState,
  BankWorkStage,
  ReportRow,
} from "../../../database/schema";
import { schema, type Db } from "../db";
import { requireEvidenceReader, type Standing } from "../evidence/case-evidence";
import { HttpError } from "../http";
import { requireReport } from "../reports/common";
import { findCommitment, transfersOf, type PaymentActor } from "./change";
import { verifyHistory } from "./history";
import { paymentMode, type PaymentMode } from "./mode";
import {
  checkNow,
  funderMayEnd,
  isLate,
  nextActor,
  receivedFor,
  type NextActor,
} from "./state";
import { loadOffer, proofOn, type Offer } from "./work";

const saidFinished = (report: Pick<ReportRow, "status">) =>
  report.status === "repair_claimed" || report.status === "verified";

const checksNow = (row: BankCommitmentRow, now: number) =>
  row.checks.map((c) => checkNow(c, row.payDays, now)) as [BankCheck, BankCheck];

export type CheckSummary = {
  state: BankPaymentState;
  work: BankWorkStage;
  /** How many times the contractor has asked for it. */
  claims: number;
  amountCents: number;
  /** What the contractor says has arrived. */
  receivedCents: number;
  deadline: string | null;
  objectUntil: string | null;
  payBy: string | null;
  late: boolean;
  next: NextActor | null;
};

export type RepairPayments = {
  committedAt: string;
  started: boolean;
  ended: boolean;
  totalCents: number;
  checks: [CheckSummary, CheckSummary];
};

/**
 * Where each repair's payments stand, for lists and reports. No entry when
 * nobody has committed. The caller decides who may see the amounts.
 */
export async function paymentsFor(
  db: Db,
  reportIds: string[],
  now = Date.now(),
): Promise<Map<string, RepairPayments>> {
  const out = new Map<string, RepairPayments>();
  if (reportIds.length === 0) return out;
  const rows = await db
    .select({ row: schema.bankCommitments, status: schema.reports.status })
    .from(schema.bankCommitments)
    .innerJoin(schema.reports, eq(schema.reports.id, schema.bankCommitments.reportId))
    .where(
      and(
        inArray(schema.bankCommitments.reportId, reportIds),
        eq(schema.bankCommitments.reopened, false),
      ),
    );
  if (rows.length === 0) return out;
  const transfers = await db
    .select()
    .from(schema.bankTransfers)
    .where(
      inArray(
        schema.bankTransfers.commitmentId,
        rows.map(({ row }) => row.id),
      ),
    );
  for (const { row, status } of rows) {
    const checks = checksNow(row, now);
    const mine = transfers.filter((t) => t.commitmentId === row.id);
    const one = (i: 0 | 1): CheckSummary => ({
      state: checks[i].payment,
      work: checks[i].work,
      claims: checks[i].claims,
      amountCents: row.amounts[i],
      receivedCents: receivedFor(mine, i),
      deadline: checks[i].deadline,
      objectUntil: checks[i].objectUntil,
      payBy: checks[i].payBy,
      late: isLate(checks[i], now),
      next: nextActor(row, checks, i, saidFinished({ status })),
    });
    out.set(row.reportId, {
      committedAt: row.createdAt,
      started: row.startedAt !== null,
      ended: row.endedAt !== null,
      totalCents: row.amounts[0] + row.amounts[1],
      checks: [one(0), one(1)],
    });
  }
  return out;
}

export type PaymentAction =
  | "ask"
  | "reject"
  | "sign"
  | "object"
  | "decide"
  | "sent"
  | "cannot_pay"
  | "received"
  | "not_received";

export type TransferView = {
  id: string;
  index: 0 | 1;
  amountCents: number;
  reference: string | null;
  sentOn: string | null;
  evidenceId: string | null;
  /** Null until the contractor answers; 0 when it did not arrive. */
  receivedCents: number | null;
  createdAt: string;
};

export type PaymentsView = {
  mode: PaymentMode;
  /** For everyone: a funder has committed by bank. Says nothing about who or how much. */
  committed: boolean;
  /** For a funder, while nobody has committed and the repair is ready. */
  offer: Offer | null;
  /** For the repair's own people. Null for everyone else. */
  commitment:
    | (RepairPayments & {
        feeCents: number;
        challengeSeconds: number;
        payDays: number;
        termsVersion: string;
        problems: [BankCheck["problem"], BankCheck["problem"]];
        /** Null for the reviewer, who has no business with bank records. */
        transfers: TransferView[] | null;
        /** The files on each check the reviewer signs for. */
        evidence: [string[], string[]];
        can: {
          start: boolean;
          end: "withdraw" | "stop" | null;
          checks: [PaymentAction[], PaymentAction[]];
        };
      })
    | null;
  history: {
    entries: {
      id: string;
      kind: string;
      check: 1 | 2 | null;
      at: string;
      by: string;
      text: string | null;
    }[];
    /** The latest hash. Noted down, it later shows if the record was rewritten. */
    code: string | null;
    intact: boolean;
  } | null;
};

const PRIVATE_KINDS = new Set(["sent", "cannot_pay", "received", "not_received"]);

/** Who the viewer is here, or null when they are not one of the repair's people. */
async function standingFor(db: Db, report: ReportRow, actor: PaymentActor | null) {
  if (!actor) return null;
  try {
    // A safety concern closes the report's words and problem photos, not the
    // money owed on work already under way. Nothing here shows either.
    return await requireEvidenceReader(db, report, actor, { checks: true });
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== "forbidden") throw error;
    return null;
  }
}

function allowed(
  row: BankCommitmentRow,
  checks: [BankCheck, BankCheck],
  index: 0 | 1,
  who: { standing: Standing; actor: PaymentActor; noPart: boolean; finished: boolean },
): PaymentAction[] {
  const { standing, actor } = who;
  const check = checks[index];
  const out: PaymentAction[] = [];
  const open = check.payment === "payment_due" || check.payment === "problem_reported";
  if (actor.id === row.contractorId && standing.seat === "contractor") {
    if (
      row.startedAt &&
      (check.work === "waiting" || check.work === "fix_needed") &&
      (index === 0 || checks[0].payment === "contractor_confirmed")
    ) {
      out.push("ask");
    }
    if (open || check.payment === "funder_says_sent") out.push("received");
    if (check.payment !== "committed") out.push("not_received");
  }
  if (actor.id === row.funderId && standing.seat === "funder" && open) {
    out.push("sent", "cannot_pay");
  }
  if (standing.seat === "reviewer" && check.work === "asked") {
    out.push("reject");
    if (index === 0 || who.finished) out.push("sign");
  }
  if (
    actor.role === "school_admin" &&
    standing.school &&
    check.payment === "committed" &&
    (check.work === "asked" || check.work === "signed")
  ) {
    out.push("object");
  }
  if (who.noPart && check.work === "objected") out.push("decide");
  return out;
}

/** The server checks every action again; `can` only says which buttons to show. */
export async function loadPayments(
  db: Db,
  input: { reportIdOrReference: string; actor: PaymentActor | null; now?: number },
): Promise<PaymentsView> {
  const now = input.now ?? Date.now();
  const { actor } = input;
  const report = await requireReport(db, input.reportIdOrReference);
  const mode = await paymentMode(db, report);
  const row = mode === "bank" ? await findCommitment(db, report.id) : null;
  const empty: PaymentsView = {
    mode,
    committed: row !== null && !row.endedAt,
    offer: null,
    commitment: null,
    history: null,
  };
  if (mode !== "bank" || !actor) return empty;
  const standing = await standingFor(db, report, actor);
  const offer = !row && actor.role === "buyer" && !actor.test;
  const view: PaymentsView = {
    ...empty,
    offer: offer ? await loadOffer(db, report) : null,
  };
  if (!standing) return view;

  const seesMoney =
    standing.school ||
    standing.seat === "funder" ||
    standing.seat === "contractor" ||
    Boolean(actor.operator);
  if (row) {
    const summary = (await paymentsFor(db, [report.id], now)).get(report.id)!;
    const checks = checksNow(row, now);
    const noPart = Boolean(actor.operator) && !standing.seat && !standing.school;
    const who = { standing, actor, noPart, finished: saidFinished(report) };
    const isFunder = actor.id === row.funderId && standing.seat === "funder";
    const isContractor = actor.id === row.contractorId && standing.seat === "contractor";
    const mayStop =
      (noPart &&
        checks.some((c) => c.payment === "committed") &&
        !checks.some((c) => c.work === "objected")) ||
      (isFunder && funderMayEnd({ checks }, now) !== null);
    const [first, second] = await Promise.all([
      proofOn(db, report.id, 0),
      proofOn(db, report.id, 1),
    ]);
    view.commitment = {
      ...summary,
      feeCents: row.feeCents,
      challengeSeconds: row.challengeSeconds,
      payDays: row.payDays,
      termsVersion: row.termsVersion,
      problems: [checks[0].problem, checks[1].problem],
      transfers: seesMoney
        ? (await transfersOf(db, row.id)).map((t) => ({
            id: t.id,
            index: t.index as 0 | 1,
            amountCents: t.amountCents,
            reference: t.reference,
            sentOn: t.sentOn,
            evidenceId: t.evidenceId,
            receivedCents: t.receivedCents,
            createdAt: t.createdAt,
          }))
        : null,
      evidence: [first.digests, second.digests],
      can: {
        start: isContractor && !row.startedAt && !row.endedAt,
        end: row.endedAt
          ? null
          : !row.startedAt
            ? isFunder || isContractor || noPart
              ? "withdraw"
              : null
            : mayStop
              ? "stop"
              : null,
        checks: [allowed(row, checks, 0, who), allowed(row, checks, 1, who)],
      },
    };
  }

  const events = await db
    .select({
      event: schema.bankPaymentEvents,
      text: schema.bankNotes.text,
      label: schema.users.publicLabel,
    })
    .from(schema.bankPaymentEvents)
    .leftJoin(schema.bankNotes, eq(schema.bankNotes.eventId, schema.bankPaymentEvents.id))
    .leftJoin(schema.users, eq(schema.users.id, schema.bankPaymentEvents.actorId))
    .where(eq(schema.bankPaymentEvents.reportId, report.id))
    .orderBy(asc(schema.bankPaymentEvents.seq));
  if (events.length > 0) {
    view.history = {
      entries: events
        .filter(({ event }) => seesMoney || !PRIVATE_KINDS.has(event.kind))
        .map(({ event, text, label }) => ({
          id: event.id,
          kind: event.kind,
          check: event.index === null ? null : ((event.index + 1) as 1 | 2),
          at: event.at,
          by: label ?? "BonaWork",
          // A signed checklist is stored as data, not as something to read here.
          text: event.kind === "signed" ? null : text,
        })),
      code: events.at(-1)?.event.hash ?? null,
      intact: verifyHistory(events.map(({ event }) => event)) === null,
    };
  }
  return view;
}
