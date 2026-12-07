/** Contractor quotes: who may send, read and answer one, and when it is too late. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as quotesRoute from "@/app/api/repairs/[id]/quotes/route";

import type { AccountActor } from "../auth/accounts";
import { schema } from "../db";
import { assignContractor, assignReviewer } from "../escrow/parties";
import { addCaseEvidence } from "../evidence/case-evidence";
import { checkUploads } from "../evidence/validate";
import {
  body,
  createTestWorld,
  jsonRequest,
  params,
  png,
  type TestWorld,
} from "../test/harness";
import { repairPeople, type RepairPeople } from "../test/repair-people";
import { decideQuote, listQuotes, sendQuote, type RepairQuotes } from "./index";

let world: TestWorld;
let people: RepairPeople;
let funder: AccountActor;
let reviewer: AccountActor;
let rival: AccountActor;

const lines = (price: number) => [
  {
    description: "Toilet cistern",
    quantity: 2,
    kind: "material" as const,
    unitPriceCents: price,
  },
  {
    description: "Plumber, one day",
    quantity: 1,
    kind: "service" as const,
    unitPriceCents: 150_000,
  },
];
const send = (id: string, actor = people.contractor, price = 80_000) =>
  sendQuote(world.ctx.db, { reportIdOrReference: id, actor, lines: lines(price) });
const read = (id: string, actor: AccountActor) =>
  listQuotes(world.ctx.db, { reportIdOrReference: id, actor });
const budgetOf = async (id: string) =>
  (
    await world.ctx.db
      .select()
      .from(schema.repairBudgets)
      .where(eq(schema.repairBudgets.reportId, id))
  )[0];

beforeAll(async () => {
  world = await createTestWorld();
  people = await repairPeople(world, "quotes");
  funder = await people.account("buyer", "Fikile Funder");
  reviewer = await people.account("independent_reviewer", "Sipho Reviewer");
  rival = await people.account("supplier", "Rival Builder");
}, 60_000);
afterAll(() => world.close());

describe("contractor quotes", () => {
  it("is sent by the named contractor only", async () => {
    const id = await people.repair("Leaking cisterns");
    for (const who of [rival, people.school, funder, people.operator]) {
      await expect(send(id, who)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(await send(id)).toMatchObject({ version: 1, totalCents: 310_000 });
    const unnamed = await people.repair("Nobody named", false);
    await expect(send(unnamed)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("keeps every version, and counts a repeated send once", async () => {
    const id = await people.repair("Broken taps");
    const first = await send(id);
    expect((await send(id)).id).toBe(first.id);
    await decideQuote(world.ctx.db, {
      reportIdOrReference: id,
      actor: people.school,
      action: "ask_changes",
      quoteId: first.id,
      reason: "Please use the smaller cistern.",
    });
    expect(await budgetOf(id)).toBeUndefined();
    const second = await send(id, people.contractor, 60_000);
    await decideQuote(world.ctx.db, {
      reportIdOrReference: id,
      actor: people.school,
      action: "accept",
      quoteId: second.id,
      check1Days: 10,
      check2Days: 20,
    });
    expect(await budgetOf(id)).toMatchObject({
      totalCents: 270_000,
      materialsCents: 108_000,
      completionCents: 162_000,
      check1Days: 10,
      confirmedBy: people.school.id,
    });
    const seen = await read(id, people.school);
    expect(seen.quotes.map((q) => [q.version, q.status])).toEqual([
      [2, "accepted"],
      [1, "changes_asked"],
    ]);
    expect(seen.quotes[1].reason).toBe("Please use the smaller cistern.");
    expect(JSON.stringify(seen)).not.toContain("Themba");
  });

  it("is answered by the repair's own school, once, on the version it was shown", async () => {
    const id = await people.repair("Cracked basin");
    const first = await send(id);
    const other = await people.account(
      "school_admin",
      "Other Principal",
      (await people.newSchool("Other Primary")).id,
    );
    const accept = (actor: AccountActor, quoteId: string) =>
      decideQuote(world.ctx.db, {
        reportIdOrReference: id,
        actor,
        action: "accept",
        quoteId,
      });
    for (const who of [other, people.contractor, funder, people.operator]) {
      await expect(accept(who, first.id)).rejects.toMatchObject({ code: "forbidden" });
    }
    const second = await send(id, people.contractor, 90_000);
    await expect(accept(people.school, first.id)).rejects.toMatchObject({
      code: "conflict",
    });
    await accept(people.school, second.id);
    await expect(accept(people.school, second.id)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("hides unaccepted quotes from the funder and reviewer, and all from strangers", async () => {
    const id = await people.repair("Blocked drain");
    const quote = await send(id);
    await assignReviewer(world.ctx.db, {
      reportIdOrReference: id,
      reviewerId: reviewer.id,
      actor: people.operator,
    });
    expect((await read(id, reviewer)).quotes).toEqual([]);
    for (const who of [funder, rival]) {
      await expect(read(id, who)).rejects.toMatchObject({ code: "forbidden" });
    }
    await decideQuote(world.ctx.db, {
      reportIdOrReference: id,
      actor: people.school,
      action: "accept",
      quoteId: quote.id,
    });
    expect((await read(id, reviewer)).quotes).toHaveLength(1);
  });

  it("drops a replaced contractor's quote, and keeps it from the new one", async () => {
    const id = await people.repair("Loose gutter");
    const quote = await send(id);
    await assignContractor(world.ctx.db, {
      reportIdOrReference: id,
      email: people.emailOf("Rival Builder"),
      actor: people.school,
    });
    await expect(
      decideQuote(world.ctx.db, {
        reportIdOrReference: id,
        actor: people.school,
        action: "accept",
        quoteId: quote.id,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(send(id)).rejects.toMatchObject({ code: "forbidden" });
    expect((await read(id, rival)).quotes).toEqual([]);
  });

  it("changes nothing once money is locked", async () => {
    const id = await people.repair("Broken window");
    const quote = await send(id);
    await people.steps(id, [["create"]]);
    await expect(send(id, people.contractor, 1_000)).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(
      decideQuote(world.ctx.db, {
        reportIdOrReference: id,
        actor: people.school,
        action: "accept",
        quoteId: quote.id,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      assignContractor(world.ctx.db, {
        reportIdOrReference: id,
        email: people.emailOf("Rival Builder"),
        actor: people.school,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await read(id, people.school)).toMatchObject({
      closed: true,
      can: { send: false, decide: false },
    });
    expect(await budgetOf(id)).toBeUndefined();
  });

  it("attaches only the contractor's own quotation on the same repair", async () => {
    const id = await people.repair("Damp wall");
    const elsewhere = await people.repair("Another damp wall");
    const add = async (reportId: string, actor: AccountActor, label: string) =>
      (
        await addCaseEvidence(
          { db: world.ctx.db, store: world.ctx.store },
          {
            reportIdOrReference: reportId,
            actor,
            document: "quotation",
            milestone: null,
            uploads: await checkUploads([png(label)], 1),
          },
        )
      )[0].id;
    const withFile = (evidenceId: string) =>
      sendQuote(world.ctx.db, {
        reportIdOrReference: id,
        actor: people.contractor,
        lines: lines(50_000),
        evidenceId,
      });
    await expect(
      withFile(await add(elsewhere, people.contractor, "a")),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(withFile(await add(id, people.school, "b"))).rejects.toMatchObject({
      code: "invalid_input",
    });
    const mine = await add(id, people.contractor, "c");
    expect((await withFile(mine)).evidenceId).toBe(mine);
  });

  it("works over the route, acknowledges the report, and keeps test accounts out", async () => {
    const id = await people.repair("Broken gate");
    const call = (
      method: "GET" | "POST" | "PATCH",
      headers: Record<string, string>,
      payload?: unknown,
    ) =>
      quotesRoute[method](
        jsonRequest(method, "/api/repairs/x/quotes", payload, headers),
        params({ id }),
      );
    expect((await call("GET", {})).status).toBe(401);
    expect((await call("GET", world.as("admin@thandolwethu.demo"))).status).toBe(403);
    const sent = await call("POST", people.cookie(people.contractor), {
      lines: lines(70_000),
    });
    expect(sent.status).toBe(201);
    const quoteId = (await body<RepairQuotes>(sent)).quotes[0].id;
    const vague = await call("PATCH", people.cookie(people.school), {
      action: "ask_changes",
      quoteId,
      reason: "no",
    });
    expect(vague.status).toBe(422);
    const accepted = await call("PATCH", people.cookie(people.school), {
      action: "accept",
      quoteId,
    });
    expect(accepted.status).toBe(200);
    const [report] = await world.ctx.db
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, id));
    expect(report.status).toBe("acknowledged");
    const notes = await world.ctx.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.reportId, id));
    expect(notes.map((n) => n.kind)).toEqual(
      expect.arrayContaining(["quote_sent", "quote_accepted"]),
    );
  });
});
