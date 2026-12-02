/**
 * In-app notifications: the right person hears about each step, once, in
 * words that give nothing private away, and only reads their own.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as notificationsRoute from "@/app/api/notifications/route";
import * as partiesRoute from "@/app/api/issues/[id]/parties/route";
import * as operatorRepairsRoute from "@/app/api/operator/repairs/route";

import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { takeSeat } from "../escrow/parties";
import { addSchool } from "../operator/schools";
import { createReport } from "../reports/create";
import { DEMO_CASE_REFERENCE } from "../seed";
import {
  body,
  createTestWorld,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import { listNotifications, notifyRepair, type PublicNotification } from "./index";

let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let funder: AccountActor;
let contractor: AccountActor;
let reviewer: AccountActor;
let outsider: AccountActor;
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
    email: `${name.toLowerCase().replace(/\W+/g, ".")}@notes.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}

const notesOf = async (who: { id: string }) =>
  (await listNotifications(world.ctx.db, who.id)).items;
const kinds = async (who: { id: string }) =>
  (await notesOf(who)).map((n) => n.kind).sort();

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
      email: "operator@notes.test",
      password: "a-long-enough-password",
    }),
  ).actor;
  const added = await addSchool(world.ctx.db, {
    actor: operator,
    school: {
      name: "Notes Primary School",
      town: "Sebokeng",
      district: "Sedibeng West",
      province: "gauteng",
      phase: "primary",
    },
  });
  school = await account("school_admin", "Nomsa Principal", added.id);
  funder = await account("buyer", "Fikile Funder");
  contractor = await account("supplier", "Themba Plumber");
  reviewer = await account("independent_reviewer", "Sipho Reviewer");
  outsider = await account("supplier", "Other Plumber");
  const report = await createReport(
    { db: world.ctx.db, ledger: world.ctx.ledger, store: world.ctx.store },
    {
      actor: school,
      institutionIdOrSlug: added.id,
      category: "sanitation",
      title: "Blocked drain behind the Grade 4 block",
      description: "The drain overflows when it rains.",
      location: "Behind Grade 4",
      anonymous: false,
      uploads: [],
    },
  );
  repairId = report.id;
}, 120_000);

afterAll(async () => {
  await world.close();
});

describe("who hears about what", () => {
  it("tells the contractor when the school names them, through the route", async () => {
    const response = await partiesRoute.POST(
      jsonRequest(
        "POST",
        `/api/issues/${repairId}/parties`,
        { role: "contractor", email: "themba.plumber@notes.test" },
        cookieFor(school),
      ),
      params({ id: repairId }),
    );
    expect(response.status).toBe(201);
    expect(await kinds(contractor)).toEqual(["contractor_named"]);
    expect(await kinds(outsider)).toEqual([]);
    expect(await kinds(school)).toEqual([]);
  });

  it("follows the repair step by step", async () => {
    await takeSeat(world.ctx.db, {
      reportIdOrReference: repairId,
      role: "funder",
      actor: funder,
    });
    await notifyRepair(world.ctx.db, repairId, { type: "money_locked" });
    expect(await kinds(contractor)).toEqual(["contractor_named", "money_locked"]);
    expect(await kinds(school)).toEqual(["money_locked"]);
    expect(await kinds(funder)).toEqual([]);

    // Check 1 is asked for before a reviewer is assigned: the operators hear.
    await notifyRepair(world.ctx.db, repairId, { type: "check_asked", index: 0 });
    expect(await kinds(operator)).toEqual(["check_asked"]);
    expect(await kinds(reviewer)).toEqual([]);

    // Assigned through the route, with Check 1 already waiting.
    await world.ctx.db.insert(schema.repairBudgets).values({
      reportId: repairId,
      totalCents: 500_000,
      materialsCents: 300_000,
      completionCents: 200_000,
      lines: [],
      confirmedBy: school.id,
      confirmedAt: new Date().toISOString(),
    });
    // The money is locked and the contractor has asked for Check 1.
    const now = new Date().toISOString();
    await world.ctx.db.insert(schema.escrowCases).values({
      id: randomUUID(),
      reportId: repairId,
      escrowAddress: `escrow-${randomUUID()}`,
      vaultAddress: "vault",
      caseHash: "00",
      termsHash: "00",
      funderAddress: "funder",
      funderKind: "wallet",
      contractorAddress: "contractor",
      schoolAddress: "school",
      reviewerAddress: "reviewer",
      trancheAmounts: ["300000", "200000"],
      challengeSeconds: 60,
      transactions: [
        { step: "activate", signature: "sig-activate", at: now },
        { step: "claim", index: 0, signature: "sig-claim-0", at: now },
      ],
      createdAt: now,
      updatedAt: now,
    });
    const assigned = await operatorRepairsRoute.POST(
      jsonRequest(
        "POST",
        "/api/operator/repairs",
        { repairId, reviewerId: reviewer.id },
        cookieFor(operator),
      ),
    );
    expect(assigned.status).toBe(200);
    expect(await kinds(reviewer)).toEqual(["reviewer_assigned"]);

    await notifyRepair(world.ctx.db, repairId, { type: "check_signed", index: 0 });
    await notifyRepair(world.ctx.db, repairId, { type: "check_released", index: 0 });
    await notifyRepair(world.ctx.db, repairId, { type: "check_asked", index: 1 });
    await notifyRepair(world.ctx.db, repairId, { type: "school_confirmed_finished" });
    expect(await kinds(school)).toEqual([
      "check_asked",
      "check_released",
      "check_signed",
      "money_locked",
    ]);
    expect(await kinds(funder)).toEqual(["check_released", "check_signed"]);
    expect(await kinds(reviewer)).toEqual([
      "reviewer_assigned",
      "school_confirmed_finished",
    ]);
    expect(await kinds(outsider)).toEqual([]);
  });

  it("never repeats a note for the same event", async () => {
    const before = (await notesOf(school)).length;
    for (let i = 0; i < 3; i += 1) {
      await notifyRepair(world.ctx.db, repairId, { type: "check_signed", index: 0 });
    }
    expect((await notesOf(school)).length).toBe(before);
    // Check 2 is a different event.
    await notifyRepair(world.ctx.db, repairId, { type: "check_signed", index: 1 });
    expect((await notesOf(school)).length).toBe(before + 1);
  });

  it("sends nothing for a walk-through repair, and never throws", async () => {
    const [{ n: before }] = (
      (await world.ctx.db.execute(
        `SELECT count(*)::int AS n FROM notifications`,
      )) as unknown as { rows: { n: number }[] }
    ).rows;
    await notifyRepair(world.ctx.db, DEMO_CASE_REFERENCE, { type: "money_locked" });
    await notifyRepair(world.ctx.db, "no-such-repair", { type: "money_locked" });
    const [{ n: after }] = (
      (await world.ctx.db.execute(
        `SELECT count(*)::int AS n FROM notifications`,
      )) as unknown as { rows: { n: number }[] }
    ).rows;
    expect(after).toBe(before);
  });
});

describe("what a note says, and who reads it", () => {
  it("names the repair and nothing private", async () => {
    const all = [
      ...(await notesOf(school)),
      ...(await notesOf(funder)),
      ...(await notesOf(contractor)),
      ...(await notesOf(reviewer)),
      ...(await notesOf(operator)),
    ];
    expect(all.length).toBeGreaterThan(8);
    const text = JSON.stringify(all);
    expect(text).not.toMatch(/Themba|Sipho|Nomsa|Fikile|Olwethu|@notes\.test/);
    expect(text).not.toMatch(/R\s?\d|\d{3,}\s?cents|500[ ,]?000/);
    for (const note of all) {
      expect(note.repair?.reference).toMatch(/^BB-/);
      expect(note.href).toBe(`/issues/${repairId}/escrow`);
    }
    const assigned = (await notesOf(reviewer)).find(
      (n) => n.kind === "reviewer_assigned",
    )!;
    expect(assigned.body).toBe("Check 1 is ready for your visit now.");
  });

  it("serves each person only their own, and marks only their own as read", async () => {
    const get = (headers: Record<string, string> = {}) =>
      notificationsRoute.GET(
        jsonRequest("GET", "/api/notifications", undefined, headers),
      );
    expect((await get()).status).toBe(401);
    const mine = await body<{ unread: number; items: PublicNotification[] }>(
      await get(cookieFor(contractor)),
    );
    expect(mine.unread).toBe(mine.items.length);
    expect(mine.items.every((n) => n.kind !== "reviewer_assigned")).toBe(true);
    expect(
      (await body<{ items: unknown[] }>(await get(cookieFor(outsider)))).items,
    ).toEqual([]);

    // The outsider tries to mark the contractor's notes as read.
    const stolen = await notificationsRoute.POST(
      jsonRequest(
        "POST",
        "/api/notifications",
        { ids: mine.items.map((n) => n.id) },
        cookieFor(outsider),
      ),
    );
    expect(stolen.status).toBe(200);
    expect((await listNotifications(world.ctx.db, contractor.id)).unread).toBe(
      mine.unread,
    );

    const one = await body<{ unread: number }>(
      await notificationsRoute.POST(
        jsonRequest(
          "POST",
          "/api/notifications",
          { ids: [mine.items[0].id] },
          cookieFor(contractor),
        ),
      ),
    );
    expect(one.unread).toBe(mine.unread - 1);
    const all = await body<{ unread: number }>(
      await notificationsRoute.POST(
        jsonRequest("POST", "/api/notifications", {}, cookieFor(contractor)),
      ),
    );
    expect(all.unread).toBe(0);
    const rows = await world.ctx.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, contractor.id));
    expect(rows.every((r) => r.readAt !== null)).toBe(true);
  });
});
