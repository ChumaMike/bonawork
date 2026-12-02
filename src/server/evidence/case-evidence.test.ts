/**
 * Evidence on a real repair: who may add which kind of file to which check,
 * that nothing is replaced, and who may open the private files.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sha256Hex } from "@/shared";
import * as evidenceFile from "@/app/api/evidence/[id]/file/route";
import * as caseEvidenceRoute from "@/app/api/issues/[id]/case-evidence/route";

import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { assignContractor, assignReviewer, takeSeat } from "../escrow/parties";
import { addSchool } from "../operator/schools";
import { createReport } from "../reports/create";
import {
  body,
  createTestWorld,
  formRequest,
  jsonRequest,
  notAnImage,
  params,
  png,
  type TestWorld,
} from "../test/harness";
import type { CaseEvidence } from "./case-evidence";

let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let otherSchool: AccountActor;
let funder: AccountActor;
let contractor: AccountActor;
let otherContractor: AccountActor;
let reviewer: AccountActor;
let otherReviewer: AccountActor;
let repairId: string;

const cookieFor = (actor: { id: string }) => ({
  cookie: `bona_session=${createSessionToken(actor.id, world.ctx.secret)}`,
});

async function account(
  role: Parameters<typeof createInvite>[1]["invite"]["role"],
  name: string,
  institutionId: string | null = null,
): Promise<AccountActor> {
  const { token } = await createInvite(world.ctx.db, {
    actor: operator,
    invite: { role, institutionId },
  });
  const user = await acceptInvite(world.ctx.db, {
    token,
    displayName: name,
    email: `${name.toLowerCase().replace(/\W+/g, ".")}@evidence.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}

const add = (
  who: Record<string, string>,
  fields: Record<string, string>,
  files: File[] = [png(`file-${Math.random()}`)],
) =>
  caseEvidenceRoute.POST(
    formRequest("POST", `/api/issues/${repairId}/case-evidence`, fields, files, who),
    params({ id: repairId }),
  );

const list = async (who: Record<string, string>) =>
  caseEvidenceRoute.GET(
    jsonRequest("GET", `/api/issues/${repairId}/case-evidence`, undefined, who),
    params({ id: repairId }),
  );

const file = (id: string, who: Record<string, string> = {}) =>
  evidenceFile.GET(
    jsonRequest("GET", `/api/evidence/${id}/file`, undefined, who),
    params({ id }),
  );

beforeAll(async () => {
  world = await createTestWorld();
  const { token } = await createInvite(world.ctx.db, {
    actor: null,
    invite: { role: "district_official", operator: true },
  });
  operator = sessionFor(
    await acceptInvite(world.ctx.db, {
      token,
      displayName: "Olwethu Operator",
      email: "operator@evidence.test",
      password: "a-long-enough-password",
    }),
  ).actor;
  const newSchool = (name: string) =>
    addSchool(world.ctx.db, {
      actor: operator,
      school: {
        name,
        town: "Sebokeng",
        district: "Sedibeng West",
        province: "gauteng",
        phase: "primary",
      },
    });
  const first = await newSchool("Evidence Primary School");
  const second = await newSchool("Other Primary School");
  school = await account("school_admin", "Nomsa Principal", first.id);
  otherSchool = await account("school_admin", "Other Principal", second.id);
  funder = await account("buyer", "Fikile Funder");
  contractor = await account("supplier", "Themba Plumber");
  otherContractor = await account("supplier", "Other Plumber");
  reviewer = await account("independent_reviewer", "Sipho Reviewer");
  otherReviewer = await account("independent_reviewer", "Other Reviewer");

  const report = await createReport(
    { db: world.ctx.db, ledger: world.ctx.ledger, store: world.ctx.store },
    {
      actor: school,
      institutionIdOrSlug: first.id,
      category: "sanitation",
      title: "Blocked drain behind the Grade 4 block",
      description: "The drain overflows when it rains.",
      location: "Behind Grade 4",
      anonymous: false,
      uploads: [],
    },
  );
  repairId = report.id;
  await assignContractor(world.ctx.db, {
    reportIdOrReference: repairId,
    email: "themba.plumber@evidence.test",
    actor: school,
  });
  await takeSeat(world.ctx.db, {
    reportIdOrReference: repairId,
    role: "funder",
    actor: funder,
  });
  await assignReviewer(world.ctx.db, {
    reportIdOrReference: repairId,
    reviewerId: reviewer.id,
    actor: operator,
  });
}, 120_000);

afterAll(async () => {
  await world.close();
});

describe("who may add which file", () => {
  it("lets each person add the files that are their job, and no others", async () => {
    const allowed: [string, AccountActor, Record<string, string>][] = [
      ["school problem photo", school, { document: "problem" }],
      ["school quotation", school, { document: "quotation" }],
      ["contractor quotation", contractor, { document: "quotation" }],
      ["contractor delivery", contractor, { document: "delivery", milestone: "0" }],
      ["contractor progress", contractor, { document: "progress", milestone: "1" }],
      ["contractor completion", contractor, { document: "completion", milestone: "1" }],
      ["reviewer inspection 1", reviewer, { document: "inspection", milestone: "0" }],
      ["reviewer inspection 2", reviewer, { document: "inspection", milestone: "1" }],
      ["funder payment document", funder, { document: "payment_document" }],
    ];
    for (const [what, who, fields] of allowed) {
      expect((await add(cookieFor(who), fields)).status, what).toBe(201);
    }

    const refused: [string, Record<string, string>, Record<string, string>][] = [
      ["signed out", {}, { document: "problem" }],
      [
        "contractor as reviewer",
        cookieFor(contractor),
        { document: "inspection", milestone: "0" },
      ],
      [
        "reviewer as contractor",
        cookieFor(reviewer),
        { document: "delivery", milestone: "0" },
      ],
      [
        "school as contractor",
        cookieFor(school),
        { document: "completion", milestone: "1" },
      ],
      [
        "funder as contractor",
        cookieFor(funder),
        { document: "progress", milestone: "0" },
      ],
      ["contractor as funder", cookieFor(contractor), { document: "payment_document" }],
      [
        "a contractor not named on it",
        cookieFor(otherContractor),
        { document: "delivery", milestone: "0" },
      ],
      [
        "a reviewer not assigned to it",
        cookieFor(otherReviewer),
        { document: "inspection", milestone: "0" },
      ],
      ["another school", cookieFor(otherSchool), { document: "problem" }],
      ["the operator", cookieFor(operator), { document: "problem" }],
      [
        "a test school admin",
        world.as("admin@thandolwethu.demo"),
        { document: "problem" },
      ],
    ];
    for (const [what, who, fields] of refused) {
      const response = await add(who, fields);
      expect(response.status, what).toBe(what === "signed out" ? 401 : 403);
    }
  });

  it("ties each kind of file to the check it belongs to", async () => {
    const wrong: Record<string, string>[] = [
      { document: "delivery", milestone: "1" },
      { document: "completion", milestone: "0" },
      { document: "delivery" },
    ];
    for (const fields of wrong) {
      expect((await add(cookieFor(contractor), fields)).status).toBe(422);
    }
    expect((await add(cookieFor(reviewer), { document: "inspection" })).status).toBe(422);
    expect(
      (await add(cookieFor(school), { document: "problem", milestone: "0" })).status,
    ).toBe(422);
  });

  it("checks the file by its bytes, and needs at least one", async () => {
    const fake = await add(cookieFor(school), { document: "problem" }, [notAnImage()]);
    expect(fake.status).toBe(422);
    const none = await add(cookieFor(school), { document: "problem" }, []);
    expect(none.status).toBe(422);
  });
});

describe("nothing is replaced", () => {
  it("numbers every file, stamps the server's time and refuses the same file twice", async () => {
    const before = Date.now();
    const photo = png("the-same-photo");
    const first = await add(
      cookieFor(contractor),
      { document: "progress", milestone: "0" },
      [photo],
    );
    expect(first.status).toBe(201);
    // A retried upload of the same bytes does not double up.
    const again = await add(
      cookieFor(contractor),
      { document: "progress", milestone: "0" },
      [png("the-same-photo")],
    );
    expect(again.status).toBe(409);

    const rows = await world.ctx.db
      .select()
      .from(schema.evidenceCommitments)
      .where(eq(schema.evidenceCommitments.reportId, repairId));
    const versions = rows.map((r) => r.version).sort((a, b) => a - b);
    expect(versions).toEqual(versions.map((_, i) => i + 1));
    const newest = rows.find((r) => r.version === versions.at(-1))!;
    expect(new Date(newest.createdAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(new Date(newest.createdAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect(newest.digest).toBe(
      await sha256Hex(new Uint8Array(await photo.arrayBuffer())),
    );
  });

  it("keeps the earlier file when someone corrects their own", async () => {
    const made = await body<CaseEvidence>(
      await add(cookieFor(contractor), { document: "delivery", milestone: "0" }),
    );
    const wrongOne = made.items
      .filter((i) => i.document === "delivery" && i.yours)
      .at(-1)!;
    const corrected = await body<CaseEvidence>(
      await add(cookieFor(contractor), {
        document: "delivery",
        milestone: "0",
        replaces: wrongOne.id,
      }),
    );
    const old = corrected.items.find((i) => i.id === wrongOne.id)!;
    const fresh = corrected.items.find((i) => i.replacesId === wrongOne.id)!;
    expect(old.correctedById).toBe(fresh.id);
    expect(fresh.version).toBeGreaterThan(old.version);
    // The earlier file can still be opened.
    expect((await file(old.id, cookieFor(school))).status).toBe(200);

    // Not someone else's file, and not as a different kind of file.
    const inspection = corrected.items.find((i) => i.document === "inspection")!;
    expect(
      (
        await add(cookieFor(contractor), {
          document: "delivery",
          milestone: "0",
          replaces: inspection.id,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await add(cookieFor(contractor), {
          document: "progress",
          milestone: "0",
          replaces: wrongOne.id,
        })
      ).status,
    ).toBe(422);
  });

  it("has no route that changes or deletes a file", () => {
    expect(Object.keys(caseEvidenceRoute).sort()).toEqual(["GET", "POST"]);
    expect(Object.keys(evidenceFile)).toEqual(["GET"]);
  });
});

describe("who may open the files", () => {
  it("shows the list to the repair's people only, by public label", async () => {
    for (const who of [school, funder, contractor, reviewer, operator]) {
      expect((await list(cookieFor(who))).status).toBe(200);
    }
    for (const who of [otherSchool, otherContractor, otherReviewer]) {
      expect((await list(cookieFor(who))).status).toBe(403);
    }
    expect((await list(world.as("reviewer@vaalridge.demo"))).status).toBe(403);
    expect((await list({})).status).toBe(401);

    const seen = await body<CaseEvidence>(await list(cookieFor(funder)));
    expect(JSON.stringify(seen)).not.toMatch(/Themba|Sipho|Nomsa|storageKey|evidence\//);
    expect(seen.items.find((i) => i.document === "delivery")?.addedBy).toMatch(
      /^Contractor /,
    );
    expect(seen.canAdd.map((c) => c.document)).toEqual(["payment_document"]);
    const forContractor = await body<CaseEvidence>(await list(cookieFor(contractor)));
    expect(forContractor.canAdd.map((c) => c.document)).toEqual([
      "quotation",
      "delivery",
      "progress",
      "completion",
    ]);
    expect((await body<CaseEvidence>(await list(cookieFor(operator)))).canAdd).toEqual(
      [],
    );
  });

  it("serves the bytes to those people, from any device, and to nobody else", async () => {
    const seen = await body<CaseEvidence>(await list(cookieFor(school)));
    const delivery = seen.items.find((i) => i.document === "delivery")!;

    for (const who of [school, funder, contractor, reviewer, operator]) {
      const response = await file(delivery.id, cookieFor(who));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect(await sha256Hex(bytes)).toBe(delivery.digest);
    }
    expect((await file(delivery.id)).status).toBe(401);
    for (const who of [otherSchool, otherContractor, otherReviewer]) {
      expect((await file(delivery.id, cookieFor(who))).status).toBe(403);
    }
    for (const who of ["reviewer@vaalridge.demo", "district@vaalridge.demo"]) {
      expect((await file(delivery.id, world.as(who))).status, who).toBe(403);
    }
  });

  it("keeps payment documents away from the reviewer", async () => {
    const forSchool = await body<CaseEvidence>(await list(cookieFor(school)));
    const payment = forSchool.items.find((i) => i.document === "payment_document")!;
    const forReviewer = await body<CaseEvidence>(await list(cookieFor(reviewer)));
    expect(forReviewer.items.some((i) => i.document === "payment_document")).toBe(false);
    expect((await file(payment.id, cookieFor(reviewer))).status).toBe(403);
    expect((await file(payment.id, cookieFor(contractor))).status).toBe(200);
  });
});
