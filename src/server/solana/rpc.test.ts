/** A transaction that was sent is never reported as "no money moved". */
import { generateKeyPairSigner, type Blockhash } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";

import { describeSolanaError } from ".";
import {
  BonaProgramFailure,
  SolanaOutcomeUnknownError,
  SolanaTransactionError,
  SolanaUnavailableError,
  buildTransaction,
  sendAndConfirm,
  signWith,
  type BonaRpc,
} from "./rpc";

const refused = { InstructionError: [0, { Custom: 6022 }] };
const landed = { err: null, confirmationStatus: "confirmed" };
const down = () => {
  throw new TypeError("fetch failed");
};

async function run(network: {
  send?: () => unknown;
  status: (history: boolean) => unknown;
  height?: number;
}) {
  vi.useFakeTimers();
  try {
    const call = (fn: () => unknown) => ({ send: async () => fn() });
    const rpc = {
      getLatestBlockhash: () =>
        call(() => ({
          value: {
            blockhash: "11111111111111111111111111111111" as Blockhash,
            lastValidBlockHeight: BigInt(100),
          },
        })),
      sendTransaction: () => call(network.send ?? (() => "sig")),
      getSignatureStatuses: (
        _s: unknown,
        { searchTransactionHistory }: { searchTransactionHistory: boolean },
      ) => call(() => ({ value: [network.status(searchTransactionHistory)] })),
      getBlockHeight: () => call(() => BigInt(network.height ?? 50)),
    } as unknown as BonaRpc;
    const payer = await generateKeyPairSigner();
    const built = await buildTransaction(rpc, payer.address, []);
    const transaction = await signWith(built.transaction, [payer]);
    const result = sendAndConfirm(
      rpc,
      { ...built, transaction },
      { timeoutMs: 5_000, pollMs: 1_000 },
    ).then(
      () => "confirmed" as const,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(60_000);
    return await result;
  } finally {
    vi.useRealTimers();
  }
}

describe("sendAndConfirm", () => {
  it("says the outcome is unknown when no confirmation comes in time", async () => {
    const error = await run({ status: () => null });
    expect(error).toBeInstanceOf(SolanaOutcomeUnknownError);
    expect(describeSolanaError(error)).toMatchObject({ kind: "outcome_unknown" });
    expect((error as Error).message).toMatch(/may still go through/);
    expect((error as Error).message).not.toMatch(/no money moved/i);
  });

  it("says the same when the network goes away after sending", async () => {
    expect(await run({ status: down })).toBeInstanceOf(SolanaOutcomeUnknownError);
    expect(await run({ send: down, status: down })).toBeInstanceOf(
      SolanaOutcomeUnknownError,
    );
  });

  it("finds a transaction whose answer was lost, even if the retry is refused", async () => {
    let tries = 0;
    const send = () => {
      tries += 1;
      if (tries === 1) down();
      throw refused;
    };
    expect(await run({ send, status: () => landed })).toBe("confirmed");
  });

  it("looks once more before it calls a transaction expired", async () => {
    const late = (history: boolean) => (history ? landed : null);
    expect(await run({ status: late, height: 101 })).toBe("confirmed");
    expect(await run({ status: () => null, height: 101 })).toBeInstanceOf(
      SolanaTransactionError,
    );
  });

  it("still reports a plain refusal as one", async () => {
    const send = () => {
      throw refused;
    };
    expect(await run({ send, status: () => null })).toBeInstanceOf(BonaProgramFailure);
    expect(new SolanaUnavailableError().message).toMatch(/No money moved/);
  });
});
