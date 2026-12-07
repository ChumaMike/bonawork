"use client";

/**
 * A signing key that stays in this browser, for devnet trials of people
 * signing for themselves. The private key cannot be exported, so it is lost
 * with the browser's data. Not for real money: that needs an embedded wallet
 * with recovery (docs/REAL_ESCROW.md). No screen uses this yet.
 */
import {
  getAddressFromPublicKey,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  partiallySignTransaction,
  signBytes,
} from "@solana/kit";

const STORE = "keys";

function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("bonawork-devnet", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const run = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** One key per account, so two people on a shared phone never share one. */
export async function deviceKey(accountId: string) {
  const db = await openStore();
  const read = () =>
    run<CryptoKeyPair | undefined>(
      db.transaction(STORE).objectStore(STORE).get(accountId),
    );
  let keys = await read();
  if (!keys) {
    const made = (await crypto.subtle.generateKey("Ed25519", false, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    // `add` refuses to replace a key another tab just made.
    await run(
      db.transaction(STORE, "readwrite").objectStore(STORE).add(made, accountId),
    ).catch(() => undefined);
    keys = (await read()) ?? made;
  }
  const pair = keys;
  return {
    address: await getAddressFromPublicKey(pair.publicKey),
    signMessage: async (message: string) =>
      getBase58Decoder().decode(
        await signBytes(pair.privateKey, new TextEncoder().encode(message)),
      ),
    signTransaction: async (wire: string) =>
      getBase64EncodedWireTransaction(
        await partiallySignTransaction(
          [pair],
          getTransactionDecoder().decode(getBase64Encoder().encode(wire)),
        ),
      ),
  };
}
