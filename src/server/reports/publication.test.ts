/**
 * A child's name in a report at a real school must not reach the public by any
 * road. `SECRET` stands in for the name; each test asks one road for it.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as adminQueue from "@/app/api/admin/queue/route";
import * as assessmentRoute from "@/app/api/issues/[id]/assessment/route";
import * as issueRoute from "@/app/api/issues/[id]/route";
import * as issuesRoute from "@/app/api/issues/route";
import * as similarRoute from "@/app/api/issues/similar/route";
import * as receiptRoute from "@/app/api/receipts/[reference]/route";
import * as moderationRoute from "@/app/api/reports/moderation/route";
import * as reportsRoute from "@/app/api/reports/route";
import * as schoolRoute from "@/app/api/schools/[schoolId]/route";
import * as verifyRoute from "@/app/api/verify/evidence/route";
import { askAssistant, ground } from "../ai/assistant";
import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { addSchool } from "../operator/schools";
import {
  body,
  createTestWorld,
  formRequest,
  jsonRequest,
  params,
  png,
  type TestWorld,
} from "../test/harness";
import { requireReport } from "./common";
import { mayReadDocument } from "./publication";

const SECRET = "Lindiwexample";
let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let otherSchool: AccountActor;
let funder: AccountActor;
let schoolId: string;
let id: string;
let reference: string;
let digest: string;

const cookie = (who: { id: string }) => ({
  cookie: `bona_session=${createSessionToken(who.id, world.ctx.secret)}`,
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
  return sessionFor(
    await acceptInvite(world.ctx.db, {
      token,
      displayName: name,
      email: `${name}@publication.test`,
      password: "a-long-enough-password",
    }),
  ).actor;
}

const addTestSchool = (name: string) =>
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

const decide = (decision: object, who: { id: string } | null = operator) =>
  moderationRoute.POST(
    jsonRequest(
      "POST",
      "/api/reports/moderation",
      { reportId: id, ...decision },
      who ? cookie(who) : {},
    ),
  );

const readIssue = async (headers: Record<string, string> = {}) =>
  (
    await issueRoute.GET(
      jsonRequest("GET", `/api/issues/${id}`, undefined, headers),
      params({ id }),
    )
  ).text();

beforeAll(async () => {
  world = await createTestWorld();
  const { token } = await createInvite(world.ctx.db, {
    actor: null,
    invite: { role: "district_official", operator: true },
  });
  operator = sessionFor(
    await acceptInvite(world.ctx.db, {
      token,
      displayName: "Operator",
      email: "operator@publication.test",
      password: "a-long-enough-password",
    }),
  ).actor;
  schoolId = (await addTestSchool("Kgomotsego Primary School")).id;
  const other = await addTestSchool("Neighbouring Primary School");
  school = await account("school_admin", "principal", schoolId);
  otherSchool = await account("school_admin", "neighbour", other.id);
  funder = await account("buyer", "funder");
  const sent = await reportsRoute.POST(
    formRequest(
      "POST",
      "/api/reports",
      {
        schoolId,
        category: "sanitation",
        title: `${SECRET} fell in the toilets`,
        description: `${SECRET} in Grade 2 fell because the floor is broken.`,
        location: `Next to ${SECRET}'s class`,
      },
      [png("floor")],
    ),
  );
  expect(sent.status).toBe(201);
  const text = await sent.text();
  expect(text).not.toContain(SECRET);
  const [report] = await world.ctx.db
    .select()
    .from(schema.reports)
    .where(eq(schema.reports.institutionId, schoolId));
  ({ id, reference } = report);
  const [file] = await world.ctx.db
    .select()
    .from(schema.evidenceCommitments)
    .where(eq(schema.evidenceCommitments.reportId, id));
  digest = file.digest;
  // The school writes the name in a note too.
  const noted = await assessmentRoute.POST(
    jsonRequest(
      "POST",
      `/api/issues/${id}/assessment`,
      { note: `${SECRET}'s parents were phoned.` },
      cookie(school),
    ),
    params({ id }),
  );
  expect(noted.status).toBe(200);
  // The school reads its own report back in full.
  expect(await noted.text()).toContain(`${SECRET} fell in the toilets`);
}, 120_000);

afterAll(() => world.close());

describe("before an operator decides", () => {
  it("shows the school, category, date and reference in the feed, and no wording", async () => {
    const response = await issuesRoute.GET(
      jsonRequest("GET", `/api/issues?schoolId=${schoolId}`),
    );
    const [item] = await body<Record<string, string>[]>(response);
    expect(item).toMatchObject({
      reference,
      schoolName: "Kgomotsego Primary School",
      category: "sanitation",
      title: "Toilets and sanitation problem",
      location: "",
      publication: "waiting",
    });
    expect(item.createdAt).toBeTruthy();
    expect(JSON.stringify(item)).not.toContain(SECRET);
  });

  it("search does not find a report by its private words", async () => {
    const response = await issuesRoute.GET(
      jsonRequest("GET", `/api/issues?query=${SECRET}`),
    );
    expect(await body(response)).toEqual([]);
  });

  it("keeps the report page, its timeline and event notes free of the words", async () => {
    const text = await readIssue();
    expect(text).toContain("The school took the report on.");
    expect(text).not.toContain(SECRET);
  });

  it("keeps the school page free of the words", async () => {
    const response = await schoolRoute.GET(
      jsonRequest("GET", `/api/schools/${schoolId}`),
      params({ schoolId }),
    );
    const text = await response.text();
    expect(text).toContain("Toilets and sanitation problem");
    expect(text).not.toContain(SECRET);
  });

  it("similar reports never match on, or return, the private words", async () => {
    const ask = (text: string, category?: string) =>
      similarRoute.POST(
        jsonRequest("POST", "/api/issues/similar", { schoolId, text, category }),
      );
    expect(await body(await ask(SECRET))).toEqual([]);
    const sameKind = await (await ask("broken floor", "sanitation")).text();
    expect(sameKind).toContain(reference);
    expect(sameKind).not.toContain(SECRET);
  });

  it("keeps the receipt free of the words", async () => {
    const response = await receiptRoute.GET(
      jsonRequest("GET", `/api/receipts/${reference}`),
      params({ reference }),
    );
    const text = await response.text();
    expect(text).toContain(reference);
    expect(text).not.toContain(SECRET);
  });

  it("keeps the verifier's lookup by file fingerprint free of the words", async () => {
    const response = await verifyRoute.GET(
      jsonRequest("GET", `/api/verify/evidence?digest=${digest}`),
    );
    const text = await response.text();
    expect(text).toContain(reference);
    expect(text).not.toContain(SECRET);
  });

  it("gives Bona AI nothing to repeat, with or without a model", async () => {
    const question = `What happened to the toilets in ${reference} at Kgomotsego?`;
    expect(JSON.stringify(await ground(world.ctx.db, question))).not.toContain(SECRET);
    let prompt = "";
    await askAssistant(
      {
        db: world.ctx.db,
        model: "test",
        generate: async (input) => {
          prompt = input.prompt;
          return JSON.stringify({ text: "It is waiting.", issueIds: [] });
        },
      },
      { question },
    );
    expect(prompt).toContain(reference);
    expect(prompt).not.toContain(SECRET);
  });

  it("does not allow the proof document to be read by outsiders", async () => {
    const report = await requireReport(world.ctx.db, id);
    const may = (viewer: string | null, type = "report") =>
      mayReadDocument(world.ctx.db, report, type, viewer);
    expect(await may(null)).toBe(false);
    expect(await may(funder.id)).toBe(false);
    expect(await may(school.id)).toBe(true);
    expect(await may(operator.id)).toBe(true);
  });

  it("shows the original to the school and operators, not to other accounts", async () => {
    expect(await readIssue(cookie(school))).toContain(SECRET);
    expect(await readIssue(cookie(operator))).toContain(SECRET);
    for (const who of [otherSchool, funder]) {
      expect(await readIssue(cookie(who))).not.toContain(SECRET);
    }
    // The walk-through's accounts are open to everyone.
    for (const email of ["district@vaalridge.demo", "reviewer@vaalridge.demo"]) {
      expect(await readIssue(world.as(email)), email).not.toContain(SECRET);
    }
  });
});

describe("deciding", () => {
  const approve = {
    decision: "approve",
    title: "Broken floor in the toilets",
    description: "The floor is broken and a learner fell.",
    location: "Grade 2 toilets",
  };

  it("is refused to everyone but an operator, the school included", async () => {
    expect((await decide(approve, null)).status).toBe(401);
    for (const who of [school, otherSchool, funder]) {
      expect((await decide(approve, who)).status).toBe(403);
    }
    const list = await moderationRoute.GET(
      jsonRequest("GET", "/api/reports/moderation", undefined, cookie(school)),
    );
    expect(list.status).toBe(403);
    expect(await readIssue()).toContain('"publication":"waiting"');
  });

  it("lists the report with its own words for the operator", async () => {
    const response = await moderationRoute.GET(
      jsonRequest("GET", "/api/reports/moderation", undefined, cookie(operator)),
    );
    const list = await body<{ waiting: number; items: { title: string }[] }>(response);
    expect(list.waiting).toBe(1);
    expect(list.items[0].title).toContain(SECRET);
  });

  it("publishes edited wording and keeps the original private and unchanged", async () => {
    const before = await requireReport(world.ctx.db, id);
    expect((await decide(approve)).status).toBe(200);
    const text = await readIssue();
    expect(text).toContain("Broken floor in the toilets");
    expect(text).toContain("Grade 2 toilets");
    expect(text).not.toContain(SECRET);
    const after = await requireReport(world.ctx.db, id);
    expect(after).toEqual(before);
    expect(await mayReadDocument(world.ctx.db, after, "report", null)).toBe(false);
    const found = await issuesRoute.GET(
      jsonRequest("GET", "/api/issues?query=broken%20floor"),
    );
    expect(await found.text()).toContain(reference);
  });

  it("opens the report's proof document only when its exact words were approved", async () => {
    const report = await requireReport(world.ctx.db, id);
    const { title, description, location } = report;
    await decide({ decision: "approve", title, description, location });
    expect(await mayReadDocument(world.ctx.db, report, "report", null)).toBe(true);
    // Notes written later were never checked.
    expect(await mayReadDocument(world.ctx.db, report, "repair_claim", null)).toBe(false);
  });

  it("takes a declined report out of every list and hides a safeguarding one from the school", async () => {
    expect((await decide({ decision: "decline", reason: "spam" })).status).toBe(200);
    expect(await readIssue(cookie(school))).toContain(SECRET);
    await decide({ decision: "decline", reason: "safeguarding", note: "Phoned 116" });
    const feed = await issuesRoute.GET(
      jsonRequest("GET", `/api/issues?schoolId=${schoolId}`),
    );
    expect(await body(feed)).toEqual([]);
    const page = await schoolRoute.GET(
      jsonRequest("GET", `/api/schools/${schoolId}`),
      params({ schoolId }),
    );
    expect(await page.text()).not.toContain("Toilets and sanitation problem");
    const text = await readIssue();
    expect(text).not.toContain(SECRET);
    // The public cannot tell a safeguarding decision from any other.
    expect(text).not.toMatch(/safeguarding|Phoned/);
    expect(await readIssue(cookie(school))).not.toContain(SECRET);
    const queue = await adminQueue.GET(
      jsonRequest("GET", "/api/admin/queue", undefined, cookie(school)),
    );
    expect(await queue.text()).not.toContain(SECRET);
    expect(await readIssue(cookie(operator))).toContain(SECRET);
  });

  it("records each decision without the report's words", async () => {
    const entries = await world.ctx.db
      .select()
      .from(schema.adminAudit)
      .where(eq(schema.adminAudit.subjectId, id));
    expect(entries.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });
});
