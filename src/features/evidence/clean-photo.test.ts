// @vitest-environment node
/** Location data leaves the photo; the picture and which way up it goes stay. */
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { cleanPhoto } from "./clean-photo";

const GPS = {
  IFD0: { Artist: "SECRET-OWNER" },
  IFD3: { GPSLatitudeRef: "S", GPSLatitude: "26/1 12/1 0/1" },
};
const picture = () =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: "#a33" } });
const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");

describe("cleanPhoto", () => {
  it.each(["jpeg", "png", "webp"] as const)("cleans a %s", async (format) => {
    const made = new Uint8Array(
      await picture().withExif(GPS).toFormat(format).toBuffer(),
    );
    expect(text(made)).toContain("SECRET-OWNER");
    const type = `image/${format}`;
    const clean = cleanPhoto(made, type)!;
    expect(text(clean)).not.toContain("SECRET-OWNER");
    const info = await sharp(clean).metadata();
    expect(info.exif).toBeUndefined();
    expect([info.width, info.height]).toEqual([40, 20]);
    expect(await sharp(clean).raw().toBuffer()).toEqual(
      await sharp(made).raw().toBuffer(),
    );
    // Cleaning again changes nothing, so a retry has the same fingerprint.
    expect(Buffer.from(cleanPhoto(clean, type)!)).toEqual(Buffer.from(clean));
  });

  it("keeps which way up a JPEG goes, and nothing else", async () => {
    const made = new Uint8Array(
      await picture().withMetadata({ orientation: 6, exif: GPS }).jpeg().toBuffer(),
    );
    expect(text(made)).toContain("SECRET-OWNER");
    const clean = cleanPhoto(made, "image/jpeg")!;
    expect(text(clean)).not.toContain("SECRET-OWNER");
    expect((await sharp(clean).metadata()).orientation).toBe(6);
    expect(Buffer.from(cleanPhoto(clean, "image/jpeg")!)).toEqual(Buffer.from(clean));
  });

  it("reads a progressive JPEG and drops what is hidden after its end", async () => {
    const made = await picture().jpeg({ progressive: true }).toBuffer();
    const motion = new Uint8Array(Buffer.concat([made, Buffer.from("HIDDEN-VIDEO")]));
    const clean = cleanPhoto(motion, "image/jpeg")!;
    expect(text(clean)).not.toContain("HIDDEN-VIDEO");
    expect((await sharp(clean).metadata()).width).toBe(40);
  });

  it("refuses a photo that was cut off", async () => {
    const made = new Uint8Array(await picture().jpeg().toBuffer());
    expect(cleanPhoto(made.subarray(0, made.length - 20), "image/jpeg")).toBeNull();
  });

  it("blanks the hidden parts of a HEIC and leaves the picture where it is", () => {
    const box = (type: string, ...parts: Uint8Array[]) => {
      const body = Buffer.concat(parts);
      const head = Buffer.alloc(8);
      head.writeUInt32BE(8 + body.length);
      head.write(type, 4, "latin1");
      return Buffer.concat([head, body]);
    };
    const bytes = (...n: number[]) => Uint8Array.from(n);
    const infe = (id: number, type: string) =>
      box("infe", bytes(2, 0, 0, 0, 0, id, 0, 0), Buffer.from(`${type}\0`, "latin1"));
    const make = (picAt: number, exifAt: number) =>
      Buffer.concat([
        box("ftyp", Buffer.from("heic\0\0\0\0mif1", "latin1")),
        box(
          "meta",
          bytes(0, 0, 0, 0),
          box("iinf", bytes(0, 0, 0, 0, 0, 2), infe(1, "hvc1"), infe(2, "Exif")),
          box(
            "iloc",
            bytes(0, 0, 0, 0, 0x44, 0, 0, 2),
            bytes(0, 1, 0, 0, 0, 1, 0, 0, 0, picAt, 0, 0, 0, 7),
            bytes(0, 2, 0, 0, 0, 1, 0, 0, 0, exifAt, 0, 0, 0, 6),
          ),
        ),
        box("mdat", Buffer.from("PICTURESECRET")),
      ]);
    const at = make(0, 0).indexOf("PICTURE");
    const made = new Uint8Array(make(at, at + 7));
    const clean = cleanPhoto(made, "image/heic")!;
    expect(clean.length).toBe(made.length);
    expect(text(clean)).toContain("PICTURE");
    expect(text(clean)).not.toContain("SECRET");
    expect(cleanPhoto(made.subarray(0, made.length - 3), "image/heic")).toBeNull();
  });
});
