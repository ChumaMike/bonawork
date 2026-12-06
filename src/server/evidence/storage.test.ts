/**
 * Storage rules: real evidence never goes to a temporary folder, a request
 * stays small enough for the host, strangers cannot add files to a real
 * school's report, and only an operator takes a file down.
 */
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { sha256Hex } from "@/shared";
import * as fileRoute from "@/app/api/evidence/[id]/file/route";
import * as removalRoute from "@/app/api/evidence/[id]/removal/route";
import * as evidenceRoute from "@/app/api/issues/[id]/evidence/route";
import * as caseEvidenceRoute from "@/app/api/issues/[id]/case-evidence/route";

import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { addSchool } from "../operator/schools";
import { createReport } from "../reports/create";
import { GUEST_REPORTER, type Actor } from "../reports/common";
import { DEMO_CASE_REFERENCE } from "../seed";
import {
  body,
  createTestWorld,
  formRequest,
  jsonRequest,
  params,
  png,
  type TestWorld,
} from "../test/harness";
import type { CaseEvidence } from "./case-evidence";
import { filesPastRetention, retentionDays } from "./removal";
import { requirePermanentStore, storeIsPermanent } from "./store";
import { issueUploadPass } from "./upload-pass";

let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let reporter: AccountActor;
let otherReporter: AccountActor;
let schoolId: string;
let repairId: string;

const cookieFor = (actor: { id: string }) => ({
  cookie: `bona_session=${createSessionToken(actor.id, world.ctx.secret)}`,
});
const add = (files: File[]) =>
  caseEvidenceRoute.POST(
    formRequest(
      "POST",
      `/api/issues/${repairId}/case-evidence`,
      { document: "problem" },
      files,
      cookieFor(school),
    ),
    params({ id: repairId }),
  );
const remove = (id: string, who: Record<string, string>, reason: string) =>
  removalRoute.POST(
    jsonRequest("POST", `/api/evidence/${id}/removal`, { reason }, who),
    params({ id }),
  );
const open = (id: string) =>
  fileRoute.GET(
    jsonRequest("GET", `/api/evidence/${id}/file`, undefined, cookieFor(school)),
    params({ id }),
  );
const newReport = async (actor: Actor) =>
  (
    await createReport(world.ctx, {
      actor,
      institutionIdOrSlug: schoolId,
      category: "sanitation",
      title: "Broken tap at the Grade 1 block",
      description: "The tap does not close.",
      location: "Grade 1",
      anonymous: false,
      uploads: [],
    })
  ).id;
/** A photo from a reporter, through the public route. */
const publicPhoto = (
  id: string,
  headers: Record<string, string>,
  name = `photo-${Math.random()}`,
  purpose = "problem",
) =>
  evidenceRoute
    .POST(
      formRequest(
        "POST",
        `/api/issues/${id}/evidence`,
        { purpose },
        [png(name)],
        headers,
      ),
      params({ id }),
    )
    .then((r) => r.status);

beforeAll(async () => {
  world = await createTestWorld();
  // Before any real account exists, temporary storage is only the walk-through's.
  const vercel = { VERCEL: "1" };
  await requirePermanentStore(world.ctx.db, { kind: "disk" }, vercel);
  const join = async (token: string, name: string) =>
    sessionFor(
      await acceptInvite(world.ctx.db, {
        token,
        displayName: name,
        email: `${name.toLowerCase()}@storage.test`,
        password: "a-long-enough-password",
      }),
    ).actor;
  const first = await createInvite(world.ctx.db, {
    actor: null,
    invite: { role: "district_official", operator: true },
  });
  operator = await join(first.token, "Olwethu");
  const added = await addSchool(world.ctx.db, {
    actor: operator,
    school: {
      name: "Storage Primary School",
      town: "Sebokeng",
      district: "Sedibeng West",
      province: "gauteng",
      phase: "primary",
    },
  });
  schoolId = added.id;
  const invited = async (
    role: "school_admin" | "reporter",
    name: string,
    institutionId: string | null = null,
  ) => {
    const { token } = await createInvite(world.ctx.db, {
      actor: operator,
      invite: { role, institutionId },
    });
    return join(token, name);
  };
  school = await invited("school_admin", "Nomsa", schoolId);
  reporter = await invited("reporter", "Lerato");
  otherReporter = await invited("reporter", "Pule");
  repairId = await newReport(school);
}, 120_000);

afterEach(() => vi.unstubAllEnvs());
afterAll(() => world.close());

describe("permanent storage", () => {
  it("knows which stores keep their files", () => {
    const disk = { kind: "disk" as const };
    expect(storeIsPermanent({ kind: "blob" }, { VERCEL: "1" })).toBe(true);
    expect(storeIsPermanent(disk, { NODE_ENV: "development" })).toBe(true);
    expect(storeIsPermanent(disk, { NODE_ENV: "production" })).toBe(false);
    const said = { NODE_ENV: "production", EVIDENCE_DISK_IS_PERMANENT: "true" };
    expect(storeIsPermanent(disk, said)).toBe(true);
    // A folder on Vercel is never permanent, whatever the setting says.
    expect(storeIsPermanent(disk, { ...said, VERCEL: "1" })).toBe(false);
  });

  it("refuses a real school's file, and leaves the walk-through working", async () => {
    vi.stubEnv("VERCEL", "1");
    const store = world.ctx.store;
    world.ctx.store = { ...store, kind: "disk" };
    try {
      const refused = await add([png("would-be-lost")]);
      expect(refused.status).toBe(409);
      expect(JSON.stringify(await refused.json())).toContain("storage is not set up");
      expect(await publicPhoto(DEMO_CASE_REFERENCE, {})).toBe(201);
    } finally {
      world.ctx.store = store;
    }
  });
});

describe("what one request may carry", () => {
  it("takes one file, up to 4 MB", async () => {
    expect((await add([png("one"), png("two")])).status).toBe(422);
    const large = new File([new Uint8Array(4 * 1024 * 1024 + 1)], "large.pdf");
    const refused = await add([large]);
    expect(refused.status).toBe(422);
    expect(JSON.stringify(await refused.json())).toContain("4 MB");
  });

  it("stores a photo without its location, and fingerprints what it stored", async () => {
    const photo = await sharp({
      create: { width: 30, height: 30, channels: 3, background: "#282" },
    })
      .withExif({ IFD0: { Artist: "SECRET-OWNER" }, IFD3: { GPSLatitudeRef: "S" } })
      .jpeg()
      .toBuffer();
    const made = await add([new File([new Uint8Array(photo)], "phone.jpg")]);
    expect(made.status).toBe(201);
    const item = (await body<CaseEvidence>(made)).items.at(-1)!;
    const stored = new Uint8Array(await (await open(item.id)).arrayBuffer());
    expect(Buffer.from(stored).toString("latin1")).not.toContain("SECRET-OWNER");
    expect(await sha256Hex(stored)).toBe(item.digest);
  });
});

describe("photos from a reporter at a real school", () => {
  it("needs the report's own pass when signed out", async () => {
    const mine = await newReport(GUEST_REPORTER);
    const other = await newReport(GUEST_REPORTER);
    const { secret } = world.ctx;
    const pass = (id: string, at = Date.now()) => ({
      "x-upload-pass": issueUploadPass(id, at, secret),
    });
    expect(await publicPhoto(mine, {})).toBe(403);
    expect(await publicPhoto(mine, { "x-upload-pass": "9999999999999.forged" })).toBe(
      403,
    );
    expect(await publicPhoto(mine, pass(other))).toBe(403);
    expect(await publicPhoto(mine, pass(mine, Date.now() - 25 * 3_600_000))).toBe(403);
    expect(await publicPhoto(mine, pass(mine), "progress", "progress")).toBe(403);

    for (let i = 0; i < 3; i += 1) {
      expect(await publicPhoto(mine, pass(mine))).toBe(201);
    }
    // Three more at the same moment: two fit, the sixth does not.
    const together = await Promise.all(
      [1, 2, 3].map(() => publicPhoto(mine, pass(mine))),
    );
    expect(together.sort()).toEqual([201, 201, 409]);
  });

  it("lets a signed-in reporter add to their own report only", async () => {
    const mine = await newReport(reporter);
    expect(await publicPhoto(mine, cookieFor(reporter))).toBe(201);
    expect(await publicPhoto(mine, cookieFor(otherReporter))).toBe(403);
  });
});

describe("removing a wrong file", () => {
  it("lets only an operator delete the bytes, and keeps the record", async () => {
    const made = await body<CaseEvidence>(await add([png("a-childs-face")]));
    const item = made.items.at(-1)!;
    const why = "Shows a child who can be recognised.";
    expect((await remove(item.id, {}, why)).status).toBe(401);
    expect((await remove(item.id, cookieFor(school), why)).status).toBe(403);
    const district = world.as("district@vaalridge.demo");
    expect((await remove(item.id, district, why)).status).toBe(403);
    expect((await remove(item.id, cookieFor(operator), "no")).status).toBe(422);

    const [row] = await world.ctx.db
      .select()
      .from(schema.evidenceCommitments)
      .where(eq(schema.evidenceCommitments.id, item.id));
    expect(await world.ctx.store.get(row.storageKey)).not.toBeNull();
    expect((await remove(item.id, cookieFor(operator), why)).status).toBe(200);
    expect(await world.ctx.store.get(row.storageKey)).toBeNull();
    expect((await open(item.id)).status).toBe(404);

    const list = await body<CaseEvidence>(
      await caseEvidenceRoute.GET(
        jsonRequest("GET", "/api/x", undefined, cookieFor(school)),
        params({ id: repairId }),
      ),
    );
    const kept = list.items.find((i) => i.id === item.id)!;
    expect(kept.digest).toBe(item.digest);
    expect(kept.removedAt).toMatch(/^20/);
    expect(list.canRemove).toBe(false);
    // The reason is not shown to the repair's people, and the file cannot come back.
    expect(JSON.stringify(list)).not.toContain(why);
    expect((await add([png("a-childs-face")])).status).toBe(409);
  });

  it("counts old files only when a period is set, and deletes none", async () => {
    expect(retentionDays({})).toBeNull();
    expect(retentionDays({ EVIDENCE_RETENTION_DAYS: "365" })).toBe(365);
    const later = Date.now() + 400 * 86_400_000;
    const before = await world.ctx.db.select().from(schema.evidenceRemovals);
    expect(await filesPastRetention(world.ctx.db, 365, later)).toBeGreaterThan(0);
    expect(await world.ctx.db.select().from(schema.evidenceRemovals)).toEqual(before);
  });
});
