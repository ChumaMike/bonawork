/**
 * A person's own information: what they accepted, asking to see or delete it,
 * and that only an operator handles the request. Also the health check and
 * the scheduled jobs, which share this test's database.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POLICY_VERSION } from "@/app/privacy/policy";
import * as requestsRoute from "@/app/api/auth/data-requests/route";
import * as policiesRoute from "@/app/api/auth/policies/route";
import * as healthRoute from "@/app/api/health/route";
import * as jobsRoute from "@/app/api/health/jobs/[name]/route";

import { schema } from "../db";
import { takeSeat } from "../escrow/parties";
import { addSchool } from "../operator/schools";
import { createReport } from "../reports/create";
import {
  body,
  createTestWorld,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import { jobStates, runJob } from "../usage/jobs";
import { acceptInvite, createInvite, type AccountActor } from "./accounts";
import type { DataRequest } from "./privacy";
import { createSessionToken, sessionFor } from "./session";

let world: TestWorld;
let operator: AccountActor;
let funder: AccountActor;
let other: AccountActor;
let school: AccountActor;
let schoolId: string;

type Headers = Record<string, string>;
const cookieFor = (actor: { id: string }): Headers => ({
  cookie: `bona_session=${createSessionToken(actor.id, world.ctx.secret)}`,
});
const URL_ = "/api/auth/data-requests";
const ask = (who: Headers, json: object) =>
  requestsRoute.POST(jsonRequest("POST", URL_, json, who));
const handle = (who: Headers, json: object) =>
  requestsRoute.PATCH(jsonRequest("PATCH", URL_, json, who));
const list = (who: Headers) =>
  requestsRoute.GET(jsonRequest("GET", URL_, undefined, who));
const idOf = async (response: Response) => (await body<{ id: string }>(response)).id;

beforeAll(async () => {
  world = await createTestWorld();
  const join = async (
    invite: Parameters<typeof createInvite>[1]["invite"],
    name: string,
    by: AccountActor | null = operator,
  ) => {
    const { token } = await createInvite(world.ctx.db, {
      actor: by,
      invite: { ...invite, note: `${name}, met at the school` },
    });
    const user = await acceptInvite(world.ctx.db, {
      token,
      displayName: `${name} Surname`,
      email: `${name.toLowerCase()}@privacy.test`,
      password: "a-long-enough-password",
    });
    return sessionFor(user).actor;
  };
  operator = await join({ role: "district_official", operator: true }, "Olwethu", null);
  funder = await join({ role: "buyer" }, "Fikile");
  other = await join({ role: "buyer" }, "Other");
  schoolId = (
    await addSchool(world.ctx.db, {
      actor: operator,
      school: {
        name: "Privacy Primary School",
        town: "Sebokeng",
        district: "Sedibeng West",
        province: "gauteng",
        phase: "primary",
      },
    })
  ).id;
  school = await join({ role: "school_admin", institutionId: schoolId }, "Nomsa");
}, 120_000);
afterAll(() => world.close());

describe("the privacy notice and terms", () => {
  const get = (who: Headers) =>
    policiesRoute.GET(jsonRequest("GET", "/api/auth/policies", undefined, who));
  const accept = (who: Headers, version: string) =>
    policiesRoute.POST(jsonRequest("POST", "/api/auth/policies", { version }, who));

  it("records the version a person accepted, and no other", async () => {
    const me = cookieFor(funder);
    expect((await get({})).status).toBe(401);
    expect(await body(await get(me))).toMatchObject({ accepted: false });
    expect((await accept(me, "an-older-version")).status).toBe(409);
    expect((await accept(me, POLICY_VERSION)).status).toBe(200);
    expect((await accept(me, POLICY_VERSION)).status).toBe(200);
    expect(await body(await get(me))).toMatchObject({ accepted: true });
    const rows = await world.ctx.db.select().from(schema.policyAcceptances);
    expect(rows.map((r) => r.document).sort()).toEqual(["privacy", "terms"]);
  });
});

describe("asking for my information", () => {
  it("is handled by an operator and nobody else", async () => {
    expect((await ask({}, { kind: "see" })).status).toBe(401);
    expect((await ask(world.as("admin@thandolwethu.demo"), { kind: "see" })).status).toBe(
      403,
    );
    const id = await idOf(await ask(cookieFor(funder), { kind: "see" }));
    // Asking twice is one request.
    expect(await idOf(await ask(cookieFor(funder), { kind: "see" }))).toBe(id);
    const aboutSomeoneElse = { kind: "see", about: { email: "other@privacy.test" } };
    expect((await ask(cookieFor(funder), aboutSomeoneElse)).status).toBe(403);
    for (const who of [funder, other, school]) {
      expect((await list(cookieFor(who))).status).toBe(403);
      for (const action of ["export", "erase"]) {
        expect((await handle(cookieFor(who), { action, id })).status).toBe(403);
      }
    }
    const done = await handle(cookieFor(operator), { action: "export", id });
    const text = JSON.stringify(await body(done));
    expect(text).toContain("fikile@privacy.test");
    expect(text).not.toMatch(/scrypt|passwordHash|other@privacy/);
    const close = { action: "close", id, status: "done", outcome: "Sent by email." };
    expect((await handle(cookieFor(operator), close)).status).toBe(200);
    expect((await handle(cookieFor(operator), close)).status).toBe(409);
  });

  it("logs a request from someone without an account, then forgets their contact", async () => {
    const about = { contact: "082 000 0000" };
    const id = await idOf(await ask(cookieFor(operator), { kind: "delete", about }));
    expect((await handle(cookieFor(operator), { action: "erase", id })).status).toBe(409);
    await handle(cookieFor(operator), {
      action: "close",
      id,
      status: "done",
      outcome: "Removed the photo they asked about.",
    });
    const all = await body<DataRequest[]>(await list(cookieFor(operator)));
    expect(all.find((r) => r.id === id)).toMatchObject({ contact: null, status: "done" });
  });

  it("deletes what identifies a person, once no repair depends on them", async () => {
    const report = await createReport(world.ctx, {
      actor: school,
      institutionIdOrSlug: schoolId,
      category: "sanitation",
      title: "Broken tap at the Grade 1 block",
      description: "The tap does not close.",
      location: "Grade 1",
      anonymous: false,
      uploads: [],
    });
    await takeSeat(world.ctx.db, {
      reportIdOrReference: report.id,
      role: "funder",
      actor: funder,
    });
    const id = await idOf(await ask(cookieFor(funder), { kind: "delete" }));
    const erase = () => handle(cookieFor(operator), { action: "erase", id });
    expect((await erase()).status).toBe(409);
    await world.ctx.db
      .update(schema.reports)
      .set({ status: "verified" })
      .where(eq(schema.reports.id, report.id));
    const before = cookieFor(funder);
    expect((await erase()).status).toBe(200);

    const [user] = await world.ctx.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, funder.id));
    expect(user.publicLabel).toBe(funder.publicLabel);
    const left = JSON.stringify([
      user,
      await world.ctx.db.select().from(schema.accountLinks),
      await world.ctx.db.select().from(schema.adminAudit),
    ]);
    expect(left).not.toMatch(/fikile/i);
    expect((await ask(before, { kind: "see" })).status).toBe(401);
    // The repair still shows who held the seat, by label.
    expect(
      await world.ctx.db
        .select()
        .from(schema.caseParties)
        .where(eq(schema.caseParties.userId, funder.id)),
    ).toHaveLength(1);
  });
});

describe("health and scheduled jobs", () => {
  const cron = { "x-cron-secret": "test-cron-secret" };
  const health = (path: string, who: Headers = {}) =>
    healthRoute.GET(jsonRequest("GET", path, undefined, who));

  it("reports each part, and tests the storage only for the server's owner", async () => {
    expect(await (await health("/api/health")).json()).toMatchObject({
      status: "ok",
      email: "off",
      evidencePermanent: true,
      jobs: { email: "never_run" },
    });
    expect((await health("/api/health?deep=1")).status).toBe(403);
    expect(await (await health("/api/health?deep=1", cron)).json()).toMatchObject({
      storageTest: "ok",
      filesPastRetention: null,
    });
  });

  it("records a job's run, and says when it is late or failing", async () => {
    const run = (name: string, who: Headers) =>
      jobsRoute
        .GET(
          jsonRequest("GET", `/api/health/jobs/${name}`, undefined, who),
          params({ name }),
        )
        .then((r) => r.status);
    expect(await run("email", {})).toBe(403);
    expect(await run("nothing", cron)).toBe(404);
    expect(await run("email", cron)).toBe(200);
    expect(await run("ledger", cron)).toBe(200);
    const { db } = world.ctx;
    expect(await jobStates(db)).toMatchObject({ email: "ok", ledger: "ok" });
    const later = Date.now() + 27 * 3_600_000;
    await expect(
      runJob(db, "email", () => Promise.reject(new Error("no")), later),
    ).rejects.toThrow();
    expect((await jobStates(db, later)).email).toBe("late");
  });
});
