import { cleanPhoto } from "@/features/evidence/clean-photo";
import { sha256Hex, type Hex32 } from "@/shared";
import { HttpError } from "../http";

/**
 * The most one request may carry. Vercel refuses a request or a reply above
 * 4.5 MB before our code runs, so this leaves room for the form around it.
 */
export const MAX_EVIDENCE_BYTES = 4 * 1024 * 1024;
export const ALLOWED_MEDIA_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "application/pdf",
] as const;
export type AllowedMediaType = (typeof ALLOWED_MEDIA_TYPES)[number];

export interface CheckedUpload {
  bytes: Uint8Array;
  mediaType: AllowedMediaType;
  sizeBytes: number;
  digest: Hex32;
}

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));

/**
 * The media type the bytes actually are, from their magic numbers. The
 * client-supplied type is never trusted: a renamed file is rejected here.
 */
export function sniffMediaType(bytes: Uint8Array): AllowedMediaType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === "PNG") return "image/png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  if (ascii(bytes, 0, 4) === "%PDF") return "application/pdf";
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand))
      return "image/heic";
  }
  return null;
}

/**
 * Size and type checks, location data taken out, and the SHA-256 digest of
 * the bytes that will be stored.
 */
export async function checkUpload(file: File): Promise<CheckedUpload> {
  if (file.size > MAX_EVIDENCE_BYTES) {
    throw new HttpError(
      "invalid_input",
      `${file.name || "A file"} is larger than 4 MB. Make it smaller and try again.`,
    );
  }
  const sent = new Uint8Array(await file.arrayBuffer());
  if (sent.length === 0) {
    throw new HttpError("invalid_input", `${file.name || "A file"} is empty.`);
  }
  const mediaType = sniffMediaType(sent);
  if (!mediaType) {
    throw new HttpError(
      "invalid_input",
      `${file.name || "A file"} is not a JPEG, PNG, WebP, HEIC image or a PDF.`,
    );
  }
  const bytes = cleanPhoto(sent, mediaType);
  if (!bytes) {
    throw new HttpError(
      "invalid_input",
      `${file.name || "A photo"} could not be read, so its location data cannot be removed. Take the photo again, or save it as a JPEG.`,
    );
  }
  return { bytes, mediaType, sizeBytes: bytes.length, digest: await sha256Hex(bytes) };
}

/**
 * Checks every file in a request. `sample` is for a walk-through repair, whose
 * files may live in temporary storage.
 */
export async function checkUploads(
  files: File[],
  min = 0,
  max = 10,
  options: { sample?: boolean } = {},
): Promise<CheckedUpload[]> {
  if (files.length < min) {
    throw new HttpError("invalid_input", `At least ${min} evidence file is required.`);
  }
  if (files.length > max) {
    throw new HttpError(
      "invalid_input",
      max === 1
        ? "Send one file at a time."
        : `At most ${max} files can be attached at once.`,
    );
  }
  if (files.reduce((n, f) => n + f.size, 0) > MAX_EVIDENCE_BYTES && files.length > 1) {
    throw new HttpError(
      "invalid_input",
      "Those files are larger than 4 MB together. Send them one at a time.",
    );
  }
  if (files.length > 0 && !options.sample) {
    // Loaded here because the context itself loads this file, through the seed.
    const [{ getContext }, { requirePermanentStore }] = await Promise.all([
      import("../context"),
      import("./store"),
    ]);
    const { db, store } = await getContext();
    await requirePermanentStore(db, store);
  }
  const checked: CheckedUpload[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const upload = await checkUpload(file);
    if (seen.has(upload.digest)) {
      throw new HttpError("conflict", "The same file was attached twice.");
    }
    seen.add(upload.digest);
    checked.push(upload);
  }
  return checked;
}
