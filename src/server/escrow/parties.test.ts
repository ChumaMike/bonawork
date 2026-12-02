/**
 * Seats on a repair: a role alone never lets an account touch a repair's
 * money. The funder and the reviewer take an open seat, the school names the
 * contractor, and everyone else is refused before any Solana call is made.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { UserRole } from "@/shared";
import * as claimRoute from "@/app/api/issues/[id]/escrow/claim/route";
import * as partiesRoute from "@/app/api/issues/[id]/parties/route";

import { createSessionToken } from "../auth/session";
import { schema } from "../db";
import { HttpError } from "../http";
import { actorOf, requireReport, type Actor } from "../reports/common";
import { DEMO_CASE_REFERENCE } from "../seed";
import { createTestWorld, jsonRequest, params, type TestWorld } from "../test/harness";
import {
  assignContractor,
  clearCaseParty,
  findCaseParty,
  listCaseParties,
  requireCaseParty,
  requireCaseSchool,
} from "./parties";

let world: TestWorld;
let reportId: string;
let schoolId: string;
let otherSchoolId: string;

const tokens = new Map<string, string>();

async function person(
  role: UserRole,
  institutionId: string | null = null,
): Promise<Actor & { email: string }> {
  const id = randomUUID();
  // The seeded report is at a sample school, so its people are test accounts.
  const email = `${role}-${id.slice(0, 8)}@parties.demo`;
  await world.ctx.db.insert(schema.users).values({
    id,
    email,
    passwordHash: "not-a-real-hash",
    role,
    institutionId,
    displayName: `Private name ${id.slice(0, 4)}`,
    publicLabel: `Public label ${id.slice(0, 4)}`,
    createdAt: new Date().toISOString(),
  });
  const [user] = await world.ctx.db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, id));
  tokens.set(email, createSessionToken(id, world.ctx.secret));
  return { ...actorOf(user), email };
}

const as = (email: string) => ({ cookie: `bona_session=${tokens.get(email)}` });

/** Each test starts with empty seats and no escrow on the shared report. */
async function emptyReport(): Promise<string> {
  for (const role of ["funder", "contractor", "reviewer"] as const)
    await clearCaseParty(world.ctx.db, reportId, role);
  await world.ctx.db
    .delete(schema.escrowCases)
    .where(eq(schema.escrowCases.reportId, reportId));
  return reportId;
}

async function refusal(run: Promise<unknown>): Promise<string> {
  const error = await run.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HttpError);
  expect((error as HttpError).code).toBe("forbidden");
  return (error as HttpError).message;
}

beforeAll(async () => {
  world = await createTestWorld();
  const report = await requireReport(world.ctx.db, DEMO_CASE_REFERENCE);
  reportId = report.id;
  schoolId = report.institutionId;
  const schools = await world.ctx.db.select().from(schema.institutions);
  otherSchoolId = schools.find((s) => s.id !== schoolId)!.id;
}, 60_000);

afterAll(async () => {
  await world.close();
});

describe("the funder seat", () => {
  it("goes to the first funder who locks money, and to nobody after", async () => {
    const id = await emptyReport();
    const first = await person("buyer");
    const second = await person("buyer");

    const seat = await requireCaseParty(world.ctx.db, {
      reportIdOrReference: id,
      role: "funder",
      actor: first,
      takeIfOpen: true,
    });
    expect(seat?.userId).toBe(first.id);

    expect(
      await refusal(
        requireCaseParty(world.ctx.db, {
          reportIdOrReference: id,
          role: "funder",
          actor: second,
          takeIfOpen: true,
        }),
      ),
    ).toMatch(/already has a funder/);

    // The holder passes again, with or without takeIfOpen.
    await requireCaseParty(world.ctx.db, {
      reportIdOrReference: id,
      role: "funder",
      actor: first,
    });
  });

  it("is not taken by a check that does not allow taking", async () => {
    const id = await emptyReport();
    const funder = await person("buyer");
    await refusal(
      requireCaseParty(world.ctx.db, {
        reportIdOrReference: id,
        role: "funder",
        actor: funder,
      }),
    );
    expect(await findCaseParty(world.ctx.db, id, "funder")).toBeNull();
  });
});

describe("the contractor seat", () => {
  it("is empty until the repair's own school names a contractor", async () => {
    const id = await emptyReport();
    const contractor = await person("supplier");
    const other = await person("supplier");
    const school = await person("school_admin", schoolId);

    expect(
      await refusal(
        requireCaseParty(world.ctx.db, {
          reportIdOrReference: id,
          role: "contractor",
          actor: contractor,
        }),
      ),
    ).toMatch(/not named a contractor/);

    await assignContractor(world.ctx.db, {
      reportIdOrReference: id,
      email: contractor.email,
      actor: school,
    });
    await requireCaseParty(world.ctx.db, {
      reportIdOrReference: id,
      role: "contractor",
      actor: contractor,
    });
    await refusal(
      requireCaseParty(world.ctx.db, {
        reportIdOrReference: id,
        role: "contractor",
        actor: other,
      }),
    );
  });

  it("cannot be named by another school, or filled by a non-contractor account", async () => {
    const id = await emptyReport();
    const contractor = await person("supplier");
    const funder = await person("buyer");
    const school = await person("school_admin", schoolId);
    const otherSchool = await person("school_admin", otherSchoolId);

    await refusal(
      assignContractor(world.ctx.db, {
        reportIdOrReference: id,
        email: contractor.email,
        actor: otherSchool,
      }),
    );
    await expect(
      assignContractor(world.ctx.db, {
        reportIdOrReference: id,
        email: funder.email,
        actor: school,
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(await findCaseParty(world.ctx.db, id, "contractor")).toBeNull();
  });

  it("can be changed until money is locked, and not after", async () => {
    const id = await emptyReport();
    const first = await person("supplier");
    const second = await person("supplier");
    const third = await person("supplier");
    const school = await person("school_admin", schoolId);

    await assignContractor(world.ctx.db, {
      reportIdOrReference: id,
      email: first.email,
      actor: school,
    });
    await assignContractor(world.ctx.db, {
      reportIdOrReference: id,
      email: second.email,
      actor: school,
    });
    expect((await findCaseParty(world.ctx.db, id, "contractor"))?.userId).toBe(second.id);

    const now = new Date().toISOString();
    await world.ctx.db.insert(schema.escrowCases).values({
      id: randomUUID(),
      reportId: id,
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
    await expect(
      assignContractor(world.ctx.db, {
        reportIdOrReference: id,
        email: third.email,
        actor: school,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect((await findCaseParty(world.ctx.db, id, "contractor"))?.userId).toBe(second.id);
  });
});

describe("the reviewer seat", () => {
  it("never goes to a reviewer attached to the repair's school", async () => {
    const id = await emptyReport();
    const insider = await person("independent_reviewer", schoolId);
    expect(
      await refusal(
        requireCaseParty(world.ctx.db, {
          reportIdOrReference: id,
          role: "reviewer",
          actor: insider,
          takeIfOpen: true,
        }),
      ),
    ).toMatch(/attached to this school/);
    expect(await findCaseParty(world.ctx.db, id, "reviewer")).toBeNull();
  });

  it("goes to the first independent reviewer and reopens when it is cleared", async () => {
    const id = await emptyReport();
    const first = await person("independent_reviewer");
    const second = await person("independent_reviewer");

    await requireCaseParty(world.ctx.db, {
      reportIdOrReference: id,
      role: "reviewer",
      actor: first,
      takeIfOpen: true,
    });
    await refusal(
      requireCaseParty(world.ctx.db, {
        reportIdOrReference: id,
        role: "reviewer",
        actor: second,
        takeIfOpen: true,
      }),
    );

    await clearCaseParty(world.ctx.db, id, "reviewer");
    const seat = await requireCaseParty(world.ctx.db, {
      reportIdOrReference: id,
      role: "reviewer",
      actor: second,
      takeIfOpen: true,
    });
    expect(seat?.userId).toBe(second.id);
  });
});

describe("the wall between the walk-through and real work", () => {
  it("keeps a real account off a sample school's repair", async () => {
    const id = await emptyReport();
    const real: Actor = { ...(await person("buyer")), test: false };
    expect(
      await refusal(
        requireCaseParty(world.ctx.db, {
          reportIdOrReference: id,
          role: "funder",
          actor: real,
          takeIfOpen: true,
        }),
      ),
    ).toMatch(/sample school/);
    expect(await findCaseParty(world.ctx.db, id, "funder")).toBeNull();
  });

  it("keeps a test account off a real school's repair", async () => {
    const id = await emptyReport();
    await world.ctx.db
      .update(schema.institutions)
      .set({ sample: false })
      .where(eq(schema.institutions.id, schoolId));
    try {
      const testFunder = await person("buyer");
      expect(
        await refusal(
          requireCaseParty(world.ctx.db, {
            reportIdOrReference: id,
            role: "funder",
            actor: testFunder,
            takeIfOpen: true,
          }),
        ),
      ).toMatch(/Test accounts/);
      // A real school cannot name a test contractor either.
      const school: Actor = { ...(await person("school_admin", schoolId)), test: false };
      const testContractor = await person("supplier");
      await refusal(
        assignContractor(world.ctx.db, {
          reportIdOrReference: id,
          email: testContractor.email,
          actor: school,
        }),
      );
    } finally {
      await world.ctx.db
        .update(schema.institutions)
        .set({ sample: true })
        .where(eq(schema.institutions.id, schoolId));
    }
  });
});

describe("the school's own actions", () => {
  it("are refused for another school's administrator", async () => {
    const id = await emptyReport();
    const otherSchool = await person("school_admin", otherSchoolId);
    const school = await person("school_admin", schoolId);

    await refusal(
      requireCaseSchool(world.ctx.db, { reportIdOrReference: id, actor: otherSchool }),
    );
    const report = await requireCaseSchool(world.ctx.db, {
      reportIdOrReference: id,
      actor: school,
    });
    expect(report.id).toBe(id);
  });
});

describe("the routes", () => {
  it("lists seats by public label, never by real name", async () => {
    const id = await emptyReport();
    const funder = await person("buyer");
    await requireCaseParty(world.ctx.db, {
      reportIdOrReference: id,
      role: "funder",
      actor: funder,
      takeIfOpen: true,
    });
    const seats = await listCaseParties(world.ctx.db, {
      reportIdOrReference: id,
      viewerId: funder.id,
    });
    expect(seats).toEqual([{ role: "funder", label: funder.publicLabel, you: true }]);
    expect(JSON.stringify(seats)).not.toContain("Private name");
  });

  it("POST /parties: only the repair's school names the contractor", async () => {
    const id = await emptyReport();
    const contractor = await person("supplier");
    const school = await person("school_admin", schoolId);
    const otherSchool = await person("school_admin", otherSchoolId);
    const payload = { role: "contractor", email: contractor.email };

    const refused = await partiesRoute.POST(
      jsonRequest("POST", `/api/issues/${id}/parties`, payload, as(otherSchool.email)),
      params({ id }),
    );
    expect(refused.status).toBe(403);

    const named = await partiesRoute.POST(
      jsonRequest("POST", `/api/issues/${id}/parties`, payload, as(school.email)),
      params({ id }),
    );
    expect(named.status).toBe(201);
    expect((await findCaseParty(world.ctx.db, id, "contractor"))?.userId).toBe(
      contractor.id,
    );
  });

  it("POST /escrow/claim: a contractor who is not on the repair is refused", async () => {
    const id = await emptyReport();
    const stranger = await person("supplier");
    const response = await claimRoute.POST(
      jsonRequest(
        "POST",
        `/api/issues/${id}/escrow/claim`,
        { index: 0, note: "Materials delivered." },
        as(stranger.email),
      ),
      params({ id }),
    );
    expect(response.status).toBe(403);
  });
});
