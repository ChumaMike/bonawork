/** Workspaces, the printed report, stepping down, and the operator's pages. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as countsRoute from "@/app/api/operator/counts/route";
import * as healthRoute from "@/app/api/operator/health/route";
import * as operatorRepairsRoute from "@/app/api/operator/repairs/route";
import * as schoolsRoute from "@/app/api/operator/schools/route";
import * as conflictRoute from "@/app/api/repairs/[id]/conflict/route";
import * as reportRoute from "@/app/api/repairs/[id]/report/route";
import * as summaryRoute from "@/app/api/repairs/summary/route";
import * as workRoute from "@/app/api/repairs/work/route";

import type { AccountActor } from "../auth/accounts";
import { schema } from "../db";
import { bankStageOf } from "../escrow/mine";
import { assignReviewer, findCaseParty, takeSeat } from "../escrow/parties";
import type { RepairPage } from "../operator/repairs";
import {
  body,
  createTestWorld,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import { repairPeople, type RepairPeople } from "../test/repair-people";
import { toCsv } from "./csv";
import type { CheckPayment, RepairPayment } from "./payments";
import type { FunderSummary, RepairReport } from "./report";
import type { WorkRepair } from "./work";

let world: TestWorld;
let people: RepairPeople;
let funder: AccountActor;
let otherFunder: AccountActor;
let reviewer: AccountActor;
let stranger: AccountActor;
/** Funded, Check 1 turned down once. */
let repairId: string;

const get = (
  handler: (request: Request, ctx: never) => Promise<Response>,
  path: string,
  who: AccountActor | null,
  id?: string,
) =>
  handler(
    jsonRequest("GET", path, undefined, who ? people.cookie(who) : {}),
    params(id ? { id } : {}) as never,
  );
const work = async (who: AccountActor) =>
  body<WorkRepair[]>(await get(workRoute.GET, "/api/repairs/work", who));
const assign = (id: string, who: AccountActor) =>
  assignReviewer(world.ctx.db, {
    reportIdOrReference: id,
    reviewerId: who.id,
    actor: people.operator,
  });

beforeAll(async () => {
  world = await createTestWorld();
  people = await repairPeople(world, "repairs");
  funder = await people.account("buyer", "Fikile Funder");
  otherFunder = await people.account("buyer", "Other Funder");
  reviewer = await people.account("independent_reviewer", "Sipho Reviewer");
  stranger = await people.account("independent_reviewer", "Stranger Reviewer");
  repairId = await people.repair("Lerato fell in the toilet block");
  await people.price(repairId);
  await assign(repairId, reviewer);
  await people.steps(repairId, [["create"], ["activate"], ["claim", 0]]);
  await takeSeat(world.ctx.db, {
    reportIdOrReference: repairId,
    role: "funder",
    actor: funder,
  });
  await world.ctx.db.insert(schema.checkRejections).values({
    id: crypto.randomUUID(),
    reportId: repairId,
    index: 0,
    reviewerId: reviewer.id,
    reasons: "The second cistern is not there.",
    claimCount: 1,
    createdAt: new Date().toISOString(),
  });
}, 60_000);
afterAll(() => world.close());

describe("my work", () => {
  it("shows each seated person both checks, and the reviewer no money", async () => {
    const mine = (await work(people.contractor)).find((r) => r.id === repairId);
    expect(mine?.checks?.[0]).toMatchObject({
      work: "fix_needed",
      payment: "committed",
      amountCents: 200_000,
      fix: { text: "The second cistern is not there." },
    });
    const seen = (await work(reviewer)).find((r) => r.id === repairId);
    expect(seen?.checks?.[0]).toMatchObject({ amountCents: null, payment: null });
    expect(seen?.checks?.[0].visits).toHaveLength(1);
  });

  it("gives nothing on a repair to people who are not on it", async () => {
    for (const who of [otherFunder, stranger, people.school, people.operator]) {
      expect((await work(who)).find((r) => r.id === repairId)).toBeUndefined();
    }
    expect((await get(workRoute.GET, "/api/repairs/work", null)).status).toBe(401);
    const open = await people.repair("Open repair");
    await people.price(open);
    const offered = (await work(otherFunder)).find((r) => r.id === open);
    expect(offered).toMatchObject({ yours: null, checks: null, quote: null });
  });
});

describe("the bank stages", () => {
  const check = (over: Partial<CheckPayment>): CheckPayment => ({
    state: "committed",
    work: "waiting",
    claims: 0,
    amountCents: 1,
    receivedCents: null,
    deadline: null,
    objectUntil: null,
    payBy: null,
    late: false,
    next: null,
    ...over,
  });
  const stage = (one: Partial<CheckPayment>, two = {}, over = {}) =>
    bankStageOf({ status: "acknowledged" }, {
      committedAt: "",
      started: true,
      ended: false,
      totalCents: 2,
      checks: [check(one), check(two)],
      ...over,
    } satisfies RepairPayment);

  it("follow the first check the contractor has not confirmed", () => {
    expect(stage({}, {}, { started: false }).stage).toBe("needs_start");
    expect(stage({ state: "payment_due", work: "signed", next: "funder" })).toEqual({
      stage: "payment_due",
      check: 1,
      next: "funder",
    });
    const done = { state: "contractor_confirmed", work: "signed" } as const;
    expect(stage(done, { work: "asked", next: "school" })).toMatchObject({
      stage: "needs_school",
      check: 2,
    });
    expect(stage(done, { work: "objected", next: "operator" }).stage).toBe("disputed");
    expect(stage(done, done).stage).toBe("finished");
  });
});

describe("the printed report", () => {
  const open = (who: AccountActor | null) =>
    get(reportRoute.GET, "/api/repairs/x/report", who, repairId);

  it("opens for the repair's people only", async () => {
    for (const who of [people.school, people.contractor, funder, reviewer]) {
      expect((await open(who)).status).toBe(200);
    }
    for (const who of [otherFunder, stranger]) expect((await open(who)).status).toBe(403);
    expect((await open(null)).status).toBe(401);
  });

  it("holds no names, no written words, and no money steps for the reviewer", async () => {
    const text = await (await open(funder)).text();
    for (const hidden of ["Lerato", "Themba", "Sipho", "second cistern"]) {
      expect(text).not.toContain(hidden);
    }
    expect(text).toContain(reviewer.publicLabel);
    expect(text).toContain("The test money was locked");
    const seen = await body<RepairReport>(await open(reviewer));
    expect(seen.steps.some((s) => s.money)).toBe(false);
    expect(seen.checks[0].payment).toBeNull();
  });
});

describe("the funder's summary", () => {
  it("covers their own repairs, for funders only", async () => {
    const path = "/api/repairs/summary";
    const mine = await body<FunderSummary>(await get(summaryRoute.GET, path, funder));
    expect(mine.repairs.map((r) => [r.id, r.totalCents])).toEqual([[repairId, 500_000]]);
    const other = await body<FunderSummary>(
      await get(summaryRoute.GET, path, otherFunder),
    );
    expect(other.repairs).toEqual([]);
    expect((await get(summaryRoute.GET, path, people.contractor)).status).toBe(403);
    const csv = await get(summaryRoute.GET, `${path}?format=csv`, funder);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(await csv.text()).not.toContain("Lerato");
  });

  it("cannot carry a spreadsheet formula", () => {
    expect(toCsv([["=1+1", 'say "hi"', -5, null]])).toBe(`﻿'=1+1,"say ""hi""",-5,\r\n`);
  });
});

describe("a reviewer who knows someone", () => {
  const stepDown = (who: AccountActor, id: string) =>
    conflictRoute.POST(
      jsonRequest(
        "POST",
        "/api/repairs/x/conflict",
        { knows: "contractor", note: "My cousin." },
        people.cookie(who),
      ),
      params({ id }),
    );

  it("gives up the seat, tells the operators, and cannot come back", async () => {
    const id = await people.repair("Broken door");
    await people.price(id);
    await assign(id, reviewer);
    for (const who of [stranger, people.contractor, people.school]) {
      expect((await stepDown(who, id)).status).toBe(403);
    }
    expect((await stepDown(reviewer, id)).status).toBe(200);
    expect(await findCaseParty(world.ctx.db, id, "reviewer")).toBeNull();
    await expect(assign(id, reviewer)).rejects.toMatchObject({ code: "conflict" });
    const notes = await world.ctx.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.reportId, id));
    const told = notes.filter((n) => n.kind === "reviewer_stepped_down");
    expect(told.map((n) => n.userId)).toEqual([people.operator.id]);
    expect(told[0].body).not.toContain("cousin");
    await assign(id, stranger);
  });
});

describe("the operator's pages", () => {
  const board = async (query: string) =>
    body<RepairPage & { reviewers: { id: string; open: number }[] }>(
      await get(
        operatorRepairsRoute.GET,
        `/api/operator/repairs${query}`,
        people.operator,
      ),
    );

  it("list what needs an operator, and leave unpriced reports out of it", async () => {
    const unpriced = await people.repair("Only a report");
    const waiting = await people.repair("Needs a reviewer");
    await people.price(waiting);
    const needs = await board("?show=needs");
    const ids = needs.repairs.map((r) => r.id);
    expect(ids).toContain(waiting);
    expect(ids).not.toContain(unpriced);
    expect(ids).not.toContain(repairId);
    expect(needs.repairs.every((r) => r.needsReviewer)).toBe(true);
    const counts = await body<{ repairs: number }>(
      await get(countsRoute.GET, "/api/operator/counts", people.operator),
    );
    expect(counts.repairs).toBe(needs.total);
    expect(needs.reviewers.find((r) => r.id === reviewer.id)?.open).toBe(1);
    expect((await board("?q=only%20a%20rep")).repairs.map((r) => r.id)).toEqual([
      unpriced,
    ]);
    expect((await board("?q=%25")).total).toBe(0);
  });

  it("come 25 at a time", async () => {
    const { institutions } = schema;
    const [school] = await world.ctx.db
      .select()
      .from(institutions)
      .where(eq(institutions.id, people.schoolId));
    await world.ctx.db.insert(institutions).values(
      Array.from({ length: 30 }, (_, i) => ({
        ...school,
        id: crypto.randomUUID(),
        slug: `paged-${i}`,
        name: `Paged School ${String(i).padStart(2, "0")}`,
        externalRef: null,
      })),
    );
    const page = async (query: string) =>
      get(schoolsRoute.GET, `/api/operator/schools${query}`, people.operator);
    const first = await page("?q=paged");
    expect(first.headers.get("x-total-count")).toBe("30");
    expect(await body<unknown[]>(first)).toHaveLength(25);
    expect(await body<unknown[]>(await page("?q=paged&offset=25"))).toHaveLength(5);
  });

  it("are closed to everyone else", async () => {
    for (const who of [people.school, funder, reviewer]) {
      for (const handler of [
        operatorRepairsRoute.GET,
        schoolsRoute.GET,
        healthRoute.GET,
        countsRoute.GET,
      ]) {
        expect((await get(handler, "/api/operator/x", who)).status).toBe(403);
      }
    }
    const health = await get(healthRoute.GET, "/api/operator/health", people.operator);
    expect(health.status).toBe(200);
  });
});
