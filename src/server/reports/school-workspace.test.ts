/** The school's own page and its download: the right school, and nobody else. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as reportsRoute from "@/app/api/reports/route";
import * as downloadRoute from "@/app/api/schools/workspace/download/route";
import * as workspaceRoute from "@/app/api/schools/workspace/route";
import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { addSchool } from "../operator/schools";
import {
  body,
  createTestWorld,
  formRequest,
  jsonRequest,
  type TestWorld,
} from "../test/harness";
import { decidePublication } from "./moderation";
import type { SchoolWorkspace } from "./school-workspace";

let world: TestWorld;
let operator: AccountActor;
let ours: AccountActor;
let theirs: AccountActor;
let funder: AccountActor;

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
    email: `${name}@workspace.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}
const read = (headers: Record<string, string>) =>
  workspaceRoute.GET(jsonRequest("GET", "/api/schools/workspace", undefined, headers));
const download = (headers: Record<string, string>) =>
  downloadRoute.GET(
    jsonRequest("GET", "/api/schools/workspace/download", undefined, headers),
  );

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
  const a = await add("Our Primary");
  const b = await add("Their Primary");
  ours = await account({ role: "school_admin", institutionId: a.id }, "ours");
  theirs = await account({ role: "school_admin", institutionId: b.id }, "theirs");
  funder = await account({ role: "buyer" }, "funder");
  const sent = await reportsRoute.POST(
    formRequest("POST", "/api/reports", {
      schoolId: a.id,
      category: "water",
      title: '=HYPERLINK("http://bad.example")',
      description: "The tap runs all day.",
      location: "Block B",
      submissionKey: randomUUID(),
    }),
  );
  expect(sent.status).toBe(201);
}, 120_000);
afterAll(() => world.close());

it("shows a school its own reports in full at once, and its team", async () => {
  const mine = await body<SchoolWorkspace>(await read(cookie(ours)));
  expect(mine.reports).toHaveLength(1);
  expect(mine.reports[0]).toMatchObject({
    status: "new",
    publication: "waiting",
    description: "The tap runs all day.",
    publicTitle: "Water problem",
  });
  expect(mine.team).toMatchObject([{ name: "ours", you: true }]);
  const other = await body<SchoolWorkspace>(await read(cookie(theirs)));
  expect(other.reports).toEqual([]);
});

it("refuses everyone who is not a school, for the page and the download", async () => {
  for (const get of [read, download]) {
    expect((await get({})).status).toBe(401);
    expect((await get(cookie(funder))).status).toBe(403);
    expect((await get(cookie(operator))).status).toBe(403);
  }
});

it("downloads a file a spreadsheet cannot run as a formula", async () => {
  const response = await download(cookie(ours));
  expect(response.headers.get("content-type")).toContain("text/csv");
  expect(await response.text()).toContain(`"'=HYPERLINK(""http://bad.example"")"`);
});

it("leaves out a report an operator kept from the school", async () => {
  const [report] = (await body<SchoolWorkspace>(await read(cookie(ours)))).reports;
  await decidePublication(world.ctx.db, {
    reportId: report.id,
    actor: operator,
    decision: { decision: "decline", reason: "safeguarding" },
  });
  expect((await body<SchoolWorkspace>(await read(cookie(ours)))).reports).toEqual([]);
  expect(await (await download(cookie(ours))).text()).not.toContain("HYPERLINK");
  expect(await world.ctx.db.select().from(schema.reportModeration)).toHaveLength(1);
});
