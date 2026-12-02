/**
 * The doors Phase 0 found open, each with a test that would fail if it opened
 * again: the wall between the walk-through and real work on every route,
 * invites from test accounts, paid routes without sign-in or a limit, the
 * default test password, sign-in replies that name accounts, the first
 * operator's invite, seats held without commitment, prices changed after
 * money is locked, and migrations run by two instances at once.
 */
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as checklistRoute from "@/app/api/agent/checklist/route";
import * as mandateRoute from "@/app/api/agent/mandate/route";
import * as moneyRoute from "@/app/api/agent/money/route";
import * as scoutRoute from "@/app/api/agent/scout/route";
import * as assistantRoute from "@/app/api/assistant/route";
import * as sessionRoute from "@/app/api/auth/session/route";
import * as evidenceFile from "@/app/api/evidence/[id]/file/route";
import * as invitesRoute from "@/app/api/invites/route";
import * as inviteRoute from "@/app/api/invites/[token]/route";
import * as budgetRoute from "@/app/api/issues/[id]/budget/route";
import * as repairClaimRoute from "@/app/api/issues/[id]/repair-claim/route";
import * as verificationRoute from "@/app/api/issues/[id]/verification/route";
import * as bootstrapRoute from "@/app/api/operator/bootstrap/route";
import * as operatorRepairsRoute from "@/app/api/operator/repairs/route";
import * as reportsRoute from "@/app/api/reports/route";
import * as sttRoute from "@/app/api/voice/stt/route";
import * as ttsRoute from "@/app/api/voice/tts/route";

import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { setContext } from "../context";
import { applyMigrations, schema, type Db } from "../db";
import { DEMO_COOKIE, encodeDemoCookie } from "../demo/guided";
import { LOCAL_TEST_PASSWORD, testAccountPassword } from "../env";
import { confirmRepairBudget } from "../escrow/budget";
import {
  assignReviewer,
  findCaseParty,
  requireCaseParty,
  takeSeat,
} from "../escrow/parties";
import { addSchool } from "../operator/schools";
import { DEMO_CASE_REFERENCE } from "../seed";
import {
  body,
  createTestWorld,
  formRequest,
  jsonRequest,
  params,
  png,
  type TestWorld,
} from "../test/harness";
import { countPaidCall, dayOf, readPaidLimits } from "../usage/paid";

const PASSWORD = "a-long-enough-password";
const TEST_ADMIN = "admin@thandolwethu.demo";
const TEST_REVIEWER = "reviewer@vaalridge.demo";
const TEST_DISTRICT = "district@vaalridge.demo";

let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let funder: AccountActor;
let otherFunder: AccountActor;
let reviewer: AccountActor;
let schoolId: string;
let repairId: string;
let evidenceId: string;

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
    email: `${name.toLowerCase().replace(/\W+/g, ".")}@doors.test`,
    password: PASSWORD,
  });
  return sessionFor(user).actor;
}

const errorOf = async (response: Response) =>
  ((await response.json()) as { error: { code: string; message: string } }).error;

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
      email: "operator@doors.test",
      password: PASSWORD,
    }),
  ).actor;
  const added = await addSchool(world.ctx.db, {
    actor: operator,
    school: {
      name: "Doors Primary School",
      town: "Sebokeng",
      district: "Sedibeng West",
      province: "gauteng",
      phase: "primary",
    },
  });
  schoolId = added.id;
  school = await account("school_admin", "Nomsa Principal", schoolId);
  funder = await account("buyer", "Fikile Funder");
  otherFunder = await account("buyer", "Other Funder");
  reviewer = await account("independent_reviewer", "Sipho Reviewer");

  // The real school opens a repair with one photo.
  const opened = await reportsRoute.POST(
    formRequest(
      "POST",
      "/api/reports",
      {
        schoolId,
        category: "sanitation",
        title: "Blocked drain behind the Grade 4 block",
        description: "The drain overflows when it rains.",
        location: "Behind Grade 4",
        anonymous: "false",
      },
      [png("drain")],
      cookieFor(school),
    ),
  );
  expect(opened.status).toBe(201);
  const [report] = await world.ctx.db
    .select()
    .from(schema.reports)
    .where(eq(schema.reports.institutionId, schoolId));
  repairId = report.id;
  const [evidence] = await world.ctx.db
    .select()
    .from(schema.evidenceCommitments)
    .where(eq(schema.evidenceCommitments.reportId, repairId));
  evidenceId = evidence.id;
}, 120_000);

afterAll(async () => {
  await world.close();
});

describe("the wall between the walk-through and real work", () => {
  it("keeps test reviewers and district accounts out of a real school's photos", async () => {
    const get = (headers: Record<string, string> = {}) =>
      evidenceFile.GET(
        jsonRequest("GET", `/api/evidence/${evidenceId}/file`, undefined, headers),
        params({ id: evidenceId }),
      );
    expect((await get()).status).toBe(401);
    for (const who of [TEST_REVIEWER, TEST_DISTRICT, TEST_ADMIN]) {
      expect((await get(world.as(who))).status, who).toBe(403);
    }
    // The school itself and a real district account still read it.
    expect((await get(cookieFor(school))).status).toBe(200);
    expect((await get(cookieFor(operator))).status).toBe(200);
  });

  it("keeps real accounts out of a sample school's photos", async () => {
    const [sample] = await world.ctx.db
      .select({ id: schema.evidenceCommitments.id })
      .from(schema.evidenceCommitments)
      .innerJoin(
        schema.reports,
        eq(schema.reports.id, schema.evidenceCommitments.reportId),
      )
      .where(eq(schema.reports.reference, DEMO_CASE_REFERENCE));
    const response = await evidenceFile.GET(
      jsonRequest(
        "GET",
        `/api/evidence/${sample.id}/file`,
        undefined,
        cookieFor(operator),
      ),
      params({ id: sample.id }),
    );
    expect(response.status).toBe(403);
  });

  it("refuses a test reviewer on the older verify-or-dispute route for a real repair", async () => {
    // The school confirms prices and says the job is finished, so a claim is pending.
    const priced = await budgetRoute.POST(
      jsonRequest(
        "POST",
        `/api/issues/${repairId}/budget`,
        {
          lines: [
            {
              description: "Drain pipe",
              quantity: 1,
              unitPriceCents: 300_000,
              kind: "material",
            },
            {
              description: "Labour",
              quantity: 1,
              unitPriceCents: 200_000,
              kind: "service",
            },
          ],
        },
        cookieFor(school),
      ),
      params({ id: repairId }),
    );
    expect(priced.status, JSON.stringify(await priced.clone().json())).toBeLessThan(300);
    const claimed = await repairClaimRoute.POST(
      formRequest(
        "POST",
        `/api/issues/${repairId}/repair-claim`,
        { note: "The drain runs clear." },
        [],
        cookieFor(school),
      ),
      params({ id: repairId }),
    );
    expect(claimed.status).toBeLessThan(300);

    const verify = (headers: Record<string, string>) =>
      verificationRoute.POST(
        formRequest(
          "POST",
          `/api/issues/${repairId}/verification`,
          { outcome: "verified", note: "Looks fine." },
          [],
          headers,
        ),
        params({ id: repairId }),
      );
    // A test reviewer: the wall.
    expect((await verify(world.as(TEST_REVIEWER))).status).toBe(403);
    // A real reviewer nobody assigned: no seat.
    const unassigned = await verify(cookieFor(reviewer));
    expect(unassigned.status).toBe(403);
    expect((await errorOf(unassigned)).message).toMatch(/not assigned a reviewer/);
    const [after] = await world.ctx.db
      .select({ status: schema.reports.status })
      .from(schema.reports)
      .where(eq(schema.reports.id, repairId));
    expect(after.status).toBe("repair_claimed");
  });

  it("lets only an operator assign the reviewer, through the route", async () => {
    const assign = (headers: Record<string, string>) =>
      operatorRepairsRoute.POST(
        jsonRequest(
          "POST",
          "/api/operator/repairs",
          { repairId, reviewerId: reviewer.id },
          headers,
        ),
      );
    expect((await assign(cookieFor(school))).status).toBe(403);
    expect((await assign(world.as(TEST_DISTRICT))).status).toBe(403);
    const done = await assign(cookieFor(operator));
    expect(done.status).toBe(200);
    const board = await body<{
      repairs: { id: string; reviewerId: string | null }[];
      reviewers: { id: string }[];
    }>(done);
    expect(board.repairs.find((r) => r.id === repairId)?.reviewerId).toBe(reviewer.id);
    // Only real reviewers are offered.
    expect(board.reviewers.map((r) => r.id)).toEqual([reviewer.id]);
    // A walk-through repair is never assigned by hand.
    await expect(
      assignReviewer(world.ctx.db, {
        reportIdOrReference: DEMO_CASE_REFERENCE,
        reviewerId: reviewer.id,
        actor: operator,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("invites", () => {
  it("cannot be made by a test account, so the walk-through never yields a real account", async () => {
    for (const role of ["supplier", "buyer", "independent_reviewer"]) {
      const response = await invitesRoute.POST(
        jsonRequest("POST", "/api/invites", { role }, world.as(TEST_ADMIN)),
      );
      expect(response.status, role).toBe(403);
    }
    // A real school admin still invites a contractor.
    const real = await invitesRoute.POST(
      jsonRequest(
        "POST",
        "/api/invites",
        { role: "supplier", note: "Plumber for the drain" },
        cookieFor(school),
      ),
    );
    expect(real.status).toBe(201);
  });

  it("ties the first operator's invite to one email address for one hour", async () => {
    // A second deployment with no operator yet.
    const fresh = await createTestWorld();
    try {
      const secret = { "x-cron-secret": "test-cron-secret" };
      const noEmail = await bootstrapRoute.POST(
        jsonRequest("POST", "/api/operator/bootstrap", {}, secret),
      );
      expect(noEmail.status).toBe(422);
      const made = await bootstrapRoute.POST(
        jsonRequest(
          "POST",
          "/api/operator/bootstrap",
          { email: "Owner@Doors.test" },
          secret,
        ),
      );
      expect(made.status).toBe(201);
      const link = await body<{ url: string; expiresAt: string }>(made);
      const left = new Date(link.expiresAt).getTime() - Date.now();
      expect(left).toBeGreaterThan(55 * 60_000);
      expect(left).toBeLessThanOrEqual(60 * 60_000);
      const token = decodeURIComponent(link.url.split("/invite/")[1]);
      const accept = (email: string) =>
        inviteRoute.POST(
          jsonRequest("POST", "/api/invites/x", {
            displayName: "Somebody",
            email,
            password: PASSWORD,
          }),
          params({ token }),
        );
      // Whoever finds the link cannot use it with their own address.
      expect((await accept("thief@doors.test")).status).toBeGreaterThanOrEqual(400);
      expect((await accept("owner@doors.test")).status).toBe(201);
    } finally {
      await fresh.close();
      // Closing a world clears the shared context: give this file's world back.
      setContext(world.ctx);
    }
  }, 60_000);
});

describe("paid routes: Bona AI, voice and price lookups", () => {
  const signedOut: [string, () => Promise<Response>][] = [
    ["scout", () => scoutRoute.POST(jsonRequest("POST", "/api/agent/scout", {}))],
    [
      "checklist",
      () => checklistRoute.POST(jsonRequest("POST", "/api/agent/checklist", {})),
    ],
    ["mandate", () => mandateRoute.POST(jsonRequest("POST", "/api/agent/mandate", {}))],
    ["money", () => moneyRoute.POST(jsonRequest("POST", "/api/agent/money", {}))],
    ["tts", () => ttsRoute.POST(jsonRequest("POST", "/api/voice/tts", {}))],
    ["stt", () => sttRoute.POST(formRequest("POST", "/api/voice/stt", {}))],
    [
      "assistant",
      () =>
        assistantRoute.POST(
          jsonRequest("POST", "/api/assistant", { history: [], question: "Hello?" }),
        ),
    ],
  ];

  it("refuse a signed-out caller before doing anything", async () => {
    for (const [name, call] of signedOut) {
      expect((await call()).status, name).toBe(401);
    }
  });

  it("let a signed-in account through to the route's own checks", async () => {
    // An empty body now fails validation (422), not sign-in.
    const response = await scoutRoute.POST(
      jsonRequest("POST", "/api/agent/scout", {}, cookieFor(school)),
    );
    expect(response.status).toBe(422);
  });

  it("let a walk-through browser through without an account", async () => {
    const cookie = encodeDemoCookie(
      { caseId: randomUUID(), made: 1, shared: false },
      world.ctx.secret,
    );
    const response = await scoutRoute.POST(
      jsonRequest("POST", "/api/agent/scout", {}, { cookie: `${DEMO_COOKIE}=${cookie}` }),
    );
    expect(response.status).toBe(422);
    // A forged cookie is not a walk-through.
    const forged = await scoutRoute.POST(
      jsonRequest(
        "POST",
        "/api/agent/scout",
        {},
        { cookie: `${DEMO_COOKIE}=${cookie}x` },
      ),
    );
    expect(forged.status).toBe(401);
  });

  it("stop one real account at its daily limit, and count others apart", async () => {
    const limits = { perAccountDay: 2, perIpDay: 50, perDay: 1000 };
    const now = Date.UTC(2031, 0, 5, 9);
    const call = (actor: AccountActor, at = now) =>
      countPaidCall(
        world.ctx,
        {
          session: { actor, user: {} } as never,
          ip: "10.0.0.1",
          walkThrough: false,
        },
        { limits, now: at },
      );
    await call(school);
    await call(school);
    await expect(call(school)).rejects.toMatchObject({ code: "rate_limited" });
    // Another account on the same network is not affected.
    await call(funder);
    // The next day starts again.
    await call(school, now + 86_400_000);
  });

  it("count the walk-through by network address, with no address stored", async () => {
    const limits = { perAccountDay: 50, perIpDay: 1, perDay: 1000 };
    const now = Date.UTC(2031, 1, 5, 9);
    const call = (ip: string) =>
      countPaidCall(world.ctx, { session: null, ip, walkThrough: true }, { limits, now });
    await call("203.0.113.7");
    await expect(call("203.0.113.7")).rejects.toMatchObject({ code: "rate_limited" });
    await call("203.0.113.8");
    const rows = await world.ctx.db
      .select()
      .from(schema.paidCalls)
      .where(eq(schema.paidCalls.day, dayOf(now)));
    expect(JSON.stringify(rows)).not.toContain("203.0.113");
  });

  it("stop everyone at the deployment's daily limit", async () => {
    const limits = { perAccountDay: 50, perIpDay: 50, perDay: 2 };
    const now = Date.UTC(2031, 2, 5, 9);
    const call = (actor: AccountActor) =>
      countPaidCall(
        world.ctx,
        { session: { actor, user: {} } as never, ip: "10.0.0.2", walkThrough: false },
        { limits, now },
      );
    await call(school);
    await call(funder);
    await expect(call(reviewer)).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("answer 429 past the limit, and read limits from the environment", async () => {
    expect(readPaidLimits({})).toEqual({
      perAccountDay: 100,
      perIpDay: 150,
      perDay: 2000,
    });
    expect(
      readPaidLimits({
        BONAWORK_PAID_CALLS_PER_ACCOUNT_DAY: "5",
        BONAWORK_PAID_CALLS_PER_IP_DAY: "0",
        BONAWORK_PAID_CALLS_PER_DAY: "nonsense",
      }),
    ).toEqual({ perAccountDay: 5, perIpDay: 0, perDay: 2000 });
    const before = process.env.BONAWORK_PAID_CALLS_PER_ACCOUNT_DAY;
    process.env.BONAWORK_PAID_CALLS_PER_ACCOUNT_DAY = "0";
    try {
      const response = await scoutRoute.POST(
        jsonRequest("POST", "/api/agent/scout", {}, cookieFor(otherFunder)),
      );
      expect(response.status).toBe(429);
      expect((await errorOf(response)).code).toBe("rate_limited");
    } finally {
      if (before === undefined) delete process.env.BONAWORK_PAID_CALLS_PER_ACCOUNT_DAY;
      else process.env.BONAWORK_PAID_CALLS_PER_ACCOUNT_DAY = before;
    }
  });
});

describe("signing in", () => {
  const signIn = (email: string, password: string) =>
    sessionRoute.POST(jsonRequest("POST", "/api/auth/session", { email, password }));

  it("gives one answer for an unknown address, a wrong password and a locked account", async () => {
    const victim = await account("supplier", "Themba Plumber");
    const email = "themba.plumber@doors.test";
    const unknown = await signIn("nobody@doors.test", "whatever-password");
    const wrong = await signIn(email, "wrong-password-1");
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    const message = (await errorOf(unknown)).message;
    expect((await errorOf(wrong)).message).toBe(message);
    // It states the rule for everyone and says nothing about this address.
    expect(message).not.toMatch(/unknown email|this account|try again in/i);

    for (let i = 0; i < 4; i += 1) await signIn(email, "wrong-password-2");
    // Locked now: even the right password gets the same reply.
    const locked = await signIn(email, PASSWORD);
    expect(locked.status).toBe(401);
    expect((await errorOf(locked)).message).toBe(message);
    const [row] = await world.ctx.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, victim.id));
    expect(row.lockedUntil).not.toBeNull();
  });

  it("gives test accounts no password on a production build", async () => {
    expect(testAccountPassword({ NODE_ENV: "development" })).toBe(LOCAL_TEST_PASSWORD);
    expect(testAccountPassword({ NODE_ENV: "production" })).toBeNull();
    expect(
      testAccountPassword({
        NODE_ENV: "production",
        DEMO_ACCOUNT_PASSWORD: "set-by-owner",
      }),
    ).toBe("set-by-owner");

    // Locally the test accounts take the local password.
    expect((await signIn(TEST_ADMIN, LOCAL_TEST_PASSWORD)).status).toBe(200);
    const env = world.ctx.env as { NODE_ENV: string; DEMO_ACCOUNT_PASSWORD?: string };
    const before = { ...env };
    try {
      // Production, nothing set: the public default opens nothing, although the
      // database was seeded with it.
      env.NODE_ENV = "production";
      delete env.DEMO_ACCOUNT_PASSWORD;
      expect((await signIn("buyer@vaalridge.demo", LOCAL_TEST_PASSWORD)).status).toBe(
        401,
      );
      // Production, set by the owner: only that value works.
      env.DEMO_ACCOUNT_PASSWORD = "set-by-the-owner";
      expect((await signIn("buyer@vaalridge.demo", LOCAL_TEST_PASSWORD)).status).toBe(
        401,
      );
      expect((await signIn("buyer@vaalridge.demo", "set-by-the-owner")).status).toBe(200);
    } finally {
      env.NODE_ENV = before.NODE_ENV;
      if (before.DEMO_ACCOUNT_PASSWORD === undefined) delete env.DEMO_ACCOUNT_PASSWORD;
      else env.DEMO_ACCOUNT_PASSWORD = before.DEMO_ACCOUNT_PASSWORD;
    }
  });
});

describe("seats and prices", () => {
  it("does not seat a funder who has not locked money", async () => {
    const passed = await requireCaseParty(world.ctx.db, {
      reportIdOrReference: repairId,
      role: "funder",
      actor: funder,
      whenOpen: "pass",
    });
    expect(passed).toBeNull();
    expect(await findCaseParty(world.ctx.db, repairId, "funder")).toBeNull();

    // The one who commits first gets the seat; the other is refused from then on.
    const seat = await takeSeat(world.ctx.db, {
      reportIdOrReference: repairId,
      role: "funder",
      actor: otherFunder,
    });
    expect(seat.userId).toBe(otherFunder.id);
    await expect(
      requireCaseParty(world.ctx.db, {
        reportIdOrReference: repairId,
        role: "funder",
        actor: funder,
        whenOpen: "pass",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      takeSeat(world.ctx.db, {
        reportIdOrReference: repairId,
        role: "funder",
        actor: funder,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("freezes the job and its prices once money is locked", async () => {
    const lines = [
      {
        description: "Drain pipe",
        quantity: 1,
        unitPriceCents: 400_000,
        kind: "material" as const,
      },
      {
        description: "Labour",
        quantity: 1,
        unitPriceCents: 200_000,
        kind: "service" as const,
      },
    ];
    // Before any escrow the school may still change them.
    await confirmRepairBudget(world.ctx.db, {
      reportIdOrReference: repairId,
      actor: school,
      lines,
    });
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
      trancheAmounts: ["400000", "200000"],
      challengeSeconds: 60,
      createdAt: now,
      updatedAt: now,
    });
    await expect(
      confirmRepairBudget(world.ctx.db, {
        reportIdOrReference: repairId,
        actor: school,
        lines: [{ ...lines[0], unitPriceCents: 900_000 }, lines[1]],
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    const [budget] = await world.ctx.db
      .select()
      .from(schema.repairBudgets)
      .where(eq(schema.repairBudgets.reportId, repairId));
    expect(budget.totalCents).toBe(600_000);
  });
});

describe("start-up migrations", () => {
  it("apply once when two instances start together", async () => {
    const client = new PGlite();
    const db = drizzle(client, { schema }) as unknown as Db;
    try {
      await Promise.all([applyMigrations(db), applyMigrations(db), applyMigrations(db)]);
      const result = (await client.query(
        `SELECT "tag", count(*)::int AS n FROM "bona_migrations" GROUP BY "tag"`,
      )) as { rows: { tag: string; n: number }[] };
      expect(result.rows.length).toBeGreaterThanOrEqual(10);
      expect(result.rows.every((row) => row.n === 1)).toBe(true);
    } finally {
      await client.close();
    }
  }, 60_000);
});
