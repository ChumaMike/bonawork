/**
 * The commitment and the checks: commit, start, end, ask, reject, sign,
 * object, decide. The payments themselves are in money.ts. The rules are in
 * docs/PAYMENTS.md.
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import type { ReviewRecord } from "@/features/agent/contracts";
import { canonicalJson } from "@/shared/commitment";

import type { BankCheck, BankCommitmentRow, ReportRow } from "../../../database/schema";
import { requireApproved } from "../auth/accounts";
import { schema, type Db } from "../db";
import { reviewHashForCheck } from "../escrow/cases";
import { requireNoPart } from "../escrow/exceptions";
import {
  clearCaseParty,
  findCaseParty,
  requireCaseParty,
  requireCaseSchool,
  requireSchoolSaidFinished,
  takeSeat,
} from "../escrow/parties";
import { DEFAULT_CHECK_DAYS, readPilotTimings } from "../escrow/timings";
import { HttpError } from "../http";
import type { Actor } from "../reports/common";
import { isSafetyConcern, moderationOf } from "../reports/publication";
import {
  change,
  openObjection,
  publicLine,
  record,
  saveChecks,
  tell,
  type Change,
  type PaymentActor,
  type PaymentDeps,
} from "./change";
import { sha256 } from "./history";
import { feeBps, feeCents, payDays, paymentMode } from "./mode";
import {
  FAIR_DAYS,
  addDays,
  funderMayEnd,
  iso,
  later,
  newCheck,
  type CheckIndex,
} from "./state";

/** Change this when the words a funder or contractor accepts change. */
export const TERMS_VERSION = "2026-12-07";

export type Base = {
  reportIdOrReference: string;
  actor: PaymentActor;
  requestId: string;
  now?: number;
};
export type OnCheck = Base & { index: CheckIndex };

export const name = (index: number) => `Check ${index + 1}`;

// ------------------------------------------------------------------- offer

export type Offer = {
  /** Whole cents: [Check 1, Check 2]. */
  amounts: [number, number];
  totalCents: number;
  feeCents: number;
  feeBps: number;
  checkDays: [number, number];
  challengeSeconds: number;
  payDays: number;
  termsVersion: string;
  /** The contractor's public label. */
  contractor: string;
  /** Sent back when committing, so a changed offer is refused. */
  offerHash: string;
};

/** What a funder would commit to, or null while the repair is not ready. */
export async function loadOffer(db: Db, report: ReportRow): Promise<Offer | null> {
  if (report.status === "rejected") return null;
  if (isSafetyConcern((await moderationOf(db, [report.id])).get(report.id))) return null;
  const [budget] = await db
    .select()
    .from(schema.repairBudgets)
    .where(eq(schema.repairBudgets.reportId, report.id))
    .limit(1);
  const seat = await findCaseParty(db, report.id, "contractor");
  if (!budget || !seat) return null;
  const [contractor] = await db
    .select({ label: schema.users.publicLabel })
    .from(schema.users)
    .where(eq(schema.users.id, seat.userId))
    .limit(1);
  const bps = feeBps();
  const total = budget.materialsCents + budget.completionCents;
  const terms = {
    amounts: [budget.materialsCents, budget.completionCents] as [number, number],
    totalCents: total,
    feeBps: bps,
    feeCents: feeCents(total, bps),
    checkDays: [
      budget.check1Days ?? DEFAULT_CHECK_DAYS.check1Days,
      budget.check2Days ?? DEFAULT_CHECK_DAYS.check2Days,
    ] as [number, number],
    challengeSeconds: readPilotTimings().challengeSeconds,
    payDays: payDays(),
    termsVersion: TERMS_VERSION,
  };
  const offerHash = sha256(
    canonicalJson({
      ...terms,
      reportId: report.id,
      contractorId: seat.userId,
      lines: budget.lines,
    }),
  );
  return { ...terms, contractor: contractor?.label ?? "", offerHash };
}

// ------------------------------------------------------------------- people

export function need(row: BankCommitmentRow | null): BankCommitmentRow {
  if (!row) {
    throw new HttpError("conflict", "No funder has committed to this repair yet.");
  }
  return row;
}

/** The funder or contractor named in the commitment, approved and still seated. */
export async function requireNamed(
  c: Change,
  row: BankCommitmentRow,
  role: "funder" | "contractor",
  actor: Actor,
): Promise<void> {
  await requireCaseParty(c.tx, {
    reportIdOrReference: c.report.id,
    role,
    actor,
    whenOpen: "refuse",
  });
  if (actor.id !== (role === "funder" ? row.funderId : row.contractorId)) {
    throw new HttpError(
      "forbidden",
      `Only the ${role} named in the commitment can do this.`,
    );
  }
}

async function requireReviewer(c: Change, actor: Actor): Promise<void> {
  await requireCaseParty(c.tx, {
    reportIdOrReference: c.report.id,
    role: "reviewer",
    actor,
    whenOpen: "refuse",
  });
}

// ------------------------------------------------------- commit, start, end

/** The funder accepts the terms. Nothing is locked and no money moves. */
export const commit = (
  deps: PaymentDeps,
  input: Base & { offerHash: string; understood: true },
) =>
  change(deps, { ...input, kind: "committed" }, async (c, row) => {
    await requireCaseParty(c.tx, {
      reportIdOrReference: c.report.id,
      role: "funder",
      actor: input.actor,
      whenOpen: "pass",
    });
    if ((await paymentMode(c.tx, c.report)) !== "bank") {
      throw new HttpError(
        "conflict",
        "This repair uses the test escrow, not bank payments.",
      );
    }
    if (row) {
      throw new HttpError("conflict", "A funder has already committed to this repair.");
    }
    const offer = await loadOffer(c.tx, c.report);
    const contractor = await findCaseParty(c.tx, c.report.id, "contractor");
    if (!offer || !contractor) {
      throw new HttpError(
        "conflict",
        "The school has not named a contractor and confirmed the prices yet.",
      );
    }
    if (offer.offerHash !== input.offerHash) {
      throw new HttpError(
        "conflict",
        "The job, price or terms changed while you were reading. Read them again first.",
      );
    }
    if (offer.amounts.some((a) => !Number.isSafeInteger(a) || a <= 0)) {
      throw new HttpError("conflict", "Both checks need an amount above R0.");
    }
    await requireApproved(c.tx, contractor.userId);
    await takeSeat(c.tx, {
      reportIdOrReference: c.report.id,
      role: "funder",
      actor: input.actor,
    });
    const made: BankCommitmentRow = {
      id: randomUUID(),
      reportId: c.report.id,
      funderId: input.actor.id,
      contractorId: contractor.userId,
      amounts: offer.amounts,
      feeBps: offer.feeBps,
      feeCents: offer.feeCents,
      challengeSeconds: offer.challengeSeconds,
      payDays: offer.payDays,
      checkDays: offer.checkDays,
      termsVersion: offer.termsVersion,
      offerHash: offer.offerHash,
      checks: [newCheck(), newCheck()],
      startedAt: null,
      endedAt: null,
      reopened: false,
      createdAt: iso(c.now),
    };
    await c.tx.insert(schema.bankCommitments).values(made);
    const event = await record(c, made, {
      kind: "committed",
      actorId: input.actor.id,
      requestId: input.requestId,
      payload: {
        amounts: made.amounts,
        feeCents: made.feeCents,
        contractorId: made.contractorId,
        offerHash: made.offerHash,
        termsVersion: made.termsVersion,
      },
    });
    tell(c, made, event, "committed");
    await publicLine(
      c,
      input.actor,
      "A funder committed to pay the contractor directly. No money is held.",
    );
  });

/** The contractor has read that the funder could fail to pay, and starts. */
export const start = (deps: PaymentDeps, input: Base & { understood: true }) =>
  change(deps, { ...input, kind: "started" }, async (c, found) => {
    const row = need(found);
    await requireNamed(c, row, "contractor", input.actor);
    if (row.startedAt) {
      throw new HttpError("conflict", "You already said you are starting.");
    }
    row.startedAt = iso(c.now);
    for (const i of [0, 1] as const) {
      row.checks[i] = { ...row.checks[i], deadline: addDays(c.now, row.checkDays[i]) };
    }
    await saveChecks(c, row);
    const event = await record(c, row, {
      kind: "started",
      actorId: input.actor.id,
      requestId: input.requestId,
      payload: { termsVersion: row.termsVersion },
    });
    tell(c, row, event, "started");
    await publicLine(
      c,
      input.actor,
      "The contractor accepted the terms and is starting.",
    );
  });

/** Ends every check from this one on that is not due yet. */
function endFrom(row: BankCommitmentRow, from: CheckIndex, now: number): number[] {
  const ended: number[] = [];
  for (const i of [0, 1] as const) {
    const check = row.checks[i];
    if (i < from || check.payment !== "committed" || check.work === "ended") continue;
    row.checks[i] = { ...check, work: "ended" };
    ended.push(i);
  }
  row.endedAt = iso(now);
  return ended;
}

/** Before work starts it opens the repair again; afterwards it stops what is left. */
export const end = (deps: PaymentDeps, input: Base & { note: string }) =>
  change(deps, { ...input, kind: "ended" }, async (c, found) => {
    const row = need(found);
    const { actor } = input;
    if (actor.operator) await requireNoPart(c.tx, c.report, actor);
    else if (actor.id === row.funderId) await requireNamed(c, row, "funder", actor);
    else if (actor.id === row.contractorId) {
      await requireNamed(c, row, "contractor", actor);
    } else {
      throw new HttpError(
        "forbidden",
        "Only the funder, the contractor or BonaWork can end this commitment.",
      );
    }
    if (row.endedAt) throw new HttpError("conflict", "This has already ended.");

    const beforeWork = row.startedAt === null;
    let from: CheckIndex = 0;
    if (!beforeWork && actor.operator) {
      if (row.checks.some((check) => check.work === "objected")) {
        throw new HttpError("conflict", "Decide the school's objection first.");
      }
      const open = row.checks.findIndex((check) => check.payment === "committed");
      if (open === -1) {
        throw new HttpError(
          "conflict",
          "Both payments are already due or made. Nothing can be ended.",
        );
      }
      from = open as CheckIndex;
    } else if (!beforeWork) {
      const late = actor.id === row.funderId ? funderMayEnd(row, c.now) : null;
      if (late === null) {
        throw new HttpError(
          "conflict",
          "Work has started, so you cannot withdraw now. If the repair has to stop, contact BonaWork.",
        );
      }
      from = late;
    }

    const ended = endFrom(row, from, c.now);
    await saveChecks(c, row);
    if (beforeWork) {
      await c.tx
        .update(schema.bankCommitments)
        .set({ reopened: true })
        .where(eq(schema.bankCommitments.id, row.id));
      await clearCaseParty(c.tx, c.report.id, "funder");
    }
    const event = await record(c, row, {
      kind: "ended",
      index: beforeWork ? null : from,
      actorId: actor.id,
      requestId: input.requestId,
      text: input.note,
      payload: { checks: ended, beforeWork },
    });
    tell(c, row, event, beforeWork ? "withdrawn" : "ended", from);
    await publicLine(
      c,
      actor,
      beforeWork
        ? "The commitment ended before work started. The repair can be funded again."
        : ended.length === 2
          ? "The repair was stopped."
          : `${name(from)} was stopped.`,
    );
  });

// --------------------------------------------------------------- the checks

/** The files on a check, without payment documents. */
export async function proofOn(db: Db, reportId: string, index: CheckIndex) {
  const rows = await db
    .select({
      digest: schema.evidenceCommitments.digest,
      document: schema.evidenceCommitments.document,
      uploadedBy: schema.evidenceCommitments.uploadedBy,
    })
    .from(schema.evidenceCommitments)
    .where(
      and(
        eq(schema.evidenceCommitments.reportId, reportId),
        eq(schema.evidenceCommitments.milestone, index),
      ),
    );
  const files = rows.filter((r) => r.document !== "payment_document");
  return { files, digests: files.map((r) => r.digest).sort() };
}

export const ask = (deps: PaymentDeps, input: OnCheck & { note: string }) =>
  change(deps, { ...input, kind: "asked" }, async (c, found) => {
    const row = need(found);
    const { index } = input;
    await requireNamed(c, row, "contractor", input.actor);
    if (!row.startedAt) {
      throw new HttpError("conflict", "Read the terms and say you are starting first.");
    }
    const check = row.checks[index];
    if (check.work !== "waiting" && check.work !== "fix_needed") {
      throw new HttpError(
        "conflict",
        check.work === "ended"
          ? `${name(index)} was stopped.`
          : `${name(index)} was already asked for.`,
      );
    }
    if (index === 1 && row.checks[0].payment !== "contractor_confirmed") {
      throw new HttpError(
        "conflict",
        "Check 2 opens once you have confirmed the Check 1 money arrived.",
      );
    }
    const { files, digests } = await proofOn(c.tx, c.report.id, index);
    if (!files.some((r) => r.uploadedBy === input.actor.id)) {
      throw new HttpError(
        "conflict",
        `Add at least one photo or document for ${name(index)} first.`,
      );
    }
    row.checks[index] = { ...check, work: "asked", claims: check.claims + 1 };
    await saveChecks(c, row);
    const event = await record(c, row, {
      kind: "asked",
      index,
      actorId: input.actor.id,
      requestId: input.requestId,
      text: input.note,
      payload: { evidence: digests },
    });
    tell(c, row, event, "asked", index, check.claims > 0);
    await publicLine(c, input.actor, `The contractor asked for ${name(index)}.`);
  });

function requireAsked(check: BankCheck, index: CheckIndex): void {
  if (check.work === "asked") return;
  throw new HttpError(
    "conflict",
    check.work === "objected"
      ? `The school objected to ${name(index)}. BonaWork decides first.`
      : check.work === "fix_needed"
        ? `You marked ${name(index)} as not approved. The contractor has to ask for it again.`
        : `${name(index)} is not waiting for your review.`,
  );
}

export const reject = (deps: PaymentDeps, input: OnCheck & { note: string }) =>
  change(deps, { ...input, kind: "rejected" }, async (c, found) => {
    const row = need(found);
    const { index } = input;
    await requireReviewer(c, input.actor);
    const check = row.checks[index];
    requireAsked(check, index);
    row.checks[index] = {
      ...check,
      work: "fix_needed",
      // A slow visit must not use up the contractor's time to put it right.
      deadline: later(check.deadline, addDays(c.now, FAIR_DAYS)),
    };
    await saveChecks(c, row);
    await c.tx.insert(schema.checkRejections).values({
      id: randomUUID(),
      reportId: c.report.id,
      index,
      reviewerId: input.actor.id,
      reasons: input.note,
      claimCount: check.claims,
      createdAt: iso(c.now),
    });
    const event = await record(c, row, {
      kind: "rejected",
      index,
      actorId: input.actor.id,
      requestId: input.requestId,
      text: input.note,
    });
    tell(c, row, event, "rejected", index);
    await publicLine(
      c,
      input.actor,
      `The reviewer did not approve ${name(index)} yet. The contractor was told what to put right.`,
    );
  });

/** The reviewer signs the finished checklist together with the files they saw. */
export const sign = (
  deps: PaymentDeps,
  input: OnCheck & { review: ReviewRecord; evidence: string[] },
) =>
  change(deps, { ...input, kind: "signed" }, async (c, found) => {
    const row = need(found);
    const { index } = input;
    await requireReviewer(c, input.actor);
    const check = row.checks[index];
    requireAsked(check, index);
    await requireSchoolSaidFinished(c.tx, { reportIdOrReference: c.report.id, index });
    const reviewHash = Buffer.from(
      await reviewHashForCheck(c.report, index, input.review),
    ).toString("hex");
    const { digests } = await proofOn(c.tx, c.report.id, index);
    if (canonicalJson([...input.evidence].sort()) !== canonicalJson(digests)) {
      throw new HttpError(
        "conflict",
        `The files on ${name(index)} changed while you were checking. Look at them again, then sign.`,
      );
    }
    row.checks[index] = {
      ...check,
      work: "signed",
      signedBy: input.actor.id,
      signedAt: iso(c.now),
      objectUntil: iso(c.now + row.challengeSeconds * 1000),
    };
    await saveChecks(c, row);
    const event = await record(c, row, {
      kind: "signed",
      index,
      actorId: input.actor.id,
      requestId: input.requestId,
      text: canonicalJson(input.review),
      payload: {
        reviewHash,
        evidence: digests,
        signedHash: sha256(canonicalJson({ reviewHash, evidence: digests })),
      },
    });
    tell(c, row, event, "signed", index);
    await publicLine(
      c,
      input.actor,
      `The reviewer signed ${name(index)}. The school can still object.`,
    );
  });

export const object = (deps: PaymentDeps, input: OnCheck & { note: string }) =>
  change(deps, { ...input, kind: "objected" }, async (c, found) => {
    const { index } = input;
    await requireCaseSchool(c.tx, {
      reportIdOrReference: c.report.id,
      actor: input.actor,
    });
    const row = need(found);
    const check = row.checks[index];
    if (check.work === "objected") {
      throw new HttpError("conflict", `There is already an objection to ${name(index)}.`);
    }
    if (check.payment !== "committed") {
      throw new HttpError(
        "conflict",
        `The time to object to ${name(index)} has ended. If something is wrong, contact BonaWork.`,
      );
    }
    if (check.work !== "asked" && check.work !== "signed") {
      throw new HttpError(
        "conflict",
        `There is nothing to object to: ${name(index)} is not being checked.`,
      );
    }
    row.checks[index] = {
      ...check,
      work: "objected",
      signedBy: null,
      signedAt: null,
      objectUntil: null,
      reminded: check.reminded.filter((r) => r !== "undecided"),
    };
    await saveChecks(c, row);
    const event = await record(c, row, {
      kind: "objected",
      index,
      actorId: input.actor.id,
      requestId: input.requestId,
      text: input.note,
    });
    await c.tx.insert(schema.repairDisputes).values({
      id: randomUUID(),
      reportId: c.report.id,
      index,
      openedBy: input.actor.id,
      reason: input.note,
      reasonHash: String(event.payload.textHash),
      openedAt: iso(c.now),
      // No Solana transaction in bank mode: the record's entry stands in.
      openSignature: `bank:${event.hash}`,
      status: "open",
    });
    tell(c, row, event, "objected", index);
    await publicLine(
      c,
      input.actor,
      `The school objected to ${name(index)}. Nothing is due for it until BonaWork decides.`,
    );
  });

/** An operator with no part decides. Neither outcome can make a payment due. */
export const decide = (
  deps: PaymentDeps,
  input: OnCheck & { outcome: "recheck" | "not_owed"; note: string },
) =>
  change(deps, { ...input, kind: "decided" }, async (c, found) => {
    if (!input.actor.operator) {
      throw new HttpError(
        "forbidden",
        "Only a BonaWork operator can decide an objection.",
      );
    }
    await requireNoPart(c.tx, c.report, input.actor);
    const row = need(found);
    const { index, outcome } = input;
    const open = await openObjection(c.tx, c.report.id, index);
    if (!open || row.checks[index].work !== "objected") {
      throw new HttpError("conflict", `There is no open objection to ${name(index)}.`);
    }
    if (outcome === "recheck") {
      row.checks[index] = { ...row.checks[index], work: "asked" };
    } else {
      endFrom(row, index, c.now);
    }
    await saveChecks(c, row);
    const event = await record(c, row, {
      kind: "decided",
      index,
      actorId: input.actor.id,
      requestId: input.requestId,
      text: input.note,
      payload: { outcome },
    });
    await c.tx
      .update(schema.repairDisputes)
      .set({
        // "refunded" is the stored name for a check that will not be paid.
        status: outcome === "recheck" ? "recheck" : "refunded",
        decidedBy: input.actor.id,
        decision: input.note,
        decisionHash: String(event.payload.textHash),
        decidedAt: iso(c.now),
        decideSignature: `bank:${event.hash}`,
      })
      .where(eq(schema.repairDisputes.id, open.id));
    tell(c, row, event, outcome, index);
    await publicLine(
      c,
      input.actor,
      outcome === "recheck"
        ? `BonaWork decided the objection to ${name(index)}: the reviewer checks it again.`
        : `BonaWork decided the objection to ${name(index)}: it will not be paid.`,
    );
  });
