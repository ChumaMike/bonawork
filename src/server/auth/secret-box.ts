/**
 * Encrypts small secrets before they go in the database (AES-256-GCM), so a
 * copy of the database alone does not open them.
 *
 * The key comes from `DATA_ENCRYPTION_KEY`, or from `AUTH_SECRET` when that is
 * unset. Changing the one in use makes every stored secret unreadable:
 * operators set up two-step login again, and unsent emails are dropped.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

import { sessionSecret } from "./session";

type Source = Record<string, string | undefined>;

function keyFor(purpose: string, source: Source): Buffer {
  const secret =
    source.DATA_ENCRYPTION_KEY ||
    sessionSecret({
      AUTH_SECRET: source.AUTH_SECRET,
      NODE_ENV: source.NODE_ENV ?? "development",
    });
  return Buffer.from(hkdfSync("sha256", secret, "bona-secret-box", purpose, 32));
}

export function seal(purpose: string, text: string, source: Source = process.env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(purpose, source), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** The text, or null when the key changed or the value was altered. */
export function unseal(
  purpose: string,
  sealed: string,
  source: Source = process.env,
): string | null {
  try {
    const raw = Buffer.from(sealed, "base64url");
    const open = createDecipheriv(
      "aes-256-gcm",
      keyFor(purpose, source),
      raw.subarray(0, 12),
    );
    open.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([open.update(raw.subarray(28)), open.final()]).toString("utf8");
  } catch {
    return null;
  }
}
