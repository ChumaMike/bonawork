/**
 * What each side says about the money: the funder says it was sent, the
 * contractor says what arrived. BonaWork never holds it, never moves it and
 * never answers for either of them.
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import type { BankTransferRow } from "../../../database/schema";
import { schema } from "../db";
import { HttpError } from "../http";
import {
  change,
  publicLine,
  record,
  saveChecks,
  tell,
  transfersOf,
  type PaymentDeps,
} from "./change";
import { FAIR_DAYS, addDays, iso, later, receivedFor, type CheckIndex } from "./state";
import { name, need, requireNamed, type OnCheck } from "./work";

const rand = (cents: number) =>
  `R${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

const notDue = (index: CheckIndex) =>
  new HttpError(
    "conflict",
    `The ${name(index)} payment is not due yet. Do not pay it now.`,
  );

/** Nine or more digits, with or without spaces and dashes between them. */
const ACCOUNT_LIKE = /\d(?:[ -]?\d){8,}/;
/** The repair's own reference holds ten digits and is always allowed. */
const OWN_REFERENCE = /BB-\d{4}-\d{6}/gi;

/** The funder says they paid by EFT. This is what they say, not that it arrived. */
export const sent = (
  deps: PaymentDeps,
  input: OnCheck & {
    evidenceId: string;
    amountCents: number;
    reference: string;
    /** YYYY-MM-DD, in South Africa. */
    sentOn: string;
    /** They confirmed the account by phoning a number they already had. */
    accountConfirmed: true;
    /** They know the amount is not what is still owed. */
    amountDiffers?: boolean;
  },
) =>
  change(deps, { ...input, kind: "sent" }, async (c, found) => {
    const row = need(found);
    const { index, amountCents } = input;
    await requireNamed(c, row, "funder", input.actor);
    const check = row.checks[index];
    if (check.payment === "committed") throw notDue(index);
    if (check.payment === "funder_says_sent") {
      throw new HttpError(
        "conflict",
        "You already recorded this payment. The contractor answers next.",
      );
    }
    if (check.payment === "contractor_confirmed") {
      throw new HttpError(
        "conflict",
        `The contractor already confirmed the ${name(index)} money.`,
      );
    }
    if (ACCOUNT_LIKE.test(input.reference.replace(OWN_REFERENCE, ""))) {
      throw new HttpError(
        "invalid_input",
        "The reference looks like it holds an account number. Use the payment reference only.",
      );
    }
    const sentOn = Date.parse(`${input.sentOn}T00:00:00+02:00`);
    if (Number.isNaN(sentOn) || sentOn > c.now) {
      throw new HttpError("invalid_input", "The payment date cannot be in the future.");
    }
    if (sentOn < Date.parse(row.createdAt) - 86_400_000) {
      throw new HttpError("invalid_input", "The payment date is before you committed.");
    }
    const [proof] = await c.tx
      .select()
      .from(schema.evidenceCommitments)
      .where(eq(schema.evidenceCommitments.id, input.evidenceId))
      .limit(1);
    if (
      !proof ||
      proof.reportId !== c.report.id ||
      proof.document !== "payment_document" ||
      proof.milestone !== index ||
      proof.uploadedBy !== input.actor.id
    ) {
      throw new HttpError(
        "invalid_input",
        `Add your proof of payment for ${name(index)} first.`,
      );
    }
    const [used] = await c.tx
      .select({ id: schema.bankTransfers.id })
      .from(schema.bankTransfers)
      .where(eq(schema.bankTransfers.evidenceDigest, proof.digest))
      .limit(1);
    if (used) {
      throw new HttpError(
        "conflict",
        "That proof of payment was already used. Each payment needs its own proof.",
      );
    }
    const owed = row.amounts[index] - receivedFor(await transfersOf(c.tx, row.id), index);
    if (amountCents !== owed && !input.amountDiffers) {
      throw new HttpError(
        "conflict",
        `${rand(owed)} is still owed for ${name(index)}. If you really sent another amount, say so on the form.`,
      );
    }
    const transfer: BankTransferRow = {
      id: randomUUID(),
      commitmentId: row.id,
      index,
      evidenceId: proof.id,
      evidenceDigest: proof.digest,
      amountCents,
      reference: input.reference,
      sentOn: input.sentOn,
      receivedCents: null,
      answeredAt: null,
      createdAt: iso(c.now),
    };
    await c.tx.insert(schema.bankTransfers).values(transfer);
    row.checks[index] = {
      ...check,
      payment: "funder_says_sent",
      sentAt: iso(c.now),
      problem: null,
      reminded: check.reminded.filter((r) => r !== "silent"),
    };
    await saveChecks(c, row);
    const event = await record(c, row, {
      kind: "sent",
      index,
      actorId: input.actor.id,
      requestId: input.requestId,
      payload: { transferId: transfer.id, amountCents, proof: proof.digest },
    });
    tell(c, row, event, "sent", index);
  });

/** The funder cannot pay yet, for example because the account is not confirmed. */
export const cannotPay = (deps: PaymentDeps, input: OnCheck & { note: string }) =>
  change(deps, { ...input, kind: "cannot_pay" }, async (c, found) => {
    const row = need(found);
    const { index } = input;
    await requireNamed(c, row, "funder", input.actor);
    const check = row.checks[index];
    if (check.payment === "committed") throw notDue(index);
    if (check.payment !== "payment_due" && check.payment !== "problem_reported") {
      throw new HttpError("conflict", "You already recorded this payment.");
    }
    row.checks[index] = {
      ...check,
      payment: "problem_reported",
      problem: { by: "funder", kind: "cannot_pay", at: iso(c.now) },
    };
    await saveChecks(c, row);
    const event = await record(c, row, {
      kind: "cannot_pay",
      index,
      actorId: input.actor.id,
      requestId: input.requestId,
      text: input.note,
    });
    tell(c, row, event, "cannot_pay", index);
  });

/** The contractor says how much arrived in their own account. */
export const received = (
  deps: PaymentDeps,
  input: OnCheck & {
    /** The payment this answers, or null for money the funder did not record. */
    transferId: string | null;
    receivedCents: number;
  },
) =>
  change(deps, { ...input, kind: "received" }, async (c, found) => {
    const row = need(found);
    const { index, receivedCents } = input;
    await requireNamed(c, row, "contractor", input.actor);
    const check = row.checks[index];
    if (check.payment === "committed") {
      throw new HttpError("conflict", `The ${name(index)} payment is not due yet.`);
    }
    if (check.payment === "contractor_confirmed") {
      throw new HttpError("conflict", `You already confirmed the ${name(index)} money.`);
    }
    const transfers = (await transfersOf(c.tx, row.id)).filter((t) => t.index === index);
    const answers = transfers.find((t) => t.id === input.transferId);
    if (input.transferId && !answers) {
      throw new HttpError("not_found", "That payment is not on this check.");
    }
    if (answers?.receivedCents) {
      throw new HttpError("conflict", "You already answered for that payment.");
    }
    const waiting = transfers.find((t) => t.receivedCents === null);
    if (waiting && answers?.id !== waiting.id) {
      throw new HttpError("conflict", "Answer for the payment the funder recorded last.");
    }
    const at = iso(c.now);
    const transferId = answers?.id ?? randomUUID();
    if (answers) {
      await c.tx
        .update(schema.bankTransfers)
        .set({ receivedCents, answeredAt: at })
        .where(eq(schema.bankTransfers.id, answers.id));
    } else {
      await c.tx.insert(schema.bankTransfers).values({
        id: transferId,
        commitmentId: row.id,
        index,
        evidenceId: null,
        evidenceDigest: null,
        amountCents: receivedCents,
        reference: null,
        sentOn: null,
        receivedCents,
        answeredAt: at,
        createdAt: at,
      });
    }
    const total = receivedFor(transfers, index) + receivedCents;
    const full = total >= row.amounts[index];
    row.checks[index] = {
      ...check,
      payment: full ? "contractor_confirmed" : "problem_reported",
      problem: full ? null : { by: "contractor", kind: "part", at },
    };
    if (full && index === 0 && row.checks[1].work === "waiting") {
      // Time lost waiting for the Check 1 money is given back for Check 2.
      const gap = Math.max(FAIR_DAYS, row.checkDays[1] - row.checkDays[0]);
      row.checks[1] = {
        ...row.checks[1],
        deadline: later(row.checks[1].deadline, addDays(c.now, gap)),
      };
    }
    await saveChecks(c, row);
    const event = await record(c, row, {
      kind: "received",
      index,
      actorId: input.actor.id,
      requestId: input.requestId,
      payload: { transferId, receivedCents, totalReceivedCents: total },
    });
    tell(c, row, event, full ? "received" : "part", index);
    if (total > row.amounts[index]) tell(c, row, event, "overpaid", index);
    if (full) {
      await publicLine(
        c,
        input.actor,
        `The contractor confirmed the ${name(index)} money arrived.`,
      );
    }
  });

/** The money is not in the contractor's account, or was taken back later. */
export const notReceived = (
  deps: PaymentDeps,
  input: OnCheck & { transferId: string; note: string },
) =>
  change(deps, { ...input, kind: "not_received" }, async (c, found) => {
    const row = need(found);
    const { index } = input;
    await requireNamed(c, row, "contractor", input.actor);
    const transfers = (await transfersOf(c.tx, row.id)).filter((t) => t.index === index);
    const transfer = transfers.find((t) => t.id === input.transferId);
    if (!transfer) throw new HttpError("not_found", "That payment is not on this check.");
    if (transfer.receivedCents === 0) {
      throw new HttpError("conflict", "You already said this payment did not arrive.");
    }
    if (transfers.some((t) => t.receivedCents === null && t.id !== transfer.id)) {
      throw new HttpError("conflict", "Answer for the payment the funder recorded last.");
    }
    const at = iso(c.now);
    await c.tx
      .update(schema.bankTransfers)
      .set({ receivedCents: 0, answeredAt: at })
      .where(eq(schema.bankTransfers.id, transfer.id));
    const left = receivedFor(transfers, index) - (transfer.receivedCents ?? 0);
    // Giving back an extra payment can still leave the full amount in place.
    const full = left >= row.amounts[index];
    row.checks[index] = {
      ...row.checks[index],
      payment: full ? "contractor_confirmed" : "problem_reported",
      problem: full ? null : { by: "contractor", kind: "not_arrived", at },
    };
    await saveChecks(c, row);
    const event = await record(c, row, {
      kind: "not_received",
      index,
      actorId: input.actor.id,
      requestId: input.requestId,
      text: input.note,
      payload: { transferId: transfer.id, hadReceivedCents: transfer.receivedCents },
    });
    if (!full) tell(c, row, event, "not_arrived", index);
  });
