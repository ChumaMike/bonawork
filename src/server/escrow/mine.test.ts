/**
 * "My repairs" for real accounts: an operator adds a school, the school opens
 * a repair, and each account sees only the repairs it works on (or that are
 * open to it), with the stage and whose move it is.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as budgetRoute from "@/app/api/issues/[id]/budget/route";
import * as repairClaimRoute from "@/app/api/issues/[id]/repair-claim/route";
import * as mineRoute from "@/app/api/repairs/mine/route";
import * as schoolsRoute from "@/app/api/operator/schools/route";

import type { EscrowTxRecord } from "../../../database/schema";
import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { createReport } from "../reports/create";
import {
  body,
  createTestWorld,
  formRequest,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import { listMyRepairs, listRepairsForOperator, stageOf } from "./mine";
import {
  assignContractor,
  assignReviewer,
  requireCaseParty,
  requireSchoolSaidFinished,
} from "./parties";

let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let funder: AccountActor;
let contractor: AccountActor;
let reviewer: AccountActor;
let schoolId: string;
let repairId: string;

const cookieFor = (actor: AccountActor) => ({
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
    email: `${name.toLowerCase().replace(/\W+/g, ".")}@mine.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}

async function record(step: EscrowTxRecord["step"], index?: 0 | 1) {
  const [row] = await world.ctx.db
    .select()
    .from(schema.escrowCases)
    .where(eq(schema.escrowCases.reportId, repairId));
  await world.ctx.db
    .update(schema.escrowCases)
    .set({
      transactions: [
        ...row.transactions,
        {
          step,
          index,
          signature: `sig-${step}-${index ?? ""}`,
          at: new Date().toISOString(),
        },
      ],
    })
    .where(eq(schema.escrowCases.id, row.id));
}

const mine = (actor: AccountActor) => listMyRepairs(world.ctx.db, actor);
const one = async (actor: AccountActor) =>
  (await mine(actor)).find((r) => r.id === repairId);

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
      email: "operator@mine.test",
      password: "a-long-enough-password",
    }),
  ).actor;
}, 60_000);

afterAll(async () => {
  await world.close();
});

describe("a real repair, from a new school to the last check", () => {
  it("starts with an operator adding the school", async () => {
    const payload = {
      name: "Sizwe Primary School",
      town: "Sebokeng",
      district: "Sedibeng West",
      province: "gauteng",
      phase: "primary",
      externalRef: "700123456",
    };
    const refused = await schoolsRoute.POST(
      jsonRequest(
        "POST",
        "/api/operator/schools",
        payload,
        world.as("admin@thandolwethu.demo"),
      ),
    );
    expect(refused.status).toBe(403);

    const made = await schoolsRoute.POST(
      jsonRequest("POST", "/api/operator/schools", payload, cookieFor(operator)),
    );
    expect(made.status).toBe(201);
    const created = await body<{ id: string; slug: string }>(made);
    expect(created.slug).toBe("sizwe-primary-school");
    schoolId = created.id;

    const again = await schoolsRoute.POST(
      jsonRequest("POST", "/api/operator/schools", payload, cookieFor(operator)),
    );
    expect(again.status).toBe(409);

    school = await account("school_admin", "Nomsa Principal", schoolId);
    funder = await account("buyer", "Fikile Funder");
    contractor = await account("supplier", "Themba Plumber");
    reviewer = await account("independent_reviewer", "Sipho Reviewer");
    expect(await mine(school)).toEqual([]);
  });

  it("lets the school open a repair for itself, and not for another school", async () => {
    const deps = { db: world.ctx.db, ledger: world.ctx.ledger, store: world.ctx.store };
    const input = {
      actor: school,
      category: "sanitation" as const,
      title: "Blocked drain behind the Grade 4 block",
      description: "The drain overflows when it rains.",
      location: "Behind Grade 4",
      anonymous: false,
      uploads: [],
    };
    const [other] = await world.ctx.db
      .select()
      .from(schema.institutions)
      .where(eq(schema.institutions.slug, "khanyisa-primary"));
    await expect(
      createReport(deps, { ...input, institutionIdOrSlug: other.id }),
    ).rejects.toMatchObject({ code: "forbidden" });
    // A funder still cannot open a report.
    await expect(
      createReport(deps, { ...input, actor: funder, institutionIdOrSlug: schoolId }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const report = await createReport(deps, { ...input, institutionIdOrSlug: schoolId });
    repairId = report.id;

    const listed = await one(school);
    expect(listed).toMatchObject({
      title: input.title,
      school: "Sizwe Primary School",
      stage: "needs_prices",
      yours: "school",
      yourMove: true,
      totalCents: null,
    });
    // Nobody else sees it yet: no prices, no seats.
    for (const who of [funder, contractor, reviewer])
      expect(await one(who)).toBeUndefined();
  });

  it("opens to funders once the school has confirmed prices", async () => {
    await world.ctx.db.insert(schema.repairBudgets).values({
      reportId: repairId,
      totalCents: 500_000,
      materialsCents: 300_000,
      completionCents: 200_000,
      lines: [],
      confirmedBy: school.id,
      confirmedAt: new Date().toISOString(),
    });
    expect(await one(school)).toMatchObject({ stage: "needs_funder", yourMove: false });
    expect(await one(funder)).toMatchObject({
      stage: "needs_funder",
      yours: null,
      yourMove: true,
      totalCents: 500_000,
    });
    expect(await one(contractor)).toBeUndefined();
  });

  it("belongs to the funder who takes the seat, and leaves other funders' lists", async () => {
    const other = await account("buyer", "Other Funder");
    await requireCaseParty(world.ctx.db, {
      reportIdOrReference: repairId,
      role: "funder",
      actor: funder,
      takeIfOpen: true,
    });
    expect(await one(funder)).toMatchObject({ yours: "funder", yourMove: true });
    expect(await one(other)).toBeUndefined();
  });

  it("shows on the contractor's list once the school names them", async () => {
    await assignContractor(world.ctx.db, {
      reportIdOrReference: repairId,
      email: "themba.plumber@mine.test",
      actor: school,
    });
    const listed = await one(contractor);
    expect(listed).toMatchObject({ yours: "contractor", yourMove: false });
    expect(listed?.seats.contractor).toMatch(/^Contractor C-/);
    expect(JSON.stringify(listed)).not.toContain("Themba");
  });

  it("moves through both checks, saying whose move it is", async () => {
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
      createdAt: now,
      updatedAt: now,
    });
    expect(await one(funder)).toMatchObject({ stage: "funding", yourMove: true });

    await record("activate");
    expect(await one(contractor)).toMatchObject({
      stage: "needs_claim",
      check: 1,
      yourMove: true,
    });
    expect(await one(funder)).toMatchObject({ yourMove: false });
    expect(await one(reviewer)).toBeUndefined();

    await record("claim", 0);
    // No reviewer picks their own work: until the operator assigns one, the
    // repair is on no reviewer's list and nobody can start the check.
    expect(await one(reviewer)).toBeUndefined();
    await expect(
      requireCaseParty(world.ctx.db, {
        reportIdOrReference: repairId,
        role: "reviewer",
        actor: reviewer,
        whenOpen: "take_on_sample",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    const board = await listRepairsForOperator(world.ctx.db, operator);
    expect(board.find((r) => r.id === repairId)).toMatchObject({
      stage: "needs_check",
      needsReviewer: true,
      reviewerId: null,
    });

    // Only an operator assigns, and never a reviewer attached to the school.
    await expect(
      assignReviewer(world.ctx.db, {
        reportIdOrReference: repairId,
        reviewerId: reviewer.id,
        actor: school,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    const insider = await account("independent_reviewer", "Inside Reviewer", schoolId);
    await expect(
      assignReviewer(world.ctx.db, {
        reportIdOrReference: repairId,
        reviewerId: insider.id,
        actor: operator,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      assignReviewer(world.ctx.db, {
        reportIdOrReference: repairId,
        reviewerId: funder.id,
        actor: operator,
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    await assignReviewer(world.ctx.db, {
      reportIdOrReference: repairId,
      reviewerId: reviewer.id,
      actor: operator,
    });
    expect(await one(reviewer)).toMatchObject({
      stage: "needs_check",
      check: 1,
      yours: "reviewer",
      yourMove: true,
    });
    expect(await one(insider)).toBeUndefined();
    expect(
      (await listRepairsForOperator(world.ctx.db, operator)).find(
        (r) => r.id === repairId,
      ),
    ).toMatchObject({ needsReviewer: false, reviewerId: reviewer.id });
    await record("verify", 0);
    for (const who of [school, funder, contractor, reviewer]) {
      expect(await one(who)).toMatchObject({
        stage: "waiting_release",
        check: 1,
        yourMove: true,
      });
    }

    await record("release", 0);
    expect(await one(contractor)).toMatchObject({ stage: "needs_claim", check: 2 });
    await record("claim", 1);
    // Check 2 ends the job: the school says it is finished before the reviewer signs.
    expect(await one(school)).toMatchObject({
      stage: "needs_school",
      check: 2,
      yourMove: true,
    });
    expect(await one(reviewer)).toMatchObject({ stage: "needs_school", yourMove: false });
    await expect(
      requireSchoolSaidFinished(world.ctx.db, {
        reportIdOrReference: repairId,
        index: 1,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    // Check 1 never waits for the school.
    await requireSchoolSaidFinished(world.ctx.db, {
      reportIdOrReference: repairId,
      index: 0,
    });

    await world.ctx.db
      .update(schema.reports)
      .set({ status: "repair_claimed" })
      .where(eq(schema.reports.id, repairId));
    expect(await one(reviewer)).toMatchObject({
      stage: "needs_check",
      check: 2,
      yourMove: true,
    });
    expect(await one(school)).toMatchObject({ stage: "needs_check", yourMove: false });
    await requireSchoolSaidFinished(world.ctx.db, {
      reportIdOrReference: repairId,
      index: 1,
    });

    await record("verify", 1);
    await record("release", 1);
    for (const who of [school, funder, contractor, reviewer]) {
      expect(await one(who)).toMatchObject({
        stage: "finished",
        check: null,
        yourMove: false,
      });
    }
  });

  it("answers over the route, only when signed in", async () => {
    const signedOut = await mineRoute.GET(jsonRequest("GET", "/api/repairs/mine"));
    expect(signedOut.status).toBe(401);
    const listed = await body<{ id: string }[]>(
      await mineRoute.GET(
        jsonRequest("GET", "/api/repairs/mine", undefined, cookieFor(contractor)),
      ),
    );
    expect(listed.map((r) => r.id)).toEqual([repairId]);
  });

  it("leaves the walk-through's test repair off every real list", async () => {
    // The seeded test accounts have repairs; a real funder never sees the walk-through copy.
    const titles = (await mine(funder)).map((r) => r.title);
    expect(titles).not.toContain("Leaking toilets in the Grade 3 block");
  });
});

describe("the school's two confirmations", () => {
  it("acknowledges the report when prices are confirmed, so the finish step is accepted", async () => {
    const deps = { db: world.ctx.db, ledger: world.ctx.ledger, store: world.ctx.store };
    const report = await createReport(deps, {
      actor: school,
      institutionIdOrSlug: schoolId,
      category: "buildings",
      title: "Broken window panes in Grade 5B",
      description: "Three panes are broken.",
      location: "Grade 5B",
      anonymous: false,
      uploads: [],
    });
    expect(report.status).toBe("submitted");

    const priced = await budgetRoute.POST(
      jsonRequest(
        "POST",
        "/api/issues/x/budget",
        {
          lines: [
            {
              description: "Window pane",
              quantity: 3,
              kind: "material",
              unitPriceCents: 32000,
            },
            {
              description: "Glazier labour",
              quantity: 3,
              kind: "service",
              unitPriceCents: 45000,
            },
          ],
        },
        cookieFor(school),
      ),
      params({ id: report.id }),
    );
    expect(priced.status).toBe(201);
    const [acknowledged] = await world.ctx.db
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, report.id));
    expect(acknowledged.status).toBe("acknowledged");

    // The ledger has the acknowledgement already, so the school's "finished" is not refused.
    const finished = await repairClaimRoute.POST(
      formRequest(
        "POST",
        "/api/issues/x/repair-claim",
        { note: "All three panes are replaced." },
        [],
        cookieFor(school),
      ),
      params({ id: report.id }),
    );
    expect(finished.status).toBe(200);
    const [claimed] = await world.ctx.db
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, report.id));
    expect(claimed.status).toBe("repair_claimed");
  });
});

describe("stageOf", () => {
  it("reads a refund and a declined report", () => {
    expect(stageOf({ status: "rejected" }, null, null)).toEqual({
      stage: "closed",
      check: null,
    });
    expect(stageOf({ status: "submitted" }, null, null).stage).toBe("needs_prices");
  });
});
