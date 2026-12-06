/** Private wording in proof documents, budgets, work lists and photos. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as fileRoute from "@/app/api/evidence/[id]/file/route";
import * as assessmentRoute from "@/app/api/issues/[id]/assessment/route";
import * as budgetRoute from "@/app/api/issues/[id]/budget/route";
import * as documentRoute from "@/app/api/issues/[id]/documents/[recordId]/route";
import * as reportsRoute from "@/app/api/reports/route";
import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { listMyRepairs } from "../escrow/mine";
import { addSchool } from "../operator/schools";
import { listWorkQueue } from "../procurement/queue";
import {
  createTestWorld,
  formRequest,
  jsonRequest,
  params,
  png,
  type TestWorld,
} from "../test/harness";
import { actorOf, requireReport } from "./common";
import { decidePublication } from "./moderation";

const SECRET = "Lindiwexample";
let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let funder: AccountActor;
let seated: AccountActor;
let testBuyer: Record<string, string>;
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
    email: `${name}@private.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}
const proof = async (headers: Record<string, string> = {}) =>
  (
    await documentRoute.GET(
      jsonRequest("GET", `/api/issues/${id}/documents/${id}`, undefined, headers),
      params({ id, recordId: id }),
    )
  ).text();
const budget = async (headers: Record<string, string> = {}) =>
  (
    await budgetRoute.GET(
      jsonRequest("GET", `/api/issues/${id}/budget`, undefined, headers),
      params({ id }),
    )
  ).text();

beforeAll(async () => {
  world = await createTestWorld();
  const [buyer] = await world.ctx.db
    .select()
    .from(schema.users)
    .where(eq(schema.users.role, "buyer"));
  testBuyer = world.as(buyer.email);
  operator = await account({ role: "district_official", operator: true }, "boss", null);
  const { id: schoolId } = await addSchool(world.ctx.db, {
    actor: operator,
    school: {
      name: "Private Primary",
      town: "Sebokeng",
      district: "Sedibeng West",
      province: "gauteng",
      phase: "primary",
    },
  });
  school = await account({ role: "school_admin", institutionId: schoolId }, "school");
  funder = await account({ role: "buyer" }, "funder");
  seated = await account({ role: "supplier" }, "seated");
  const sent = await reportsRoute.POST(
    formRequest(
      "POST",
      "/api/reports",
      {
        schoolId,
        category: "water",
        title: `${SECRET} broke the tap`,
        description: `${SECRET} broke the tap.`,
      },
      [png("tap")],
    ),
  );
  expect(sent.status).toBe(201);
  const [report] = await world.ctx.db
    .select()
    .from(schema.reports)
    .where(eq(schema.reports.institutionId, schoolId));
  id = report.id;
  await assessmentRoute.POST(
    jsonRequest("POST", `/api/issues/${id}/assessment`, { note: "Ok" }, cookie(school)),
    params({ id }),
  );
  const line = { quantity: 1, kind: "material", unitPriceCents: 50_000 };
  const priced = await budgetRoute.POST(
    jsonRequest(
      "POST",
      `/api/issues/${id}/budget`,
      { lines: [{ ...line, description: `Tap for ${SECRET}` }] },
      cookie(school),
    ),
    params({ id }),
  );
  expect(priced.status).toBe(201);
  await world.ctx.db.insert(schema.caseParties).values({
    id: crypto.randomUUID(),
    reportId: id,
    userId: seated.id,
    role: "contractor",
    createdAt: new Date().toISOString(),
  });
}, 120_000);
afterAll(() => world.close());

it("gives the proof document and the parts only to the school and seated people", async () => {
  for (const headers of [{}, cookie(funder), testBuyer]) {
    expect(await proof(headers)).not.toContain(SECRET);
    expect(await budget(headers)).not.toContain(SECRET);
  }
  expect(await proof()).toContain('"commitment"');
  expect(await budget(cookie(funder))).toContain("50000");
  for (const who of [school, seated]) {
    expect(await proof(cookie(who))).toContain(SECRET);
    expect(await budget(cookie(who))).toContain(SECRET);
  }
});

it("shows a funder looking for a repair its price, not its private title", async () => {
  const [open] = await listMyRepairs(world.ctx.db, funder);
  expect(open).toMatchObject({ id, title: "Water problem", stage: "needs_funder" });
  expect(open.totalCents).toBeGreaterThan(0);
  expect((await listMyRepairs(world.ctx.db, school))[0].title).toContain(SECRET);
  expect((await listMyRepairs(world.ctx.db, seated))[0].title).toContain(SECRET);
});

it("keeps real reports out of a test buyer's work queue, and the words out of a real one's", async () => {
  const [buyer] = await world.ctx.db
    .select()
    .from(schema.users)
    .where(eq(schema.users.role, "buyer"));
  expect(buyer.email).toMatch(/\.demo$/);
  const test = await listWorkQueue(world.ctx.db, {
    ...actorOf(buyer),
    institutionId: null,
  });
  expect(test.map((i) => i.issueId)).not.toContain(id);
  const real = await listWorkQueue(world.ctx.db, funder);
  expect(real.map((i) => [i.issueId, i.title])).toEqual([[id, "Water problem"]]);
});

it("closes a safeguarding report's photos along with its words", async () => {
  const [photo] = await world.ctx.db
    .select()
    .from(schema.evidenceCommitments)
    .where(eq(schema.evidenceCommitments.reportId, id));
  const open = async (who: AccountActor) =>
    (
      await fileRoute.GET(
        jsonRequest("GET", `/api/evidence/${photo.id}/file`, undefined, cookie(who)),
        params({ id: photo.id }),
      )
    ).status;
  expect(await open(seated)).toBe(200);
  await decidePublication(world.ctx.db, {
    reportId: (await requireReport(world.ctx.db, id)).id,
    actor: operator,
    decision: { decision: "decline", reason: "safeguarding" },
  });
  expect(await open(seated)).toBe(403);
  expect(await open(funder)).toBe(403);
  expect(await open(operator)).toBe(200);
});
