/** Safety concerns: who can mark, read, hide and close one. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as issuesRoute from "@/app/api/issues/route";
import * as budgetRoute from "@/app/api/issues/[id]/budget/route";
import * as assessmentRoute from "@/app/api/issues/[id]/assessment/route";
import * as moderationRoute from "@/app/api/reports/moderation/route";
import * as reportsRoute from "@/app/api/reports/route";
import * as callsRoute from "@/app/api/reports/safety-calls/route";
import * as downloadRoute from "@/app/api/schools/workspace/download/route";
import * as workspaceRoute from "@/app/api/schools/workspace/route";
import * as markRoute from "@/app/api/schools/workspace/safety/route";
import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { listMyRepairs, listRepairsForOperator } from "../escrow/mine";
import { assignContractor, assignReviewer, requireCaseParty } from "../escrow/parties";
import { listNotifications, notifyRepair } from "../notifications";
import { addSchool } from "../operator/schools";
import { listWorkQueue } from "../procurement/queue";
import {
  body,
  createTestWorld,
  formRequest,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import type { ModerationItem } from "./moderation";
import type { SchoolWorkspace } from "./school-workspace";

const SECRET = "Siphoexample";
type List = { items: ModerationItem[]; waiting: number; safetyOpen: number };
let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let other: AccountActor;
let funder: AccountActor;
let contractor: AccountActor;
let schoolId: string;
let id: string;

const cookie = (who: { id: string }) => ({
  cookie: `bona_session=${createSessionToken(who.id, world.ctx.secret)}`,
});
async function account(
  invite: Parameters<typeof createInvite>[1]["invite"],
  name: string,
  actor: AccountActor | null = operator,
) {
  const { token } = await createInvite(world.ctx.db, { actor, invite });
  const user = await acceptInvite(world.ctx.db, {
    token,
    displayName: name,
    email: `${name}@safety.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}
const post = (
  handler: (request: never) => Promise<Response>,
  data: object,
  who?: AccountActor,
) => handler(jsonRequest("POST", "/api/x", data, who ? cookie(who) : {}) as never);
const mark = (who?: AccountActor, reportId = id) =>
  post(markRoute.POST as never, { reportId }, who);
const decide = (decision: object) =>
  post(moderationRoute.POST as never, { reportId: id, ...decision }, operator);
const call = (who?: AccountActor, phonedAt = new Date().toISOString()) =>
  post(
    callsRoute.POST as never,
    { reportId: id, service: "police", phonedAt, caseNumber: "CAS 12/12/2026" },
    who,
  );
const workspace = async () =>
  body<SchoolWorkspace>(
    await workspaceRoute.GET(
      jsonRequest("GET", "/api/schools/workspace", undefined, cookie(school)),
    ),
  );
const list = async (view: string) =>
  body<List>(
    await moderationRoute.GET(
      jsonRequest(
        "GET",
        `/api/reports/moderation?view=${view}`,
        undefined,
        cookie(operator),
      ),
    ),
  );
async function send() {
  const sent = await reportsRoute.POST(
    formRequest("POST", "/api/reports", {
      schoolId,
      category: "other",
      title: `${SECRET} is hit by a teacher`,
      description: `${SECRET} is hit by a teacher.`,
    }),
  );
  expect(sent.status).toBe(201);
  const rows = await world.ctx.db
    .select()
    .from(schema.reports)
    .where(eq(schema.reports.institutionId, schoolId));
  return rows.sort((a, b) => b.reference.localeCompare(a.reference))[0].id;
}

beforeAll(async () => {
  world = await createTestWorld();
  operator = await account({ role: "district_official", operator: true }, "boss", null);
  const add = (name: string) =>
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
  schoolId = (await add("Safe Primary")).id;
  const otherId = (await add("Other Primary")).id;
  school = await account({ role: "school_admin", institutionId: schoolId }, "school");
  other = await account({ role: "school_admin", institutionId: otherId }, "other");
  funder = await account({ role: "buyer" }, "funder");
  contractor = await account({ role: "supplier" }, "contractor");
  id = await send();
  // Priced, so a funder could see it before it is marked.
  await assessmentRoute.POST(
    jsonRequest("POST", `/api/issues/${id}/assessment`, { note: "Ok" }, cookie(school)),
    params({ id }),
  );
  const line = { quantity: 1, kind: "material", unitPriceCents: 50_000 };
  const priced = await budgetRoute.POST(
    jsonRequest(
      "POST",
      `/api/issues/${id}/budget`,
      { lines: [{ ...line, description: "Part" }] },
      cookie(school),
    ),
    params({ id }),
  );
  expect(priced.status).toBe(201);
}, 120_000);
afterAll(() => world.close());

it("lets only the report's own school mark it", async () => {
  expect((await mark()).status).toBe(401);
  for (const who of [other, funder, contractor, operator]) {
    expect((await mark(who)).status).toBe(403);
  }
  expect((await workspace()).safety).toEqual([]);
});

it("moves a marked report out of every repair list, and tells the operators", async () => {
  const approved = { title: "Public title", description: "Public words", location: "" };
  await decide({ decision: "approve", ...approved });
  expect((await listMyRepairs(world.ctx.db, funder)).map((r) => r.id)).toContain(id);
  expect((await listWorkQueue(world.ctx.db, funder)).map((r) => r.issueId)).toContain(id);

  expect((await mark(school)).status).toBe(200);
  const mine = await workspace();
  expect(mine.reports).toEqual([]);
  expect(mine.safety).toMatchObject([{ id, phoned: null }]);
  expect(mine.safety[0].description).toContain(SECRET);
  const csv = await downloadRoute.GET(
    jsonRequest("GET", "/api/schools/workspace/download", undefined, cookie(school)),
  );
  expect(await csv.text()).not.toContain(SECRET);
  expect(await listMyRepairs(world.ctx.db, funder)).toEqual([]);
  expect(await listWorkQueue(world.ctx.db, funder)).toEqual([]);
  expect(await listRepairsForOperator(world.ctx.db, operator)).toEqual([]);
  const feed = await issuesRoute.GET(
    jsonRequest("GET", `/api/issues?schoolId=${schoolId}`),
  );
  expect(await body(feed)).toEqual([]);

  const queue = await list("safety");
  expect(queue).toMatchObject({ safetyOpen: 1, items: [{ id, calls: [] }] });
  // The approved words are kept for an operator who puts the report back.
  expect(queue.items[0].decision?.publicTitle).toBe("Public title");
  expect((await list("decided")).items).toEqual([]);
  const notes = await world.ctx.db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.kind, "safety_concern"));
  expect(notes.map((n) => n.userId)).toEqual([operator.id]);
  expect(JSON.stringify(notes)).not.toContain(SECRET);
});

it("lets nobody new join it", async () => {
  const reviewer = await account({ role: "independent_reviewer" }, "reviewer");
  const refused = { code: "conflict" };
  const asFunder = { reportIdOrReference: id, role: "funder", actor: funder } as const;
  for (const whenOpen of ["pass", "take"] as const) {
    await expect(
      requireCaseParty(world.ctx.db, { ...asFunder, whenOpen }),
    ).rejects.toMatchObject(refused);
  }
  await expect(
    assignContractor(world.ctx.db, {
      reportIdOrReference: id,
      email: "contractor@safety.test",
      actor: school,
    }),
  ).rejects.toMatchObject(refused);
  await expect(
    assignReviewer(world.ctx.db, {
      reportIdOrReference: id,
      reviewerId: reviewer.id,
      actor: operator,
    }),
  ).rejects.toMatchObject(refused);
  expect(await world.ctx.db.select().from(schema.caseParties)).toEqual([]);
  const [note] = (await listNotifications(world.ctx.db, operator.id)).items.filter(
    (n) => n.kind === "safety_concern",
  );
  expect(note.href).toBe("/operator/reports");
});

it("stays open until an operator records a call", async () => {
  expect((await call()).status).toBe(401);
  for (const who of [school, funder]) expect((await call(who)).status).toBe(403);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
  expect((await call(operator, tomorrow)).status).toBe(422);
  expect((await list("safety")).safetyOpen).toBe(1);
  expect((await call(operator)).status).toBe(201);
  const queue = await list("safety");
  expect(queue.safetyOpen).toBe(0);
  expect(queue.items[0].calls).toMatchObject([{ caseNumber: "CAS 12/12/2026" }]);
  const { safety } = await workspace();
  expect(safety[0].phoned?.service).toBe("police");
  expect(JSON.stringify(safety)).not.toContain("CAS 12");
});

it("hides it from the school when an operator says so, and the school cannot undo that", async () => {
  await decide({ decision: "decline", reason: "safeguarding", hideFromSchool: true });
  expect(await workspace()).toMatchObject({ reports: [], safety: [] });
  expect((await mark(school)).status).toBe(403);
  expect((await workspace()).safety).toEqual([]);
  // Hiding is not a new concern: the recorded call still counts.
  expect((await list("safety")).safetyOpen).toBe(0);
});

it("goes back to the repairs when an operator approves it, and opens again if marked again", async () => {
  await decide({ decision: "approve", title: "Tap", description: "Tap", location: "" });
  const mine = await workspace();
  expect(mine.safety).toEqual([]);
  expect(mine.reports.map((r) => r.id)).toEqual([id]);
  expect((await call(operator)).status).toBe(409);
  // An operator's own mark is hidden from the school unless they share it.
  await new Promise((resolve) => setTimeout(resolve, 5));
  await decide({ decision: "decline", reason: "safeguarding" });
  expect((await workspace()).safety).toEqual([]);
  expect((await list("safety")).safetyOpen).toBe(1);
  await decide({ decision: "decline", reason: "safeguarding", hideFromSchool: false });
  expect((await workspace()).safety).toHaveLength(1);
});

it("keeps a repair under way with its people, without the words", async () => {
  id = await send();
  await world.ctx.db.insert(schema.caseParties).values({
    id: crypto.randomUUID(),
    reportId: id,
    userId: contractor.id,
    role: "contractor",
    createdAt: new Date().toISOString(),
  });
  await notifyRepair(world.ctx.db, id, { type: "contractor_named" });
  const noteTitle = async () =>
    (await listNotifications(world.ctx.db, contractor.id)).items.find(
      (n) => n.repair?.id === id,
    )?.repair?.title;
  expect(await noteTitle()).toContain(SECRET);
  // The school cannot use a mark to bury a repair that has begun.
  expect((await mark(school)).status).toBe(409);
  await decide({ decision: "decline", reason: "safeguarding" });
  const theirs = await listMyRepairs(world.ctx.db, contractor);
  expect(theirs.map((r) => [r.id, r.title])).toEqual([[id, "Problem reported"]]);
  // A note sent before the mark no longer shows the words.
  expect(await noteTitle()).toBe("Problem reported");
  const { reports } = await workspace();
  expect(reports.map((r) => [r.id, r.title])).toEqual([[id, "Problem reported"]]);
  expect(JSON.stringify(reports)).not.toContain(SECRET);
});
