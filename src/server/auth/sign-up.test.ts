/**
 * People who sign themselves up: the account waits, holds no school or
 * organisation, and only an operator's approval puts it where it asked to be.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as signUpRoute from "@/app/api/auth/sign-up/route";
import * as workspaceRoute from "@/app/api/schools/workspace/route";
import { POLICY_VERSION } from "@/app/privacy/policy";

import { schema } from "../db";
import { addSchool } from "../operator/schools";
import { body, createTestWorld, jsonRequest, type TestWorld } from "../test/harness";
import {
  approveAccount,
  createInvite,
  acceptInvite,
  listAccounts,
  type AccountActor,
} from "./accounts";
import { hasAcceptedPolicies } from "./privacy";
import { createSessionToken, sessionFor, type Session } from "./session";

let world: TestWorld;
let operator: AccountActor;
let n = 0;

const form = (extra: Record<string, unknown>) => ({
  displayName: "Thandi Signup",
  email: `person${(n += 1)}@signup.test`,
  password: "a-long-enough-password",
  policyVersion: POLICY_VERSION,
  adult: true,
  ...extra,
});
const send = (data: Record<string, unknown>) =>
  signUpRoute.POST(jsonRequest("POST", "/api/auth/sign-up", data));
const userOf = async (email: string) =>
  (
    await world.ctx.db.select().from(schema.users).where(eq(schema.users.email, email))
  )[0];

beforeAll(async () => {
  world = await createTestWorld();
  const { token } = await createInvite(world.ctx.db, {
    actor: null,
    invite: { role: "district_official", operator: true },
  });
  const user = await acceptInvite(world.ctx.db, {
    token,
    displayName: "Olwethu Operator",
    email: "operator@signup.test",
    password: "a-long-enough-password",
  });
  operator = sessionFor(user).actor;
  await addSchool(world.ctx.db, {
    actor: operator,
    school: {
      name: "Signup Primary",
      town: "Soweto",
      district: "Johannesburg Central",
      province: "gauteng",
      phase: "primary",
      externalRef: "0700123456",
    },
  });
});
beforeEach(async () => {
  await world.ctx.db.delete(schema.reportLimits);
});
afterAll(() => world.close());

describe("signing up", () => {
  it("makes a waiting account, signed in, that holds no school yet", async () => {
    const data = form({ kind: "school", emis: "700123456" });
    const response = await send(data);
    expect(response.status).toBe(201);
    expect((await body<Session>(response)).user.pending).toBe(true);
    const user = await userOf(data.email as string);
    expect(user.role).toBe("school_admin");
    expect(user.institutionId).toBeNull();
    expect(user.approvedAt).toBeNull();
    expect(await hasAcceptedPolicies(world.ctx.db, user.id)).toBe(true);
    // The school's private page is closed to it.
    const cookie = `bona_session=${createSessionToken(user.id, world.ctx.secret, Date.now(), 0)}`;
    const page = await workspaceRoute.GET(
      jsonRequest("GET", "/api/schools/workspace", undefined, { cookie }),
    );
    expect(page.status).toBe(403);
    // The operator sees what it claims.
    const listed = (await listAccounts(world.ctx.db, operator)).find(
      (a) => a.id === user.id,
    );
    expect(listed?.request).toMatchObject({
      emis: "700123456",
      school: "Signup Primary",
    });
  });

  it("joins the school only when an operator approves it", async () => {
    const data = form({ kind: "school", emis: "0700123456" });
    await send(data);
    const user = await userOf(data.email as string);
    await approveAccount(world.ctx.db, { actor: operator, userId: user.id });
    const after = await userOf(data.email as string);
    expect(after.approvedAt).not.toBeNull();
    expect(after.institutionId).not.toBeNull();
  });

  it("cannot be approved for a school that is not on BonaWork yet", async () => {
    const data = form({ kind: "school", emis: "999", schoolName: "New High" });
    await send(data);
    const user = await userOf(data.email as string);
    await expect(
      approveAccount(world.ctx.db, { actor: operator, userId: user.id }),
    ).rejects.toThrow(/Add the school/);
    expect((await userOf(data.email as string)).approvedAt).toBeNull();
  });

  it("makes a new organisation on approval, with the person as its administrator", async () => {
    const first = form({ kind: "funder", organisationName: "  Ubuntu   Fund " });
    await send(first);
    const admin = await userOf(first.email as string);
    expect(admin.organisationId).toBeNull();
    expect(await world.ctx.db.select().from(schema.organisations)).toHaveLength(0);
    await approveAccount(world.ctx.db, { actor: operator, userId: admin.id });
    const made = await userOf(first.email as string);
    expect(made.orgAdmin).toBe(true);
    // A second person naming it joins as a member, after approval.
    const second = form({ kind: "funder", organisationName: "ubuntu fund" });
    await send(second);
    const member = await userOf(second.email as string);
    await approveAccount(world.ctx.db, { actor: operator, userId: member.id });
    const joined = await userOf(second.email as string);
    expect(joined.organisationId).toBe(made.organisationId);
    expect(joined.orgAdmin).toBe(false);
  });

  it("refuses children, old terms, test addresses, scripts and a second account", async () => {
    expect((await send(form({ kind: "funder", adult: false }))).status).toBe(422);
    expect((await send(form({ kind: "funder", policyVersion: "old" }))).status).toBe(409);
    expect((await send(form({ kind: "funder", email: "x@school.demo" }))).status).toBe(
      422,
    );
    expect((await send(form({ kind: "funder", leave_empty: "bot" }))).status).toBe(422);
    expect((await send(form({ kind: "school" }))).status).toBe(422);
    const data = form({ kind: "contractor" });
    expect((await send(data)).status).toBe(201);
    expect((await send({ ...data })).status).toBe(409);
  });

  it("stops many accounts from one network", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await send(form({ kind: "reviewer" }))).status);
    }
    expect(statuses.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
    expect(statuses[5]).toBe(429);
  });
});

describe("a school's own team", () => {
  it("lets an approved school administrator invite a colleague to that school only", async () => {
    const data = form({ kind: "school", emis: "700123456" });
    await send(data);
    const head = await userOf(data.email as string);
    await approveAccount(world.ctx.db, { actor: operator, userId: head.id });
    const principal = sessionFor(await userOf(data.email as string))
      .actor as AccountActor;
    const { link } = await createInvite(world.ctx.db, {
      actor: principal,
      invite: { role: "school_admin", institutionId: principal.institutionId },
    });
    expect(link.institutionId).toBe(principal.institutionId);
    const other = await addSchool(world.ctx.db, {
      actor: operator,
      school: {
        name: "Other Primary",
        town: "Soweto",
        district: "Johannesburg Central",
        province: "gauteng",
        phase: "primary",
      },
    });
    await expect(
      createInvite(world.ctx.db, {
        actor: principal,
        invite: { role: "school_admin", institutionId: other.id },
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      createInvite(world.ctx.db, {
        actor: principal,
        invite: { role: "buyer" },
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
