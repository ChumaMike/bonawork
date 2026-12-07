/**
 * One escrow step signed by the person themselves: fund, claim, verify or
 * dispute. The server builds the transaction and seals it to that person and
 * step. It comes back signed, and only the exact same bytes are accepted, so
 * the platform keys never sign something the server did not build.
 * Off by default: see own-keys.ts.
 */
import { createHash, randomUUID } from "node:crypto";

import {
  address,
  createNoopSigner,
  getBase64Encoder,
  getTransactionDecoder,
  type Address,
  type Instruction,
} from "@solana/kit";
import { getTransferCheckedInstruction } from "@solana-program/token";

import type { ReviewRecord } from "@/features/agent/contracts";
import type { OnChainCase, SentStep, TrancheIndex } from "@/server/solana";
import {
  MINT_DECIMALS,
  findAssociatedTokenAddress,
  findReviewerPda,
  getClaimTrancheInstruction,
  getOpenDisputeInstruction,
  getVerifyTrancheInstruction,
} from "@/solana";

import type { EscrowCaseRow, ReportRow } from "../../../database/schema";
import { schema } from "../db";
import { HttpError } from "../http";
import { requireReport, requireSameWorld, type Actor } from "../reports/common";
import { findEscrowCase, recordTx, reviewHashForCheck, type EscrowDeps } from "./cases";
import { requireMatch } from "./match";
import { requireOwnKeys, sameSeal, seal, walletOf } from "./own-keys";
import {
  requireCaseParty,
  requireCaseSchool,
  requireSchoolSaidFinished,
} from "./parties";

export type OwnStep =
  | { step: "fund" }
  | { step: "claim"; index: TrancheIndex; note: string }
  | { step: "verify"; index: TrancheIndex; review: ReviewRecord }
  | { step: "dispute"; index: TrancheIndex; reason: string };

type Input = { reportIdOrReference: string; actor: Actor; step: OwnStep };

export type PreparedOwnStep = {
  /** Base64 transaction for the person to sign. */
  transaction: string;
  lastValidBlockHeight: string;
  ticket: string;
};

const sha = (text: string) => Uint8Array.from(createHash("sha256").update(text).digest());

/** Checks the seat, the person's key against the chain, and the stage's own rules. */
async function authorise(deps: EscrowDeps, { reportIdOrReference, actor, step }: Input) {
  requireOwnKeys();
  const report = await requireReport(deps.db, reportIdOrReference);
  await requireSameWorld(deps.db, report, actor);
  const seat = { reportIdOrReference: report.id, actor, whenOpen: "refuse" } as const;
  if (step.step === "dispute") await requireCaseSchool(deps.db, seat);
  else if (step.step === "fund") {
    // The funder's seat is taken once the money is locked.
    await requireCaseParty(deps.db, { ...seat, role: "funder", whenOpen: "pass" });
  } else if (step.step === "claim") {
    await requireCaseParty(deps.db, { ...seat, role: "contractor" });
  } else {
    await requireCaseParty(deps.db, { ...seat, role: "reviewer" });
    await requireSchoolSaidFinished(deps.db, {
      reportIdOrReference: report.id,
      index: step.index,
    });
  }
  const row = await findEscrowCase(deps.db, report.id);
  if (!row) throw new HttpError("not_found", "This case has no escrow yet.");
  const wallet = await walletOf(deps.db, actor.id);
  const chain = await deps.service.getCaseOnChain(address(row.escrowAddress));
  const role = {
    fund: "funder",
    claim: "contractor",
    verify: "reviewer",
    dispute: "school",
  }[step.step] as "funder" | "contractor" | "reviewer" | "school";
  if (!wallet || chain.account[role] !== wallet) {
    throw new HttpError("forbidden", "Your key is not the one named in this escrow.");
  }
  return { report, row, wallet, chain };
}

async function instructionFor(
  deps: EscrowDeps,
  step: OwnStep,
  c: { report: ReportRow; row: EscrowCaseRow; wallet: Address; chain: OnChainCase },
): Promise<Instruction> {
  const { report, row, wallet, chain } = c;
  if (step.step === "fund") {
    if (chain.account.funded || chain.vault.amount >= chain.account.totalAmount) {
      throw new HttpError("conflict", "The money is already in the escrow.");
    }
    return getTransferCheckedInstruction({
      source: await findAssociatedTokenAddress(wallet, chain.account.mint),
      mint: chain.account.mint,
      destination: chain.vault.address,
      authority: createNoopSigner(wallet),
      amount: chain.account.totalAmount - chain.vault.amount,
      decimals: MINT_DECIMALS,
    });
  }
  const tranche = chain.tranches[step.index];
  const base = { escrow: chain.escrow, tranche: tranche.address };
  const { revision, evidenceHash, matchHash } = tranche.account;
  if (step.step === "claim") {
    const match = await requireMatch(deps.db, report, row, step.index);
    return getClaimTrancheInstruction(
      {
        ...base,
        contractor: wallet,
        matchAuthority: chain.account.matchAuthority,
        priorTranche: step.index === 1 ? chain.tranches[0].address : undefined,
      },
      {
        expectedRevision: revision,
        evidenceHash: sha(`claim:${match}:${step.note}`),
        matchHash: sha(`match:${match}`),
      },
    );
  }
  if (step.step === "verify") {
    return getVerifyTrancheInstruction(
      { ...base, reviewer: wallet, reviewerRecord: await findReviewerPda(wallet) },
      {
        expectedRevision: revision,
        expectedEvidenceHash: evidenceHash,
        expectedMatchHash: matchHash,
        reviewHash: await reviewHashForCheck(report, step.index, step.review),
      },
    );
  }
  return getOpenDisputeInstruction(
    { ...base, challenger: wallet },
    { expectedRevision: revision, reasonHash: sha(reasonText(report.id, step)) },
  );
}

const reasonText = (reportId: string, step: OwnStep & { step: "dispute" }) =>
  `dispute:${reportId}:${step.index}:${step.reason}`;

const messageOf = (wire: string) =>
  getTransactionDecoder().decode(getBase64Encoder().encode(wire)).messageBytes;

/** Binds the transaction's exact bytes to one person, repair and step. */
function ticketFor(
  secret: string,
  wire: string,
  lastValidBlockHeight: string,
  input: Input,
  reportId: string,
): string {
  return seal(
    secret,
    "own-key-step",
    JSON.stringify([
      createHash("sha256")
        .update(Uint8Array.from(messageOf(wire)))
        .digest("hex"),
      lastValidBlockHeight,
      input.actor.id,
      reportId,
      input.step,
    ]),
  );
}

export async function prepareOwnStep(
  deps: EscrowDeps,
  secret: string,
  input: Input,
): Promise<PreparedOwnStep> {
  const c = await authorise(deps, input);
  const built = await deps.service.buildForPerson(
    await instructionFor(deps, input.step, c),
  );
  return {
    ...built,
    ticket: ticketFor(
      secret,
      built.transaction,
      built.lastValidBlockHeight,
      input,
      c.report.id,
    ),
  };
}

export async function submitOwnStep(
  deps: EscrowDeps,
  secret: string,
  input: Input & { signed: PreparedOwnStep },
): Promise<SentStep> {
  const { report, row, wallet } = await authorise(deps, input);
  const { signed, step } = input;
  let expected: string;
  try {
    expected = ticketFor(
      secret,
      signed.transaction,
      signed.lastValidBlockHeight,
      input,
      report.id,
    );
  } catch {
    throw new HttpError("invalid_input", "That is not a Solana transaction.");
  }
  if (!sameSeal(expected, signed.ticket)) {
    throw new HttpError("forbidden", "This is not the transaction you were given.");
  }
  // The match key signs now, so what it stands for is checked now.
  if (step.step === "claim") await requireMatch(deps.db, report, row, step.index);
  const sent = await deps.service.submitForPerson({
    transaction: signed.transaction,
    lastValidBlockHeight: signed.lastValidBlockHeight,
    person: wallet,
    withMatch: step.step === "claim",
  });
  await recordTx(
    deps.db,
    row.id,
    step.step,
    sent,
    step.step === "fund" ? undefined : step.index,
  );
  if (step.step === "fund") {
    const active = await deps.service.activateFunding(address(row.escrowAddress));
    await recordTx(deps.db, row.id, "activate", active);
  }
  if (step.step === "dispute") {
    await deps.db.insert(schema.repairDisputes).values({
      id: randomUUID(),
      reportId: report.id,
      index: step.index,
      openedBy: input.actor.id,
      reason: step.reason,
      reasonHash: Buffer.from(sha(reasonText(report.id, step))).toString("hex"),
      openedAt: new Date().toISOString(),
      openSignature: sent.signature,
      status: "open",
    });
  }
  return sent;
}
