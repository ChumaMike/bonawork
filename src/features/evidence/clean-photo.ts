/**
 * Takes location and other hidden data out of a photo without touching the
 * picture: GPS position, phone model, owner's name, editing history, and
 * anything a phone hides after the end of the picture (motion photos).
 *
 * Plain code with no browser or Node parts, so the server and the browser use
 * the same rules. Cleaning a clean photo changes nothing, so a retried upload
 * keeps the same fingerprint.
 *
 * `null` means the file could not be read all the way through. The caller
 * refuses it: a photo we cannot read is one we cannot clean.
 */
type Bytes = Uint8Array;

const ascii = (b: Bytes, at: number, length: number) =>
  String.fromCharCode(...b.subarray(at, at + length));

function join(parts: Bytes[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function cleanPhoto(bytes: Bytes, mediaType: string): Bytes | null {
  try {
    if (mediaType === "image/jpeg") return cleanJpeg(bytes);
    if (mediaType === "image/png") return cleanPng(bytes);
    if (mediaType === "image/webp") return cleanWebp(bytes);
    if (mediaType === "image/heic") return cleanHeic(bytes);
    return bytes;
  } catch {
    // A length that points outside the file.
    return null;
  }
}

// --------------------------------------------------------------------- JPEG

/** Which way up the photo goes (1 to 8), from an Exif segment. */
function orientationOf(segment: Bytes): number {
  // FF E1, length, "Exif\0\0", then the TIFF part.
  const tiff = segment.subarray(10);
  if (tiff.length < 14) return 1;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const little = ascii(tiff, 0, 2) === "II";
  const ifd = view.getUint32(4, little);
  if (ifd + 2 > tiff.length) return 1;
  const count = view.getUint16(ifd, little);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return 1;
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

/** An Exif segment that says only which way up the photo goes. */
const orientationSegment = (value: number) =>
  Uint8Array.from([
    ...[0xff, 0xe1, 0x00, 0x22],
    ...[0x45, 0x78, 0x69, 0x66, 0, 0],
    ...[0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8],
    ...[0x00, 0x01],
    ...[0x01, 0x12, 0x00, 0x03, 0, 0, 0, 1, 0x00, value, 0, 0],
    ...[0, 0, 0, 0],
  ]);

function cleanJpeg(b: Bytes): Bytes | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const kept: Bytes[] = [];
  let orientation = 1;
  let scanned = false;
  let at = 2;
  while (at < b.length) {
    if (b[at] !== 0xff) return null;
    // Padding before a marker.
    while (b[at + 1] === 0xff) at += 1;
    const marker = b[at + 1];
    if (marker === undefined) return null;
    if (marker === 0xd9) {
      if (!scanned) return null;
      const head = [Uint8Array.from([0xff, 0xd8])];
      if (orientation !== 1) head.push(orientationSegment(orientation));
      // Everything after the end marker is left behind.
      return join([...head, ...kept, Uint8Array.from([0xff, 0xd9])]);
    }
    if (at + 4 > b.length) return null;
    const length = (b[at + 2] << 8) | b[at + 3];
    let end = at + 2 + length;
    if (length < 2 || end > b.length) return null;
    const segment = b.subarray(at, end);
    if (marker === 0xda) {
      // The picture itself runs to the next real marker.
      scanned = true;
      while (end < b.length) {
        const next = b[end + 1];
        if (b[end] === 0xff && next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) break;
        end += 1;
      }
      kept.push(b.subarray(at, end));
    } else if (marker === 0xe1) {
      if (ascii(segment, 4, 4) === "Exif") orientation = orientationOf(segment);
    } else if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)) {
      // Of the application segments, keep only what colour needs.
      const keep =
        (marker === 0xe0 && ascii(segment, 4, 4) === "JFIF") ||
        (marker === 0xe2 && ascii(segment, 4, 11) === "ICC_PROFILE") ||
        (marker === 0xee && ascii(segment, 4, 5) === "Adobe");
      if (keep) kept.push(segment);
    } else {
      kept.push(segment);
    }
    at = end;
  }
  // No end marker: the photo was cut off.
  return null;
}

// ---------------------------------------------------------------------- PNG

const PNG_KEEP = new Set([
  ...["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP"],
  ...["sBIT", "bKGD", "pHYs", "hIST", "acTL", "fcTL", "fdAT"],
]);

function cleanPng(b: Bytes): Bytes | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const kept: Bytes[] = [b.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= b.length) {
    const end = at + 12 + view.getUint32(at);
    if (end > b.length) return null;
    const type = ascii(b, at + 4, 4);
    // A plain "Comment" is where drawing programs sign their work (and how the
    // sample photos differ). Location data is never stored there.
    const comment = type === "tEXt" && ascii(b, at + 8, 8) === "Comment\0";
    if (PNG_KEEP.has(type) || comment) kept.push(b.subarray(at, end));
    if (type === "IEND") return join(kept);
    at = end;
  }
  return null;
}

// --------------------------------------------------------------------- WebP

function cleanWebp(b: Bytes): Bytes | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const stop = 8 + view.getUint32(4, true);
  if (stop > b.length) return null;
  const keep = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);
  const kept: Bytes[] = [];
  let at = 12;
  while (at + 8 <= stop) {
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (end > stop) return null;
    const type = ascii(b, at, 4);
    if (keep.has(type)) {
      const chunk = b.slice(at, end);
      // "Has Exif" and "has XMP" are no longer true.
      if (type === "VP8X") chunk[8] &= ~0x0c;
      kept.push(chunk);
    }
    at = end;
  }
  if (kept.length === 0) return null;
  const out = join([b.slice(0, 12), ...kept]);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

// --------------------------------------------------------------------- HEIC

type Box = { type: string; body: number; end: number };

function boxes(b: Bytes, from: number, to: number): Box[] {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Box[] = [];
  let at = from;
  while (at < to) {
    if (at + 8 > to) throw new RangeError("short box");
    let size = view.getUint32(at);
    let body = at + 8;
    if (size === 1) {
      size = Number(view.getBigUint64(at + 8));
      body = at + 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < body - at || at + size > to) throw new RangeError("bad box");
    out.push({ type: ascii(b, at + 4, 4), body, end: at + size });
    at += size;
  }
  return out;
}

/**
 * A HEIC file points at its parts by position, so nothing can be cut out.
 * The hidden parts (Exif, XMP) are overwritten with zeros where they are.
 * Which way up the photo goes is stored elsewhere and is kept.
 */
function cleanHeic(b: Bytes): Bytes | null {
  const out = b.slice();
  const view = new DataView(out.buffer);
  const top = boxes(b, 0, b.length);
  for (const box of top) {
    if (!["ftyp", "meta", "mdat", "free", "skip"].includes(box.type)) {
      // A video track or a maker's own box: not part of the still photo.
      if (box.type === "moov") return null;
      out.fill(0, box.body, box.end);
    }
  }
  const meta = top.find((box) => box.type === "meta");
  if (!meta) return null;
  const inner = boxes(b, meta.body + 4, meta.end);
  const iinf = inner.find((box) => box.type === "iinf");
  const iloc = inner.find((box) => box.type === "iloc");
  const idat = inner.find((box) => box.type === "idat");
  if (!iinf || !iloc) return null;

  const hidden = new Set<number>();
  const entries = iinf.body + (b[iinf.body] === 0 ? 6 : 8);
  for (const infe of boxes(b, entries, iinf.end)) {
    const version = b[infe.body];
    if (version < 2) return null;
    const wide = version === 3;
    const id = wide ? view.getUint32(infe.body + 4) : view.getUint16(infe.body + 4);
    const type = ascii(b, infe.body + (wide ? 10 : 8), 4);
    if (type === "Exif" || type === "mime" || type === "uri ") hidden.add(id);
  }

  const version = b[iloc.body];
  if (version > 2) return null;
  let at = iloc.body + 4;
  const number = (size: number): number => {
    const value =
      size === 0
        ? 0
        : size === 2
          ? view.getUint16(at)
          : size === 4
            ? view.getUint32(at)
            : Number(view.getBigUint64(at));
    at += size;
    return value;
  };
  const offsetSize = b[at] >> 4;
  const lengthSize = b[at] & 15;
  const baseSize = b[at + 1] >> 4;
  const indexSize = version > 0 ? b[at + 1] & 15 : 0;
  at += 2;
  if ([offsetSize, lengthSize, baseSize, indexSize].some((s) => ![0, 4, 8].includes(s))) {
    return null;
  }
  const count = number(version < 2 ? 2 : 4);
  const found = new Set<number>();
  for (let i = 0; i < count; i += 1) {
    const id = number(version < 2 ? 2 : 4);
    const method = version > 0 ? number(2) & 15 : 0;
    number(2);
    const base = number(baseSize);
    const extents = number(2);
    for (let e = 0; e < extents; e += 1) {
      number(indexSize);
      const offset = number(offsetSize);
      const length = number(lengthSize);
      if (!hidden.has(id)) continue;
      if (method > 1 || (method === 1 && !idat)) return null;
      const start = base + offset + (method === 1 ? idat!.body : 0);
      // Length 0 means "to the end of the file", which would take the picture too.
      if (length === 0 || start + length > out.length) return null;
      out.fill(0, start, start + length);
      found.add(id);
    }
  }
  return found.size === hidden.size ? out : null;
}
