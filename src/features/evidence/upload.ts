/**
 * Browser side of evidence uploads: make a phone photo smaller before it is
 * sent, and keep trying when the connection drops.
 */
import { apiErrorFrom } from "@/data/http-api";
import { ApiError } from "@/data/errors";

export type EvidenceDocument =
  | "problem"
  | "quotation"
  | "delivery"
  | "progress"
  | "completion"
  | "inspection"
  | "payment_document";

export type Milestone = 0 | 1 | null;

export type CaseEvidenceItem = {
  id: string;
  version: number;
  document: EvidenceDocument;
  milestone: Milestone;
  mediaType: string;
  sizeBytes: number;
  digest: string;
  addedAt: string;
  addedBy: string;
  yours: boolean;
  replacesId: string | null;
  correctedById: string | null;
};

export type CaseEvidence = {
  items: CaseEvidenceItem[];
  canAdd: { document: EvidenceDocument; milestones: Milestone[] }[];
};

/** The server's limit for one file. */
export const MAX_BYTES = 10 * 1024 * 1024;
/** Photos above this size are made smaller first. */
const SHRINK_ABOVE = 600 * 1024;
/** Longest side of a shrunk photo, in pixels: enough to read a label or a serial number. */
const LONGEST_SIDE = 1920;

const path = (repairId: string) =>
  `/api/issues/${encodeURIComponent(repairId)}/case-evidence`;

async function read<T>(response: Response): Promise<T> {
  let body: { data?: T; error?: { code: string; message: string } } = {};
  try {
    body = await response.json();
  } catch {
    // Not JSON: the status check below reports it.
  }
  if (!response.ok || body.error) {
    throw apiErrorFrom(
      body.error?.code,
      body.error?.message ?? `Request failed (${response.status}).`,
      response.status,
    );
  }
  return body.data as T;
}

export const loadCaseEvidence = (repairId: string) =>
  fetch(path(repairId), { credentials: "same-origin" }).then((r) =>
    read<CaseEvidence>(r),
  );

export const fileUrl = (id: string) => `/api/evidence/${encodeURIComponent(id)}/file`;

/**
 * Makes a large JPEG, PNG or WebP photo smaller. Other files, small photos and
 * anything the browser cannot draw are sent as they are. The fingerprint the
 * server records is of the file that was sent.
 */
export async function shrinkPhoto(file: File): Promise<File> {
  const drawable = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
  if (!drawable || file.size <= SHRINK_ABOVE) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.82),
    );
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", {
      type: "image/jpeg",
    });
  } catch {
    return file;
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves when the browser says it is online again, or after `ms`. */
function backOnline(ms: number): Promise<void> {
  // Only wait for the "online" event when the browser says it is offline.
  const offline =
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    navigator.onLine === false;
  if (!offline) return wait(ms).then(() => {});
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener("online", done);
      resolve();
    };
    window.addEventListener("online", done);
    setTimeout(done, 60_000);
  });
}

/** Waits between tries: 2 s, 5 s, 10 s. */
const PAUSES = [2_000, 5_000, 10_000];

export type SendProgress = (state: "sending" | "waiting", attempt: number) => void;

/**
 * Sends one file, trying again when the connection drops or the server has a
 * passing problem. A refusal (wrong file type, not your seat) is not retried.
 * If an earlier try did reach the server, the next one is told the file is
 * already attached; that counts as sent.
 */
export async function sendEvidence(
  repairId: string,
  input: {
    file: File;
    document: EvidenceDocument;
    milestone: Milestone;
    replaces?: string | null;
  },
  onProgress: SendProgress = () => {},
): Promise<CaseEvidence> {
  let reachedServerBefore = false;
  for (let attempt = 1; ; attempt += 1) {
    onProgress("sending", attempt);
    const form = new FormData();
    form.set("document", input.document);
    form.set("milestone", input.milestone === null ? "" : String(input.milestone));
    if (input.replaces) form.set("replaces", input.replaces);
    form.append("evidence", input.file, input.file.name);
    try {
      const response = await fetch(path(repairId), {
        method: "POST",
        credentials: "same-origin",
        body: form,
      });
      if (response.status === 409 && reachedServerBefore) {
        return await loadCaseEvidence(repairId);
      }
      if (response.status >= 500 && attempt <= PAUSES.length) {
        reachedServerBefore = true;
        onProgress("waiting", attempt);
        await backOnline(PAUSES[attempt - 1]);
        continue;
      }
      return await read<CaseEvidence>(response);
    } catch (caught) {
      // A refusal from the server is final.
      if (caught instanceof ApiError) throw caught;
      // The connection dropped. The file may or may not have arrived.
      reachedServerBefore = true;
      if (attempt > PAUSES.length) {
        throw new Error(
          "The file could not be sent. Check your connection and try again.",
        );
      }
      onProgress("waiting", attempt);
      await backOnline(PAUSES[attempt - 1]);
    }
  }
}

export const DOCUMENT_NAME: Record<EvidenceDocument, string> = {
  problem: "Problem photo",
  quotation: "Quotation",
  delivery: "Delivery evidence",
  progress: "Progress photo",
  completion: "Completion evidence",
  inspection: "Inspection evidence",
  payment_document: "Payment document",
};

export const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
