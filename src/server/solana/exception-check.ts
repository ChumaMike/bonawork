/**
 * The server's check before it signs one of the exception transactions:
 * cancel_unfunded, open_dispute or resolve_dispute. The transaction must hold
 * exactly that one instruction, with exactly the accounts expected, signed by
 * exactly the wallets expected. The same idea as the refund check.
 */
import type { Address } from "@solana/kit";

import {
  ACCOUNT_LAYOUTS,
  decodeTransaction,
  short,
  type DecodedTransaction,
  type Finding,
  type GuardianResult,
  type TransactionInput,
} from "@/solana";

export type ExceptionInstruction = "cancel_unfunded" | "open_dispute" | "resolve_dispute";

export type ExceptionExpectation = {
  name: ExceptionInstruction;
  feePayer: Address;
  /** Every wallet that may sign, the fee payer included. */
  signers: Address[];
  /** The address expected for each named account of the instruction. */
  accounts: Record<string, Address>;
  /** Accounts that receive money, for a clearer finding. */
  recipients?: string[];
};

export function checkExceptionTransaction(
  tx: TransactionInput | DecodedTransaction,
  expected: ExceptionExpectation,
): GuardianResult {
  const findings: Finding[] = [];
  const add = (code: Finding["code"], message: string) =>
    findings.push({ code, severity: "error", message });

  let decoded: DecodedTransaction;
  try {
    decoded =
      typeof tx === "string" || tx instanceof Uint8Array ? decodeTransaction(tx) : tx;
  } catch {
    add("UNREADABLE", "This transaction could not be read.");
    return { ok: false, findings };
  }

  if (decoded.feePayer !== expected.feePayer) {
    add("FEE_PAYER_MISMATCH", `The fee would be paid by ${short(decoded.feePayer)}.`);
  }
  if (decoded.instructions.length !== 1) {
    add(
      "WRONG_INSTRUCTION_COUNT",
      `Expected exactly one instruction, found ${decoded.instructions.length}.`,
    );
  }
  const ix = decoded.instructions[0];
  if (ix && (ix.program !== "BonaWork" || ix.name !== expected.name)) {
    add(
      "WRONG_INSTRUCTION",
      `Instruction 1 is ${ix.name ?? ix.program}, not ${expected.name}.`,
    );
  }
  if (ix && ix.name === expected.name) {
    if (ix.decodeError) add("MALFORMED_INSTRUCTION", ix.decodeError);
    const layout = ACCOUNT_LAYOUTS[expected.name];
    if (ix.accounts.length !== layout.length) {
      add(
        "WRONG_ACCOUNT_COUNT",
        `${expected.name} should list ${layout.length} accounts, it lists ${ix.accounts.length}.`,
      );
    }
    layout.forEach((spec, i) => {
      const actual = ix.accounts[i];
      if (!actual) return;
      const want = expected.accounts[spec.name] ?? spec.fixed;
      if (actual.address !== want) {
        add(
          expected.recipients?.includes(spec.name) ? "WRONG_RECIPIENT" : "WRONG_ACCOUNT",
          `Account ${i + 1} (${spec.name}) should be ${short(String(want) as Address)}, but it is ${short(actual.address)}.`,
        );
      }
      if (actual.role !== spec.role) {
        add(
          "WRONG_ACCOUNT_ROLE",
          `Account ${i + 1} (${spec.name}) has the wrong permission.`,
        );
      }
    });
  }
  for (const signer of decoded.signers) {
    if (!expected.signers.includes(signer)) {
      add("UNEXPECTED_SIGNER", `An extra wallet (${short(signer)}) is asked to sign.`);
    }
  }
  return { ok: findings.length === 0, findings, decoded };
}
