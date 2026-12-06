/** Reports without an account: limits, the bot trap, and never sending twice. */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as reportsRoute from "@/app/api/reports/route";
import * as sttRoute from "@/app/api/voice/stt/route";
import { schema } from "../db";
import { body, createTestWorld, formRequest, type TestWorld } from "../test/harness";
import { countGuestReport, readReportLimits } from "./limits";

let world: TestWorld;
let sampleId: string;
let realId: string;
let quietId: string;

beforeAll(async () => {
  world = await createTestWorld();
  const [sample] = await world.ctx.db.select().from(schema.institutions);
  sampleId = sample.id;
  const add = async (slug: string, participation: "participating" | "invited") => {
    const id = randomUUID();
    await world.ctx.db.insert(schema.institutions).values({
      ...sample,
      id,
      slug,
      name: slug,
      externalRef: slug,
      participation,
      sample: false,
    });
    return id;
  };
  realId = await add("real-one", "participating");
  quietId = await add("not-taking-part", "invited");
}, 120_000);
afterAll(() => world.close());

const send = (extra: Record<string, string> = {}, headers: Record<string, string> = {}) =>
  reportsRoute.POST(
    formRequest(
      "POST",
      "/api/reports",
      {
        schoolId: realId,
        category: "water",
        title: "No water",
        description: "The taps are dry.",
        ...extra,
      },
      [],
      headers,
    ),
  );
const made = () =>
  world.ctx.db
    .select()
    .from(schema.reports)
    .where(eq(schema.reports.institutionId, realId));

it("makes one report for one key, however often and however fast it is sent", async () => {
  const submissionKey = randomUUID();
  const sent = await Promise.all([send({ submissionKey }), send({ submissionKey })]);
  sent.push(await send({ submissionKey }));
  const references = await Promise.all(
    sent.map(async (r) => (await body<{ reference: string }>(r)).reference),
  );
  expect(new Set(references).size).toBe(1);
  expect(references[0]).toMatch(/^BB-\d{4}-\d{6}$/);
  expect(await made()).toHaveLength(1);
});

it("refuses a script that fills the hidden field", async () => {
  expect((await send({ leave_empty: "http://spam.example" })).status).toBe(422);
  expect(await made()).toHaveLength(1);
});

it("refuses a report to a school that is not taking part", async () => {
  const response = await send({ schoolId: quietId });
  expect(response.status).toBe(409);
  expect(await response.text()).toContain("0800 202 933");
});

it("keeps a walk-through account out of a real school's reports", async () => {
  expect((await send({}, world.as("admin@thandolwethu.demo"))).status).toBe(403);
  const [reporter] = await world.ctx.db
    .select()
    .from(schema.users)
    .where(eq(schema.users.role, "reporter"));
  expect((await send({}, world.as(reporter.email))).status).toBe(403);
});

it("limits one address by the hour and one school by the day, and stores no address", async () => {
  const limits = { perIpHour: 2, perIpDay: 3, perSchoolDay: 4 };
  const now = Date.parse("2027-02-01T10:00:00Z");
  const count = (ip: string, at = now) =>
    countGuestReport(world.ctx.db, {
      ip,
      secret: world.ctx.secret,
      institutionId: sampleId,
      now: at,
      limits,
    });
  await count("41.0.0.1");
  await count("41.0.0.1");
  await expect(count("41.0.0.1")).rejects.toMatchObject({ code: "rate_limited" });
  await count("41.0.0.2");
  await count("41.0.0.3");
  await expect(count("41.0.0.4")).rejects.toThrow(/This school has had many/);
  const rows = JSON.stringify(await world.ctx.db.select().from(schema.reportLimits));
  expect(rows).not.toContain("41.0.0");
  // Three days later the old counts are gone.
  await count("41.0.0.1", now + 3 * 86_400_000);
  const left = await world.ctx.db.select().from(schema.reportLimits);
  expect(left.every((r) => r.window.startsWith("2027-02-04"))).toBe(true);
});

it("applies the limit on the route", async () => {
  const ip = { "x-forwarded-for": "41.9.9.9" };
  const { perIpHour } = readReportLimits({});
  let last = 201;
  for (let i = 0; i <= perIpHour; i++) last = (await send({}, ip)).status;
  expect(last).toBe(429);
});

it("keeps speak-to-report for people who are signed in", async () => {
  const response = await sttRoute.POST(formRequest("POST", "/api/voice/stt", {}));
  expect(response.status).toBe(401);
});
