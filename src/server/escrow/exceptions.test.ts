/**
 * When a repair does not go to plan: a check not approved, an objection and
 * its decision, funding that was never completed, and the times that govern
 * them. Solana is a stand-in here; the devnet journey is e2e/pilot.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as decideRoute from "@/app/api/issues/[id]/escrow/dispute/decide/route";
import * as disputeRoute from "@/app/api/issues/[id]/escrow/dispute/route";
import * as rejectRoute from "@/app/api/issues/[id]/escrow/reject/route";
import * as exceptionsRoute from "@/app/api/issues/[id]/exceptions/route";

import type { EscrowTxRecord } from "../../../database/schema";
import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { listNotifications } from "../notifications";
import { addSchool } from "../operator/schools";
import { loadBundle } from "../reports/common";
import { createReport } from "../reports/create";
import { generateKeypairBytes, loadSigners, signerFromBytes } from "../solana/keys";
import {
  body,
  createTestWorld,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import { toSummary } from "../view";
import { confirmRepairBudget } from "./budget";
import type { EscrowDeps } from "./cases";
import {
  cancelUnfundedCase,
  decideCaseDispute,
  listExceptions,
  openCaseDispute,
  recheckSeconds,
  rejectCheck,
  requireNotRejected,
  type RepairExceptions,
} from "./exceptions";
import { checkStates, listMyRepairs, stageOf } from "./mine";
import { assignContractor, assignReviewer, findCaseParty, takeSeat } from "./parties";
import { checkDaysProblem, plainDuration, readPilotTimings } from "./timings";

let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let otherSchool: AccountActor;
let funder: AccountActor;
let contractor: AccountActor;
let reviewer: AccountActor;
let otherReviewer: AccountActor;
let schoolAddress: string;
let schoolId: string;

/** What the stand-in for Solana was asked to do. */
const calls: { name: string; args: unknown }[] = [];
let n = 0;
const sent = () => ({
  signature: `sig-${(n += 1)}`,
  explorerUrl: "https://example.test",
});
const DEADLINE = BigInt(Math.floor(Date.now() / 1000) + 3 * 86_400);
const service = {
  cancelUnfunded: async (escrow: string) => (
    calls.push({ name: "cancel", args: escrow }),
    sent()
  ),
  openDispute: async (args: unknown) => (calls.push({ name: "dispute", args }), sent()),
  resolveDispute: async (args: unknown) => (
    calls.push({ name: "resolve", args }),
    sent()
  ),
  refundExpired: async (escrow: string, index: number) => (
    calls.push({ name: "refund", args: { escrow, index } }),
    sent()
  ),
  getCaseOnChain: async () => ({
    tranches: [
      { account: { verificationDeadline: DEADLINE } },
      { account: { verificationDeadline: DEADLINE } },
    ],
  }),
};
const deps = () => ({ db: world.ctx.db, service }) as unknown as EscrowDeps;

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
    email: `${name.toLowerCase().replace(/\W+/g, ".")}@exceptions.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}

const tx = (step: EscrowTxRecord["step"], index?: 0 | 1): EscrowTxRecord => ({
  step,
  ...(index === undefined ? {} : { index }),
  signature: `sig-${step}-${index ?? ""}-${randomUUID().slice(0, 6)}`,
  at: new Date().toISOString(),
});

/** A real repair with all its people seated and an escrow that has done `steps`. */
async function repair(steps: EscrowTxRecord[]): Promise<string> {
  const report = await createReport(
    { db: world.ctx.db, ledger: world.ctx.ledger, store: world.ctx.store },
    {
      actor: school,
      institutionIdOrSlug: schoolId,
      category: "sanitation",
      title: `Blocked drain ${randomUUID().slice(0, 6)}`,
      description: "The drain overflows when it rains.",
      location: "Behind Grade 4",
      anonymous: false,
      uploads: [],
    },
  );
  await assignContractor(world.ctx.db, {
    reportIdOrReference: report.id,
    email: "themba.plumber@exceptions.test",
    actor: school,
  });
  await takeSeat(world.ctx.db, {
    reportIdOrReference: report.id,
    role: "funder",
    actor: funder,
  });
  await assignReviewer(world.ctx.db, {
    reportIdOrReference: report.id,
    reviewerId: reviewer.id,
    actor: operator,
  });
  const now = new Date().toISOString();
  await world.ctx.db.insert(schema.escrowCases).values({
    id: randomUUID(),
    reportId: report.id,
    // A real address: the code parses it before talking to Solana.
    escrowAddress: (await signerFromBytes(generateKeypairBytes())).address,
    vaultAddress: "vault",
    caseHash: "00",
    termsHash: "00",
    funderAddress: "funder",
    funderKind: "wallet",
    contractorAddress: "contractor",
    schoolAddress,
    reviewerAddress: "reviewer",
    trancheAmounts: ["300000", "200000"],
    challengeSeconds: 172_800,
    transactions: steps,
    createdAt: now,
    updatedAt: now,
  });
  return report.id;
}

async function record(reportId: string, ...steps: EscrowTxRecord[]) {
  const [row] = await world.ctx.db
    .select()
    .from(schema.escrowCases)
    .where(eq(schema.escrowCases.reportId, reportId));
  await world.ctx.db
    .update(schema.escrowCases)
    .set({ transactions: [...row.transactions, ...steps] })
    .where(eq(schema.escrowCases.id, row.id));
}

const stageFor = async (who: AccountActor, reportId: string) =>
  (await listMyRepairs(world.ctx.db, who)).find((r) => r.id === reportId);

const publicStatus = async (reportId: string) =>
  toSummary(await loadBundle(world.ctx.db, reportId), null).status;

beforeAll(async () => {
  process.env.BONAWORK_DEMO_SCHOOL_KEY = JSON.stringify([...generateKeypairBytes()]);
  schoolAddress = (await loadSigners(["demoSchool"])).demoSchool!.address;
  world = await createTestWorld();
  const { token } = await createInvite(world.ctx.db, {
    actor: null,
    invite: { role: "district_official", operator: true },
  });
  operator = sessionFor(
    await acceptInvite(world.ctx.db, {
      token,
      displayName: "Olwethu Operator",
      email: "operator@exceptions.test",
      password: "a-long-enough-password",
    }),
  ).actor;
  const newSchool = (name: string) =>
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
  schoolId = (await newSchool("Exceptions Primary School")).id;
  const second = await newSchool("Another Primary School");
  school = await account("school_admin", "Nomsa Principal", schoolId);
  otherSchool = await account("school_admin", "Other Principal", second.id);
  funder = await account("buyer", "Fikile Funder");
  contractor = await account("supplier", "Themba Plumber");
  reviewer = await account("independent_reviewer", "Sipho Reviewer");
  otherReviewer = await account("independent_reviewer", "Other Reviewer");
}, 120_000);

afterAll(async () => {
  delete process.env.BONAWORK_DEMO_SCHOOL_KEY;
  await world.close();
});

describe("the times that govern a real repair", () => {
  it("defaults to a 48-hour wait, a 7-day decision and a day to fund", () => {
    expect(readPilotTimings({})).toEqual({
      fundingSeconds: 86_400,
      challengeSeconds: 172_800,
      disputeSeconds: 604_800,
    });
    expect(recheckSeconds({})).toBe(604_800);
    expect(plainDuration(172_800)).toBe("48 hours");
    expect(plainDuration(604_800)).toBe("7 days");
    expect(plainDuration(60)).toBe("1 minute");
  });

  it("keeps a configured wait inside what the Solana program allows", () => {
    const read = (value: string) =>
      readPilotTimings({ BONAWORK_PILOT_CHALLENGE_SECONDS: value }).challengeSeconds;
    expect(read("60")).toBe(60);
    expect(read("5")).toBe(60);
    expect(read("99999999")).toBe(604_800);
    expect(read("soon")).toBe(172_800);
  });

  it("lets the school set each check's deadline, within limits", async () => {
    expect(checkDaysProblem({ check1Days: 14, check2Days: 28 })).toBeNull();
    expect(checkDaysProblem({ check1Days: 0, check2Days: 28 })).toMatch(/Check 1/);
    expect(checkDaysProblem({ check1Days: 20, check2Days: 10 })).toMatch(/Check 2/);
    expect(checkDaysProblem({ check1Days: 14, check2Days: 400 })).toMatch(/Check 2/);

    const report = await createReport(
      { db: world.ctx.db, ledger: world.ctx.ledger, store: world.ctx.store },
      {
        actor: school,
        institutionIdOrSlug: schoolId,
        category: "water",
        title: "Leaking tank",
        description: "The tank leaks at the base.",
        location: "Behind the hall",
        anonymous: false,
        uploads: [],
      },
    );
    const lines = [
      {
        description: "Tank",
        quantity: 1,
        kind: "material" as const,
        unitPriceCents: 300_000,
      },
      {
        description: "Fitting",
        quantity: 1,
        kind: "service" as const,
        unitPriceCents: 200_000,
      },
    ];
    await expect(
      confirmRepairBudget(world.ctx.db, {
        reportIdOrReference: report.id,
        actor: school,
        lines,
        check1Days: 30,
        check2Days: 10,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    const saved = await confirmRepairBudget(world.ctx.db, {
      reportIdOrReference: report.id,
      actor: school,
      lines,
      check1Days: 10,
      check2Days: 45,
    });
    expect(saved).toMatchObject({ check1Days: 10, check2Days: 45 });
    const defaults = await confirmRepairBudget(world.ctx.db, {
      reportIdOrReference: report.id,
      actor: school,
      lines,
    });
    expect(defaults).toMatchObject({ check1Days: 14, check2Days: 28 });
  });
});

describe("where a repair stands, with exceptions", () => {
  const at = (
    steps: EscrowTxRecord[],
    marks: { index: number; claimCount: number }[] = [],
  ) => stageOf({ status: "acknowledged" }, null, { transactions: steps } as never, marks);

  it("follows the latest step, not whether a step ever happened", () => {
    const start = [tx("create"), tx("activate"), tx("claim", 0)];
    expect(at(start)).toEqual({ stage: "needs_check", check: 1 });
    expect(at([...start, tx("verify", 0)])).toEqual({
      stage: "waiting_release",
      check: 1,
    });
    expect(at([...start, tx("verify", 0), tx("dispute", 0)])).toEqual({
      stage: "disputed",
      check: 1,
    });
    // Sent back: the earlier sign-off no longer counts.
    const back = [...start, tx("verify", 0), tx("dispute", 0), tx("resolve_recheck", 0)];
    expect(at(back)).toEqual({ stage: "needs_check", check: 1 });
    expect(at([...back, tx("verify", 0), tx("release", 0)])).toEqual({
      stage: "needs_claim",
      check: 2,
    });
    expect(
      at([...start, tx("verify", 0), tx("dispute", 0), tx("resolve_refund", 0)]),
    ).toEqual({
      stage: "refunded",
      check: 1,
    });
  });

  it("gives a check that was not approved back to the contractor until they ask again", () => {
    const start = [tx("create"), tx("activate"), tx("claim", 0)];
    expect(checkStates({ transactions: start }).checks[0]).toEqual({
      state: "claimed",
      claims: 1,
    });
    expect(at(start, [{ index: 0, claimCount: 1 }])).toEqual({
      stage: "needs_fix",
      check: 1,
    });
    // Asked again: the old mark no longer applies.
    expect(at([...start, tx("claim", 0)], [{ index: 0, claimCount: 1 }])).toEqual({
      stage: "needs_check",
      check: 1,
    });
  });
});

describe("a check the reviewer does not approve", () => {
  let id: string;

  it("is recorded only by the assigned reviewer, when the check is theirs to review", async () => {
    id = await repair([tx("create"), tx("activate"), tx("claim", 0)]);
    const say = (actor: AccountActor, index: 0 | 1 = 0) =>
      rejectCheck(world.ctx.db, {
        reportIdOrReference: id,
        index,
        actor,
        reasons: "The pipe on site is 50 mm, the job says 110 mm.",
      });
    await expect(say(otherReviewer)).rejects.toMatchObject({ code: "forbidden" });
    await expect(say(contractor)).rejects.toMatchObject({ code: "forbidden" });
    await expect(say(reviewer, 1)).rejects.toMatchObject({ code: "conflict" });
    await say(reviewer);
    await expect(say(reviewer)).rejects.toMatchObject({ code: "conflict" });

    expect(await stageFor(contractor, id)).toMatchObject({
      stage: "needs_fix",
      yourMove: true,
    });
    expect(await stageFor(reviewer, id)).toMatchObject({
      stage: "needs_fix",
      yourMove: false,
    });
  });

  it("cannot be signed until the contractor asks again", async () => {
    await expect(
      requireNotRejected(world.ctx.db, { reportIdOrReference: id, index: 0 }),
    ).rejects.toMatchObject({ code: "conflict" });
    await record(id, tx("claim", 0));
    await requireNotRejected(world.ctx.db, { reportIdOrReference: id, index: 0 });
    expect(await stageFor(reviewer, id)).toMatchObject({
      stage: "needs_check",
      yourMove: true,
    });
    const seen = await listExceptions(world.ctx.db, {
      reportIdOrReference: id,
      actor: contractor,
    });
    expect(seen.entries).toMatchObject([
      {
        kind: "rejection",
        check: 1,
        answered: true,
        text: expect.stringContaining("110 mm"),
      },
    ]);
    expect(seen.entries[0]).toMatchObject({ by: expect.stringMatching(/^Reviewer /) });
  });

  it("says so in public without the reviewer's words", async () => {
    const bundle = await loadBundle(world.ctx.db, id);
    const notes = bundle.events.map((e) => e.note).join(" | ");
    expect(notes).toMatch(/did not approve Check 1 yet/);
    expect(notes).not.toMatch(/110 mm|50 mm/);
  });

  it("goes through the route with the same rules", async () => {
    const fresh = await repair([tx("create"), tx("activate"), tx("claim", 0)]);
    const post = (
      who: AccountActor,
      reasons = "The cement is the wrong grade for this job.",
    ) =>
      rejectRoute.POST(
        jsonRequest(
          "POST",
          `/api/issues/${fresh}/escrow/reject`,
          { index: 0, reasons },
          cookieFor(who),
        ),
        params({ id: fresh }),
      );
    expect((await post(contractor)).status).toBe(403);
    expect((await post(reviewer, "No.")).status).toBe(422);
    const done = await post(reviewer);
    expect(done.status).toBe(201);
    expect((await body<RepairExceptions>(done)).entries).toHaveLength(1);
    const told = (await listNotifications(world.ctx.db, contractor.id)).items;
    expect(
      told.some((note) => note.kind === "check_rejected" && note.repair?.id === fresh),
    ).toBe(true);
  });
});

describe("the school objects to a signed check", () => {
  let id: string;

  it("only the repair's school, and only while the check is signed and not released", async () => {
    id = await repair([tx("create"), tx("activate"), tx("claim", 0)]);
    const object = (actor: AccountActor, index: 0 | 1 = 0) =>
      openCaseDispute(deps(), {
        reportIdOrReference: id,
        index,
        actor,
        reason: "The pipes were delivered but half are cracked.",
      });
    // Not signed yet.
    await expect(object(school)).rejects.toMatchObject({ code: "conflict" });
    await record(id, tx("verify", 0));
    for (const who of [otherSchool, funder, contractor, reviewer, operator]) {
      await expect(object(who)).rejects.toMatchObject({ code: "forbidden" });
    }
    calls.length = 0;
    await object(school);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: "dispute", args: { index: 0 } });
    // Only a fingerprint of the words goes to Solana.
    expect(
      JSON.stringify(calls[0].args, (_, v) => (v instanceof Uint8Array ? "bytes" : v)),
    ).not.toMatch(/cracked/);
    await expect(object(school)).rejects.toMatchObject({ code: "conflict" });
  });

  it("freezes the repair for everyone and shows as disputed in public", async () => {
    for (const who of [school, funder, contractor, reviewer]) {
      expect(await stageFor(who, id)).toMatchObject({
        stage: "disputed",
        check: 1,
        yourMove: false,
      });
    }
    expect(await publicStatus(id)).toBe("disputed");
    const bundle = await loadBundle(world.ctx.db, id);
    const notes = bundle.events.map((e) => e.note).join(" | ");
    expect(notes).toMatch(/objected to Check 1/);
    expect(notes).not.toMatch(/cracked/);
  });

  it("is decided only by an operator, who can send it back or refund it, never release it", async () => {
    const decide = (actor: AccountActor, outcome: "refund" | "recheck") =>
      decideCaseDispute(deps(), {
        reportIdOrReference: id,
        index: 0,
        actor,
        outcome,
        decision: "Photos show the cracked pipes were replaced before the visit.",
      });
    for (const who of [school, funder, contractor, reviewer]) {
      await expect(decide(who, "refund")).rejects.toMatchObject({ code: "forbidden" });
    }
    calls.length = 0;
    await decide(operator, "recheck");
    expect(calls.map((c) => c.name)).toEqual(["resolve"]);
    const args = calls[0].args as { outcome: string; newVerificationDeadline: bigint };
    expect(args.outcome).toBe("recheck");
    // The reviewer gets at least the recheck time.
    const floor = BigInt(Math.floor(Date.now() / 1000) + recheckSeconds() - 5);
    expect(args.newVerificationDeadline >= floor).toBe(true);
    // Nothing a decision does is a release.
    expect(Object.keys(service)).not.toContain("releaseTranche");

    expect(await stageFor(reviewer, id)).toMatchObject({
      stage: "needs_check",
      yourMove: true,
    });
    expect(await publicStatus(id)).not.toBe("disputed");
    await expect(decide(operator, "refund")).rejects.toMatchObject({ code: "conflict" });
  });

  it("ends the repair when Check 1 is refunded, and Check 2 follows", async () => {
    const lost = await repair([
      tx("create"),
      tx("activate"),
      tx("claim", 0),
      tx("verify", 0),
    ]);
    await openCaseDispute(deps(), {
      reportIdOrReference: lost,
      index: 0,
      actor: school,
      reason: "Nothing was delivered to the school at all.",
    });
    calls.length = 0;
    await decideCaseDispute(deps(), {
      reportIdOrReference: lost,
      index: 0,
      actor: operator,
      outcome: "refund",
      decision: "The delivery note is for another school.",
    });
    expect(calls.map((c) => c.name)).toEqual(["resolve", "refund"]);
    expect(calls[1].args).toMatchObject({ index: 1 });
    expect(await stageFor(funder, lost)).toMatchObject({ stage: "refunded" });
    expect(await publicStatus(lost)).toBe("disputed");
    const seen = await listExceptions(world.ctx.db, {
      reportIdOrReference: lost,
      actor: funder,
    });
    expect(seen.entries).toMatchObject([
      {
        kind: "dispute",
        status: "refunded",
        text: expect.stringContaining("Nothing was delivered"),
        decision: expect.stringContaining("another school"),
      },
    ]);
  });

  it("goes through the routes with the same rules, and tells the right people", async () => {
    const fresh = await repair([
      tx("create"),
      tx("activate"),
      tx("claim", 0),
      tx("verify", 0),
    ]);
    const json = (path: string, payload: unknown, who: AccountActor) =>
      jsonRequest("POST", `/api/issues/${fresh}${path}`, payload, cookieFor(who));
    const reason = { index: 0, reason: "The materials are second-hand, not new." };
    expect(
      (
        await disputeRoute.POST(
          json("/escrow/dispute", reason, otherSchool),
          params({ id: fresh }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await disputeRoute.POST(
          json("/escrow/dispute", { index: 0, reason: "Bad" }, school),
          params({ id: fresh }),
        )
      ).status,
    ).toBe(422);
    const decision = {
      index: 0,
      outcome: "refund",
      decision: "Decided after reading both sides.",
    };
    expect(
      (
        await decideRoute.POST(
          json("/escrow/dispute/decide", decision, school),
          params({ id: fresh }),
        )
      ).status,
    ).toBe(403);
  });
});

describe("funding that was started and never completed", () => {
  it("is cancelled by the school, the funder or an operator, and the repair opens again", async () => {
    const id = await repair([tx("create")]);
    await world.ctx.db.insert(schema.repairBudgets).values({
      reportId: id,
      totalCents: 500_000,
      materialsCents: 300_000,
      completionCents: 200_000,
      lines: [],
      confirmedBy: school.id,
      confirmedAt: new Date().toISOString(),
    });
    expect(await stageFor(funder, id)).toMatchObject({ stage: "funding" });
    for (const who of [contractor, reviewer, otherSchool]) {
      await expect(
        cancelUnfundedCase(deps(), { reportIdOrReference: id, actor: who }),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
    calls.length = 0;
    await cancelUnfundedCase(deps(), { reportIdOrReference: id, actor: school });
    expect(calls.map((c) => c.name)).toEqual(["cancel"]);

    // The escrow is kept for the record, the seat is open, any funder can step in.
    const [kept] = await world.ctx.db
      .select()
      .from(schema.cancelledEscrows)
      .where(eq(schema.cancelledEscrows.reportId, id));
    expect(kept).toMatchObject({ funderUserId: funder.id });
    expect(kept.transactions).toHaveLength(1);
    expect(await findCaseParty(world.ctx.db, id, "funder")).toBeNull();
    expect(await stageFor(school, id)).toMatchObject({ stage: "needs_funder" });
    const seen = await listExceptions(world.ctx.db, {
      reportIdOrReference: id,
      actor: school,
    });
    expect(seen.entries).toMatchObject([{ kind: "cancelled_funding" }]);
  });

  it("is refused once the money is locked", async () => {
    const id = await repair([tx("create"), tx("activate")]);
    await expect(
      cancelUnfundedCase(deps(), { reportIdOrReference: id, actor: operator }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("who sees what went off plan", () => {
  it("only the repair's people, and each is told what they may do", async () => {
    const id = await repair([tx("create"), tx("activate"), tx("claim", 0)]);
    const get = (who: Record<string, string>) =>
      exceptionsRoute.GET(
        jsonRequest("GET", `/api/issues/${id}/exceptions`, undefined, who),
        params({ id }),
      );
    expect((await get({})).status).toBe(401);
    for (const who of [otherSchool, otherReviewer]) {
      expect((await get(cookieFor(who))).status).toBe(403);
    }
    expect((await get(world.as("reviewer@vaalridge.demo"))).status).toBe(403);
    const can = async (who: AccountActor) =>
      (await body<RepairExceptions>(await get(cookieFor(who)))).can;
    expect(await can(reviewer)).toMatchObject({ reject: 1, object: null, decide: null });
    expect(await can(school)).toMatchObject({ reject: null, object: null });

    await record(id, tx("verify", 0));
    expect(await can(school)).toMatchObject({ object: 1 });
    expect(await can(funder)).toMatchObject({ object: null });

    await openCaseDispute(deps(), {
      reportIdOrReference: id,
      index: 0,
      actor: school,
      reason: "The delivery was short by ten lengths.",
    });
    expect(await can(operator)).toMatchObject({ decide: 1 });
    expect(await can(school)).toMatchObject({ decide: null, object: null });
  });
});
