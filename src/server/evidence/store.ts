/**
 * Private evidence storage. Files never leave the backend: the API returns
 * only digests and metadata, and `GET /api/evidence/:id/file` streams a file
 * to callers holding `evidence:read`.
 *
 * - `BLOB_READ_WRITE_TOKEN` set, or `BLOB_STORE_ID` on Vercel → Vercel Blob with `access: "private"`.
 * - otherwise → local disk under `EVIDENCE_STORAGE_DIR` (git-ignored).
 * - `createMemoryStore()` for tests.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { eq, notLike } from "drizzle-orm";

import { schema, type Db } from "../db";
import { HttpError } from "../http";

export interface EvidenceStore {
  readonly kind: "disk" | "blob" | "memory";
  /** Store exact bytes; returns the opaque storage key saved with the commitment. */
  put(bytes: Uint8Array, mediaType: string): Promise<string>;
  /** The exact bytes stored under `key`, or null when missing. */
  get(key: string): Promise<Uint8Array | null>;
  /** Delete the bytes under `key`. Deleting what is already gone succeeds. */
  remove(key: string): Promise<void>;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/pdf": "pdf",
};

const keyFor = (mediaType: string) => {
  const ext = EXTENSIONS[mediaType] ?? "bin";
  const id = randomUUID();
  return `${id.slice(0, 2)}/${id}.${ext}`;
};

export function createMemoryStore(): EvidenceStore {
  const files = new Map<string, Uint8Array>();
  return {
    kind: "memory",
    async put(bytes, mediaType) {
      const key = keyFor(mediaType);
      files.set(key, new Uint8Array(bytes));
      return key;
    },
    async get(key) {
      return files.get(key) ?? null;
    },
    async remove(key) {
      files.delete(key);
    },
  };
}

export function createDiskStore(directory: string): EvidenceStore {
  const root = resolve(directory);
  const safe = (key: string) => {
    const full = resolve(root, key);
    if (!full.startsWith(root)) throw new Error(`invalid storage key ${key}`);
    return full;
  };
  return {
    kind: "disk",
    async put(bytes, mediaType) {
      const key = keyFor(mediaType);
      const full = safe(key);
      await mkdir(join(full, ".."), { recursive: true });
      await writeFile(full, bytes);
      return key;
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(safe(key)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async remove(key) {
      await rm(safe(key), { force: true });
    },
  };
}

export function createBlobStore(token?: string): EvidenceStore {
  return {
    kind: "blob",
    async put(bytes, mediaType) {
      const { put } = await import("@vercel/blob");
      const key = `evidence/${keyFor(mediaType)}`;
      await put(key, Buffer.from(bytes), {
        access: "private",
        token,
        contentType: mediaType,
        addRandomSuffix: false,
      });
      return key;
    },
    async get(key) {
      const { get } = await import("@vercel/blob");
      const found = await get(key, { access: "private", token, useCache: false });
      if (!found?.stream) return null;
      return new Uint8Array(await new Response(found.stream).arrayBuffer());
    },
    async remove(key) {
      const { del } = await import("@vercel/blob");
      await del(key, { token });
    },
  };
}

export function createEvidenceStore(env: {
  BLOB_READ_WRITE_TOKEN?: string;
  BLOB_STORE_ID?: string;
  VERCEL?: string;
  EVIDENCE_STORAGE_DIR: string;
  NODE_ENV: string;
}): EvidenceStore {
  if (env.BLOB_READ_WRITE_TOKEN) return createBlobStore(env.BLOB_READ_WRITE_TOKEN);
  if (env.BLOB_STORE_ID && env.VERCEL) return createBlobStore();
  if (env.NODE_ENV === "test") return createMemoryStore();
  return createDiskStore(env.EVIDENCE_STORAGE_DIR);
}

/**
 * Whether files put in this store are still there tomorrow. A folder on
 * Vercel never is. A folder on any other production server counts only when
 * the owner says so with `EVIDENCE_DISK_IS_PERMANENT=true`.
 */
export function storeIsPermanent(
  store: Pick<EvidenceStore, "kind">,
  source: Record<string, string | undefined> = process.env,
): boolean {
  if (store.kind !== "disk") return true;
  if (source.VERCEL) return false;
  return source.NODE_ENV !== "production" || source.EVIDENCE_DISK_IS_PERMANENT === "true";
}

/**
 * Refuses an upload that would be lost: temporary storage on a site where
 * real people or real schools exist. Losing a walk-through photo harms nobody;
 * losing a school's evidence does.
 */
export async function requirePermanentStore(
  db: Db,
  store: Pick<EvidenceStore, "kind">,
  source: Record<string, string | undefined> = process.env,
): Promise<void> {
  if (storeIsPermanent(store, source)) return;
  const [person] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(notLike(schema.users.email, "%.demo"))
    .limit(1);
  const [school] = await db
    .select({ id: schema.institutions.id })
    .from(schema.institutions)
    .where(eq(schema.institutions.sample, false))
    .limit(1);
  if (!person && !school) return;
  throw new HttpError(
    "conflict",
    "Files cannot be added yet: BonaWork's permanent file storage is not set up. Nothing was saved. Please tell BonaWork.",
  );
}
