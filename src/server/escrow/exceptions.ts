/**
 * What happens when a repair does not go to plan.
 *
 *   - A funder starts and never sends the money: once the funding deadline has
 *     passed the escrow is cancelled and the repair can be funded again.
 *   - The reviewer is not satisfied: they record what must be put right. The
 *     contractor fixes it and asks for the check again, before that check's
 *     deadline. Nothing is signed in between.
 *   - The school objects to a signed check during the waiting time: the check
 *     is frozen on Solana and no money can be released.
 *   - An operator who has no part in the repair decides the objection: the
 *     check goes back to the funder, or back to the reviewer for a fresh look.
 *     The Solana program does not let this decision release money.
 *
 * Missed deadlines and undecided objections are refunded by the program's own
 * rules (`refund_expired`, run by the keeper), not here.
 *
 * The words of an objection, a decision or a rejection are private to the
 * repair's people. Only their SHA-256 goes on chain, and the public record
 * says that the step happened, not what was said.
 */
import { createHash, randomUUID } from "node:crypto";

import { address } from "@solana/kit";
import { and, asc, eq } from "drizzle-orm";

import type { Bytes32 } from "@/solana";

import type {
  CasePartyRole,
  EscrowCaseRow,
  EscrowTxRecord,
  ReportRow,
} from "../../../database/schema";
import { schema, type Db } from "../db";
import { requireEvidenceReader } from "../evidence/case-evidence";
import { HttpError } from "../http";
import {
  appendEvent,
  requireReport,
  requireSameWorld,
  touch,
  type Actor,
} from "../reports/common";
import type { SentStep, TrancheIndex } from "../solana";
import { loadSigners } from "../solana/keys";
import { findEscrowCase, recordTx as sharedRecordTx, type EscrowDeps } from "./cases";
import { checkStates, rejectionMarks, stageOf } from "./mine";
import { findCaseParty, requireCaseParty, requireCaseSchool } from "./parties";
import { logError } from "../usage/log";

type Source = Record<string, string | undefined>;

/**
 * After a dispute is sent back, the reviewer has until the check's own
 * deadline, or this long if that is sooner than it (default 7 days).
 *   BONAWORK_PILOT_RECHECK_SECONDS
 */
export function recheckSeconds(source: Source = process.env): number {
  const n = Number(source.BONAWORK_PILOT_RECHECK_SECONDS ?? "");
  return Number.isInteger(n) && n >= 60 ? n : 7 * 86_400;
}

const sha = (text: string): Bytes32 =>
  Uint8Array.from(createHash("sha256").update(text).digest());
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const nowIso = () => new Date().toISOString();
const checkName = (index: number) => `Check ${index + 1}`;

async function requireEscrow(db: Db, reportIdOrReference: string) {
  const report = await requireReport(db, reportIdOrReference);
  const row = await findEscrowCase(db, report.id);
  if (!row) throw new HttpError("not_found", "No money has been locked for this repair.");
  return { report, row };
}

const recordTx = (
  db: Db,
  row: EscrowCaseRow,
  step: EscrowTxRecord["step"],
  sent: { signature: string },
  index?: TrancheIndex,
) => sharedRecordTx(db, row.id, step, sent, index);

/** A line in the repair's public history: that something happened, never what was said. */
async function publicNote(db: Db, report: ReportRow, actor: Actor, note: string) {
  const at = nowIso();
  await appendEvent(db, {
    reportId: report.id,
    type: "status_changed",
    actor,
    actorRole: actor.role,
    occurredAt: at,
    note,
  });
  await touch(db, report.id, at);
}

async function stageNow(db: Db, report: ReportRow, row: EscrowCaseRow) {
  const marks = await rejectionMarks(db, [report.id]);
  return stageOf(report, null, row, marks.get(report.id) ?? []);
}

// ------------------------------------------------------- abandoned funding

/**
 * Cancels an escrow that was started and never funded, once its funding
 * deadline has passed, so the repair can be funded again. The program returns
 * anything that did reach the vault to the funder who sent it. Asked for by
 * the repair's school, the funder who started it, or an operator.
 */
export async function cancelUnfundedCase(
  deps: EscrowDeps,
  input: { reportIdOrReference: string; actor: Actor & { operator?: boolean } },
): Promise<SentStep> {
  const { report, row } = await requireEscrow(deps.db, input.reportIdOrReference);
  await requireSameWorld(deps.db, report, input.actor);
  const funderSeat = await findCaseParty(deps.db, report.id, "funder");
  const allowed =
    Boolean(input.actor.operator) ||
    (input.actor.role === "school_admin" &&
      input.actor.institutionId === report.institutionId) ||
    (funderSeat !== null && funderSeat.userId === input.actor.id);
  if (!allowed) {
    throw new HttpError(
      "forbidden",
      "Only this repair's school, the funder who started, or BonaWork can cancel it.",
    );
  }
  if (checkStates(row).activated) {
    throw new HttpError(
      "conflict",
      "The money is already locked. There is nothing to cancel.",
    );
  }
  // The program refuses this until the funding deadline has passed.
  const sent = await deps.service.cancelUnfunded(address(row.escrowAddress));
  const at = nowIso();
  await deps.db.transaction(async (tx) => {
    await tx.insert(schema.cancelledEscrows).values({
      id: randomUUID(),
      reportId: report.id,
      escrowAddress: row.escrowAddress,
      vaultAddress: row.vaultAddress,
      funderAddress: row.funderAddress,
      funderUserId: funderSeat?.userId ?? null,
      transactions: row.transactions,
      cancelSignature: sent.signature,
      startedAt: row.createdAt,
      cancelledAt: at,
    });
    await tx.delete(schema.escrowCases).where(eq(schema.escrowCases.id, row.id));
    // The seat opens again for whoever funds the repair next.
    await tx
      .delete(schema.caseParties)
      .where(
        and(
          eq(schema.caseParties.reportId, report.id),
          eq(schema.caseParties.role, "funder"),
        ),
      );
  });
  await publicNote(
    deps.db,
    report,
    input.actor,
    "The funding that was started was not completed in time and was cancelled. The repair can be funded again.",
  );
  return sent;
}

// ---------------------------------------------------------------- rejection

/**
 * The assigned reviewer records that a check is not approved yet, and what
 * must be put right. Nothing is signed. The contractor then asks for the
 * check again.
 */
export async function rejectCheck(
  db: Db,
  input: {
    reportIdOrReference: string;
    index: TrancheIndex;
    actor: Actor;
    reasons: string;
  },
): Promise<void> {
  const { report, row } = await requireEscrow(db, input.reportIdOrReference);
  await requireCaseParty(db, {
    reportIdOrReference: report.id,
    role: "reviewer",
    actor: input.actor,
    whenOpen: "take_on_sample",
  });
  const { stage, check } = await stageNow(db, report, row);
  if (stage !== "needs_check" || check !== input.index + 1) {
    throw new HttpError(
      "conflict",
      stage === "needs_fix" && check === input.index + 1
        ? "You already said this check is not approved. The contractor has to ask for it again."
        : `${checkName(input.index)} is not waiting for your review.`,
    );
  }
  await db.insert(schema.checkRejections).values({
    id: randomUUID(),
    reportId: report.id,
    index: input.index,
    reviewerId: input.actor.id,
    reasons: input.reasons,
    claimCount: checkStates(row).checks[input.index].claims,
    createdAt: nowIso(),
  });
  await publicNote(
    db,
    report,
    input.actor,
    `The reviewer did not approve ${checkName(input.index)} yet. The contractor was told what to put right.`,
  );
}

/** Refuses a sign-off on a check the reviewer has said is not approved. */
export async function requireNotRejected(
  db: Db,
  input: { reportIdOrReference: string; index: TrancheIndex },
): Promise<void> {
  const report = await requireReport(db, input.reportIdOrReference);
  const row = await findEscrowCase(db, report.id);
  if (!row) return;
  const { stage, check } = await stageNow(db, report, row);
  if (stage === "needs_fix" && check === input.index + 1) {
    throw new HttpError(
      "conflict",
      `${checkName(input.index)} was marked as not approved. The contractor has to ask for it again before it can be signed.`,
    );
  }
}

// ------------------------------------------------------------------ dispute

async function schoolKey(row: EscrowCaseRow) {
  const { demoSchool } = await loadSigners(["demoSchool"]);
  if (!demoSchool || demoSchool.address !== row.schoolAddress) {
    throw new HttpError(
      "conflict",
      "This escrow's school holds no key on this server, so an objection cannot be recorded on Solana here.",
    );
  }
  return demoSchool;
}

async function openDisputeRow(db: Db, reportId: string, index: number) {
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

/**
 * The repair's school objects to a check the reviewer has signed, before the
 * waiting time ends. The check is frozen on Solana: it cannot be released
 * until an operator decides, and if nobody decides in time it goes back to
 * the funder.
 */
export async function openCaseDispute(
  deps: EscrowDeps,
  input: {
    reportIdOrReference: string;
    index: TrancheIndex;
    actor: Actor;
    reason: string;
  },
): Promise<{ id: string; sent: SentStep }> {
  const { report, row } = await requireEscrow(deps.db, input.reportIdOrReference);
  await requireCaseSchool(deps.db, {
    reportIdOrReference: report.id,
    actor: input.actor,
  });
  await requireSameWorld(deps.db, report, input.actor);
  const { checks } = checkStates(row);
  if (checks[input.index].state !== "verified") {
    throw new HttpError(
      "conflict",
      checks[input.index].state === "disputed"
        ? `There is already an objection to ${checkName(input.index)}.`
        : `You can object to ${checkName(input.index)} only after the reviewer has signed it and before its money is released.`,
    );
  }
  const school = await schoolKey(row);
  const id = randomUUID();
  const reasonHash = sha(
    JSON.stringify({
      dispute: id,
      reportId: report.id,
      index: input.index,
      reason: input.reason,
    }),
  );
  // The program refuses this once the waiting time has ended.
  const sent = await deps.service.openDispute({
    escrow: address(row.escrowAddress),
    index: input.index,
    reasonHash,
    school,
  });
  await recordTx(deps.db, row, "dispute", sent, input.index);
  await deps.db.insert(schema.repairDisputes).values({
    id,
    reportId: report.id,
    index: input.index,
    openedBy: input.actor.id,
    reason: input.reason,
    reasonHash: hex(reasonHash),
    openedAt: nowIso(),
    openSignature: sent.signature,
    status: "open",
  });
  await publicNote(
    deps.db,
    report,
    input.actor,
    `The school objected to ${checkName(input.index)}. Its money is frozen until BonaWork decides.`,
  );
  return { id, sent };
}

/** Refuses an operator who is seated on the repair or attached to its school. */
export async function requireNoPart(
  db: Db,
  report: ReportRow,
  actor: Actor,
): Promise<void> {
  for (const role of ["funder", "contractor", "reviewer"] as CasePartyRole[]) {
    const seat = await findCaseParty(db, report.id, role);
    if (seat?.userId === actor.id) {
      throw new HttpError(
        "forbidden",
        "You have a part in this repair, so you cannot decide it.",
      );
    }
  }
  if (actor.institutionId && actor.institutionId === report.institutionId) {
    throw new HttpError(
      "forbidden",
      "You are attached to this repair's school, so you cannot decide it.",
    );
  }
}

/**
 * An operator with no part in the repair decides an objection: `refund`
 * returns that check's money to the funder; `recheck` sends the check back to
 * the reviewer for a fresh look. Neither can release money.
 */
export async function decideCaseDispute(
  deps: EscrowDeps,
  input: {
    reportIdOrReference: string;
    index: TrancheIndex;
    actor: Actor & { operator: boolean };
    outcome: "refund" | "recheck";
    decision: string;
  },
): Promise<SentStep> {
  if (!input.actor.operator) {
    throw new HttpError("forbidden", "Only a BonaWork operator can decide an objection.");
  }
  const { report, row } = await requireEscrow(deps.db, input.reportIdOrReference);
  await requireSameWorld(deps.db, report, input.actor);
  await requireNoPart(deps.db, report, input.actor);
  const dispute = await openDisputeRow(deps.db, report.id, input.index);
  if (!dispute || checkStates(row).checks[input.index].state !== "disputed") {
    throw new HttpError(
      "conflict",
      `There is no open objection to ${checkName(input.index)}.`,
    );
  }
  const escrow = address(row.escrowAddress);
  const decisionHash = sha(
    JSON.stringify({
      dispute: dispute.id,
      outcome: input.outcome,
      decision: input.decision,
    }),
  );
  let newVerificationDeadline: bigint | undefined;
  if (input.outcome === "recheck") {
    // The reviewer keeps the check's own deadline, or gets the recheck time if
    // that deadline is too close or already past.
    const onChain = await deps.service.getCaseOnChain(escrow);
    const current = onChain.tranches[input.index].account.verificationDeadline;
    const floor = BigInt(Math.floor(Date.now() / 1000) + recheckSeconds());
    newVerificationDeadline = current > floor ? current : floor;
  }
  const sent = await deps.service.resolveDispute({
    escrow,
    index: input.index,
    outcome: input.outcome,
    resolutionHash: decisionHash,
    newVerificationDeadline,
  });
  await recordTx(
    deps.db,
    row,
    input.outcome === "refund" ? "resolve_refund" : "resolve_recheck",
    sent,
    input.index,
  );
  await deps.db
    .update(schema.repairDisputes)
    .set({
      status: input.outcome === "refund" ? "refunded" : "recheck",
      decidedBy: input.actor.id,
      decision: input.decision,
      decisionHash: hex(decisionHash),
      decidedAt: nowIso(),
      decideSignature: sent.signature,
    })
    .where(eq(schema.repairDisputes.id, dispute.id));
  await publicNote(
    deps.db,
    report,
    input.actor,
    input.outcome === "refund"
      ? `BonaWork decided the objection to ${checkName(input.index)}: its money went back to the funder.`
      : `BonaWork decided the objection to ${checkName(input.index)}: it goes back to the reviewer for a fresh look.`,
  );
  // With Check 1 back with the funder the job cannot go on, so Check 2
  // follows. If that does not go through now, the keeper returns it later.
  if (input.outcome === "refund" && input.index === 0) {
    try {
      const second = await deps.service.refundExpired(escrow, 1);
      await recordTx(deps.db, row, "refund", second, 1);
    } catch (error) {
      logError("disputes.refund_second", error);
    }
  }
  return sent;
}

// ------------------------------------------------------------------ history

export type ExceptionEntry =
  | {
      kind: "rejection";
      id: string;
      check: 1 | 2;
      at: string;
      by: string;
      text: string;
      /** True once the contractor has asked for the check again. */
      answered: boolean;
    }
  | {
      kind: "dispute";
      id: string;
      check: 1 | 2;
      at: string;
      by: string;
      text: string;
      status: "open" | "refunded" | "recheck" | "timed_out";
      decidedAt: string | null;
      decision: string | null;
    }
  | { kind: "cancelled_funding"; id: string; at: string };

export type RepairExceptions = {
  entries: ExceptionEntry[];
  /** What the caller may do right now. The server checks again on each action. */
  can: {
    reject: 1 | 2 | null;
    object: 1 | 2 | null;
    decide: 1 | 2 | null;
    /** The contractor asks for a check again after it was not approved. */
    resubmit: 1 | 2 | null;
    cancelFunding: boolean;
  };
};

/** What went off plan on a repair, in its people's own words, for its people only. */
export async function listExceptions(
  db: Db,
  input: { reportIdOrReference: string; actor: Actor & { operator?: boolean } },
): Promise<RepairExceptions> {
  const report = await requireReport(db, input.reportIdOrReference);
  const standing = await requireEvidenceReader(db, report, input.actor);
  const [rejections, disputes, cancelled, row] = await Promise.all([
    db
      .select({ r: schema.checkRejections, label: schema.users.publicLabel })
      .from(schema.checkRejections)
      .innerJoin(schema.users, eq(schema.users.id, schema.checkRejections.reviewerId))
      .where(eq(schema.checkRejections.reportId, report.id))
      .orderBy(asc(schema.checkRejections.createdAt)),
    db
      .select({ d: schema.repairDisputes, label: schema.users.publicLabel })
      .from(schema.repairDisputes)
      .innerJoin(schema.users, eq(schema.users.id, schema.repairDisputes.openedBy))
      .where(eq(schema.repairDisputes.reportId, report.id))
      .orderBy(asc(schema.repairDisputes.openedAt)),
    db
      .select()
      .from(schema.cancelledEscrows)
      .where(eq(schema.cancelledEscrows.reportId, report.id)),
    findEscrowCase(db, report.id),
  ]);
  const states = row ? checkStates(row) : null;
  const entries: ExceptionEntry[] = [
    ...rejections.map(({ r, label }) => ({
      kind: "rejection" as const,
      id: r.id,
      check: (r.index + 1) as 1 | 2,
      at: r.createdAt,
      by: label,
      text: r.reasons,
      answered: (states?.checks[r.index as 0 | 1].claims ?? 0) > r.claimCount,
    })),
    ...disputes.map(({ d, label }) => ({
      kind: "dispute" as const,
      id: d.id,
      check: (d.index + 1) as 1 | 2,
      at: d.openedAt,
      by: label,
      text: d.reason,
      status: d.status,
      decidedAt: d.decidedAt,
      decision: d.decision,
    })),
    ...cancelled.map((c) => ({
      kind: "cancelled_funding" as const,
      id: c.id,
      at: c.cancelledAt,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const { stage, check } = row
    ? await stageNow(db, report, row)
    : { stage: null, check: null };
  const isSchool =
    input.actor.role === "school_admin" &&
    input.actor.institutionId === report.institutionId;
  const uninvolved = Boolean(input.actor.operator) && !standing.seat && !standing.school;
  return {
    entries,
    can: {
      reject: stage === "needs_check" && standing.seat === "reviewer" ? check : null,
      object: stage === "waiting_release" && isSchool ? check : null,
      decide: stage === "disputed" && uninvolved ? check : null,
      resubmit: stage === "needs_fix" && standing.seat === "contractor" ? check : null,
      cancelFunding:
        stage === "funding" &&
        (isSchool || standing.seat === "funder" || Boolean(input.actor.operator)),
    },
  };
}
