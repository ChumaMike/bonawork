/**
 * Accounts beyond the first invite: signing out everywhere, approval by an
 * operator, organisations and their administrators, the record of what
 * operators did, and the walls between organisations and between repairs.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as resetRoute from "@/app/api/auth/reset/[token]/route";
import * as revokeRoute from "@/app/api/auth/session/revoke/route";
import * as sessionRoute from "@/app/api/auth/session/route";
import * as invitesRoute from "@/app/api/invites/route";
import * as inviteRoute from "@/app/api/invites/[token]/route";
import * as caseEvidenceRoute from "@/app/api/issues/[id]/case-evidence/route";
import * as exceptionsRoute from "@/app/api/issues/[id]/exceptions/route";
import * as partiesRoute from "@/app/api/issues/[id]/parties/route";
import * as accountsRoute from "@/app/api/operator/accounts/route";
import * as auditRoute from "@/app/api/operator/audit/route";
import * as organisationsRoute from "@/app/api/operator/organisations/route";
import * as organisationRoute from "@/app/api/organisation/route";

import { schema } from "../db";
import { listMyRepairs } from "../escrow/mine";
import { assignContractor, takeSeat } from "../escrow/parties";
import { listNotifications } from "../notifications";
import { addSchool } from "../operator/schools";
import { createReport } from "../reports/create";
import {
  body,
  createTestWorld,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import { createInvite, createResetLink, type AccountActor } from "./accounts";
import { listAdminAudit } from "./audit";
import { addOrganisation, myOrganisation, type MyOrganisation } from "./organisations";
import { createSessionToken, sessionFor, type Session } from "./session";

const PASSWORD = "a-long-enough-password";
let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let schoolId: string;
let funderOrg: string;
let otherFunderOrg: string;
let contractorOrg: string;
let orgAdmin: AccountActor;
let rivalAdmin: AccountActor;

const cookieFor = (actor: { id: string }, version = 0) => ({
  cookie: `bona_session=${createSessionToken(actor.id, world.ctx.secret, Date.now(), version)}`,
});
const tokenOf = (url: string) => decodeURIComponent(url.split("/").at(-1)!);
const cookieOf = (response: Response) => ({
  cookie: (response.headers.get("set-cookie") ?? "").split(";")[0],
});
const whoAmI = async (headers: Record<string, string>) =>
  body<Session | null>(
    await sessionRoute.GET(jsonRequest("GET", "/api/auth/session", undefined, headers)),
  );
const signIn = (email: string, password = PASSWORD) =>
  sessionRoute.POST(jsonRequest("POST", "/api/auth/session", { email, password }));
const mail = (name: string) => `${name.toLowerCase().replace(/\W+/g, ".")}@orgs.test`;

/** Makes an account from an invite created by `by`, through the routes. */
async function invited(
  by: { id: string } | null,
  invite: Record<string, unknown>,
  name: string,
): Promise<{ actor: AccountActor; status: number; inviteStatus: number }> {
  let url: string;
  if (by === null) {
    const made = await createInvite(world.ctx.db, {
      actor: null,
      invite: invite as never,
    });
    url = `/invite/${made.token}`;
  } else {
    const made = await invitesRoute.POST(
      jsonRequest("POST", "/api/invites", invite, cookieFor(by)),
    );
    if (made.status !== 201) {
      return { actor: null as never, status: 0, inviteStatus: made.status };
    }
    url = (await body<{ url: string }>(made)).url;
  }
  const accepted = await inviteRoute.POST(
    jsonRequest("POST", "/api/invites/x", {
      displayName: name,
      email: mail(name),
      password: PASSWORD,
    }),
    params({ token: tokenOf(url) }),
  );
  const [user] = await world.ctx.db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, mail(name)));
  return {
    actor: user ? sessionFor(user).actor : (null as never),
    status: accepted.status,
    inviteStatus: 201,
  };
}

beforeAll(async () => {
  world = await createTestWorld();
  operator = (
    await invited(null, { role: "district_official", operator: true }, "Olwethu Operator")
  ).actor;
  schoolId = (
    await addSchool(world.ctx.db, {
      actor: operator,
      school: {
        name: "Orgs Primary School",
        town: "Sebokeng",
        district: "Sedibeng West",
        province: "gauteng",
        phase: "primary",
      },
    })
  ).id;
  school = (
    await invited(
      operator,
      { role: "school_admin", institutionId: schoolId },
      "Nomsa Principal",
    )
  ).actor;
  const add = (kind: "funder" | "contractor" | "reviewer", name: string) =>
    addOrganisation(world.ctx.db, { actor: operator, kind, name });
  funderOrg = (await add("funder", "Thuto Trust")).id;
  otherFunderOrg = (await add("funder", "Rival Foundation")).id;
  contractorOrg = (await add("contractor", "Dube Plumbing")).id;
  orgAdmin = (
    await invited(
      operator,
      { role: "buyer", organisationId: funderOrg, orgAdmin: true },
      "Fikile Admin",
    )
  ).actor;
  rivalAdmin = (
    await invited(
      operator,
      { role: "buyer", organisationId: otherFunderOrg, orgAdmin: true },
      "Rival Admin",
    )
  ).actor;
}, 120_000);

afterAll(async () => {
  await world.close();
});

describe("signing out everywhere", () => {
  it("ends every session when the password is reset", async () => {
    const person = (await invited(operator, { role: "supplier" }, "Reset Person")).actor;
    const stolen = cookieOf(await signIn(mail("Reset Person")));
    expect((await whoAmI(stolen))?.user.id).toBe(person.id);

    const { token } = await createResetLink(world.ctx.db, {
      actor: operator,
      userId: person.id,
    });
    const reset = await resetRoute.POST(
      jsonRequest("POST", "/api/auth/reset/x", { password: "another-long-password" }),
      params({ token }),
    );
    expect(reset.status).toBe(200);
    // The old session is dead; the one the reset gave works.
    expect(await whoAmI(stolen)).toBeNull();
    expect((await whoAmI(cookieOf(reset)))?.user.id).toBe(person.id);
  });

  it("lets a person sign themselves out of every device", async () => {
    const person = (await invited(operator, { role: "supplier" }, "Phone Loser")).actor;
    const phone = cookieOf(await signIn(mail("Phone Loser")));
    const laptop = cookieOf(await signIn(mail("Phone Loser")));
    const done = await revokeRoute.POST(
      jsonRequest("POST", "/api/auth/session/revoke", undefined, laptop),
    );
    expect(done.status).toBe(200);
    expect(done.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    expect(await whoAmI(phone)).toBeNull();
    expect(await whoAmI(laptop)).toBeNull();
    // The password still works.
    expect((await whoAmI(cookieOf(await signIn(mail("Phone Loser")))))?.user.id).toBe(
      person.id,
    );
    expect(
      (await revokeRoute.POST(jsonRequest("POST", "/api/auth/session/revoke"))).status,
    ).toBe(401);
  });

  it("lets only an operator sign someone else out, and a suspension does it too", async () => {
    const person = (await invited(operator, { role: "supplier" }, "Signed Out")).actor;
    const cookie = cookieOf(await signIn(mail("Signed Out")));
    const act = (who: { id: string }, action: string) =>
      accountsRoute.POST(
        jsonRequest(
          "POST",
          "/api/operator/accounts",
          { action, userId: person.id },
          cookieFor(who),
        ),
      );
    expect((await act(school, "sign_out")).status).toBe(403);
    expect((await whoAmI(cookie))?.user.id).toBe(person.id);
    expect((await act(operator, "sign_out")).status).toBe(200);
    expect(await whoAmI(cookie)).toBeNull();

    const again = cookieOf(await signIn(mail("Signed Out")));
    expect((await act(operator, "suspend")).status).toBe(200);
    expect(await whoAmI(again)).toBeNull();
    expect((await act(operator, "restore")).status).toBe(200);
    // Restoring does not bring the old session back.
    expect(await whoAmI(again)).toBeNull();
    expect((await signIn(mail("Signed Out"))).status).toBe(200);
  });
});

describe("approval by an operator", () => {
  it("is given with an operator's invite and waited for with anyone else's", async () => {
    const direct = (await invited(operator, { role: "supplier" }, "Direct Contractor"))
      .actor;
    expect((await whoAmI(cookieFor(direct)))?.user.pending).toBe(false);

    const viaSchool = (await invited(school, { role: "supplier" }, "School Contractor"))
      .actor;
    expect((await whoAmI(cookieFor(viaSchool)))?.user.pending).toBe(true);
    // The operators are told, without the person's name.
    const notes = (await listNotifications(world.ctx.db, operator.id)).items.filter(
      (n) => n.kind === "account_pending",
    );
    expect(notes.length).toBeGreaterThan(0);
    expect(notes[0].href).toBe("/operator/people");
    expect(JSON.stringify(notes)).not.toMatch(/School Contractor|orgs\.test/);
  });

  it("keeps a waiting account off every repair until it is approved", async () => {
    const report = await createReport(
      { db: world.ctx.db, ledger: world.ctx.ledger, store: world.ctx.store },
      {
        actor: school,
        institutionIdOrSlug: schoolId,
        category: "sanitation",
        title: "Blocked drain",
        description: "The drain overflows when it rains.",
        location: "Behind Grade 4",
        anonymous: false,
        uploads: [],
      },
    );
    const name = (email: string) =>
      partiesRoute.POST(
        jsonRequest(
          "POST",
          `/api/issues/${report.id}/parties`,
          { role: "contractor", email },
          cookieFor(school),
        ),
        params({ id: report.id }),
      );
    const waiting = await name(mail("School Contractor"));
    expect(waiting.status).toBe(409);
    expect(JSON.stringify(await waiting.json())).toMatch(/not approved/);

    // A funder invited by their organisation's admin waits too.
    const colleague = (
      await invited(
        orgAdmin,
        { role: "buyer", organisationId: funderOrg },
        "Waiting Funder",
      )
    ).actor;
    await expect(
      takeSeat(world.ctx.db, {
        reportIdOrReference: report.id,
        role: "funder",
        actor: colleague,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    // And cannot invite anyone meanwhile.
    expect(
      (
        await invitesRoute.POST(
          jsonRequest("POST", "/api/invites", { role: "buyer" }, cookieFor(colleague)),
        )
      ).status,
    ).toBe(403);

    // Only an operator approves.
    const [contractorRow] = await world.ctx.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, mail("School Contractor")));
    const approve = (who: { id: string }, userId: string) =>
      accountsRoute.POST(
        jsonRequest(
          "POST",
          "/api/operator/accounts",
          { action: "approve", userId },
          cookieFor(who),
        ),
      );
    expect((await approve(school, contractorRow.id)).status).toBe(403);
    expect((await approve(operator, contractorRow.id)).status).toBe(200);
    expect((await approve(operator, colleague.id)).status).toBe(200);

    expect((await name(mail("School Contractor"))).status).toBe(201);
    await takeSeat(world.ctx.db, {
      reportIdOrReference: report.id,
      role: "funder",
      actor: colleague,
    });
    expect((await whoAmI(cookieFor(colleague)))?.user.pending).toBe(false);
    const told = (await listNotifications(world.ctx.db, colleague.id)).items;
    expect(told.some((n) => n.kind === "account_approved")).toBe(true);
  });
});

describe("organisations", () => {
  it("are added only by an operator, with one name per kind", async () => {
    const add = (who: { id: string }, kind: string, name: string) =>
      organisationsRoute.POST(
        jsonRequest(
          "POST",
          "/api/operator/organisations",
          { kind, name },
          cookieFor(who),
        ),
      );
    expect((await add(school, "funder", "Sneaky Trust")).status).toBe(403);
    expect((await add(orgAdmin, "funder", "Sneaky Trust")).status).toBe(403);
    expect((await add(operator, "funder", "thuto trust")).status).toBe(409);
    // The same name for another kind of organisation is a different organisation.
    expect((await add(operator, "reviewer", "Thuto Trust")).status).toBe(201);
    expect((await add(operator, "bank", "Some Bank")).status).toBe(422);

    const list = await body<
      { name: string; kind: string; members: number; admins: number }[]
    >(
      await organisationsRoute.GET(
        jsonRequest("GET", "/api/operator/organisations", undefined, cookieFor(operator)),
      ),
    );
    expect(
      list.find((o) => o.name === "Thuto Trust" && o.kind === "funder"),
    ).toMatchObject({
      admins: 1,
    });
    expect(
      (
        await organisationsRoute.GET(
          jsonRequest(
            "GET",
            "/api/operator/organisations",
            undefined,
            cookieFor(orgAdmin),
          ),
        )
      ).status,
    ).toBe(403);
  });

  it("take people only in the role the organisation holds", async () => {
    const wrongRole = await invited(
      operator,
      { role: "supplier", organisationId: funderOrg },
      "Wrong Role",
    );
    expect(wrongRole.inviteStatus).toBe(422);
    const noOrg = await invited(operator, { role: "buyer", orgAdmin: true }, "No Org");
    expect(noOrg.inviteStatus).toBe(422);
    const fromSchool = await invited(
      school,
      { role: "supplier", organisationId: contractorOrg },
      "From School",
    );
    expect(fromSchool.inviteStatus).toBe(403);
  });

  it("let an administrator grow their own organisation and no other", async () => {
    const tries: [string, Record<string, unknown>, number][] = [
      [
        "a colleague in their own organisation",
        { role: "buyer", organisationId: funderOrg },
        201,
      ],
      [
        "someone in a rival organisation",
        { role: "buyer", organisationId: otherFunderOrg },
        403,
      ],
      ["someone with no organisation", { role: "buyer" }, 403],
      ["a contractor", { role: "supplier", organisationId: contractorOrg }, 403],
      [
        "a second administrator",
        { role: "buyer", organisationId: funderOrg, orgAdmin: true },
        403,
      ],
      ["an operator", { role: "buyer", organisationId: funderOrg, operator: true }, 403],
    ];
    for (const [what, invite, expected] of tries) {
      const made = await invitesRoute.POST(
        jsonRequest("POST", "/api/invites", invite, cookieFor(orgAdmin)),
      );
      expect(made.status, what).toBe(expected);
    }
    // A member who is not the administrator invites nobody.
    const member = (
      await invited(
        operator,
        { role: "buyer", organisationId: funderOrg },
        "Plain Member",
      )
    ).actor;
    expect(
      (
        await invitesRoute.POST(
          jsonRequest(
            "POST",
            "/api/invites",
            { role: "buyer", organisationId: funderOrg },
            cookieFor(member),
          ),
        )
      ).status,
    ).toBe(403);
  });

  it("show an administrator their own people, and nobody another organisation", async () => {
    const mine = async (who: { id: string }) =>
      body<MyOrganisation | null>(
        await organisationRoute.GET(
          jsonRequest("GET", "/api/organisation", undefined, cookieFor(who)),
        ),
      );
    const forAdmin = (await mine(orgAdmin))!;
    expect(forAdmin).toMatchObject({ name: "Thuto Trust", kind: "funder", admin: true });
    expect(forAdmin.members.map((m) => m.displayName)).toEqual(
      expect.arrayContaining(["Fikile Admin", "Plain Member", "Waiting Funder"]),
    );
    expect(forAdmin.members.every((m) => m.email?.endsWith("@orgs.test"))).toBe(true);
    expect(JSON.stringify(forAdmin)).not.toMatch(/Rival/);

    const [member] = await world.ctx.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, mail("Plain Member")));
    const forMember = (await mine(member))!;
    expect(forMember.admin).toBe(false);
    // Themselves and who to ask, and no colleague's email address.
    expect(forMember.members.map((m) => m.displayName).sort()).toEqual([
      "Fikile Admin",
      "Plain Member",
    ]);
    expect(forMember.members.find((m) => !m.you)?.email).toBeNull();

    expect((await mine(rivalAdmin))!.name).toBe("Rival Foundation");
    expect(await mine(school)).toBeNull();
    expect(await myOrganisation(world.ctx.db, operator.id)).toBeNull();
    expect(
      (await organisationRoute.GET(jsonRequest("GET", "/api/organisation"))).status,
    ).toBe(401);
  });

  it("give a colleague no way into another colleague's repair", async () => {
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
    await assignContractor(world.ctx.db, {
      reportIdOrReference: report.id,
      email: mail("Direct Contractor"),
      actor: school,
    });
    // The organisation's administrator funds it.
    await takeSeat(world.ctx.db, {
      reportIdOrReference: report.id,
      role: "funder",
      actor: orgAdmin,
    });
    const [colleague] = await world.ctx.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, mail("Plain Member")));
    const colleagueActor = sessionFor(colleague).actor;
    for (const who of [colleagueActor, rivalAdmin]) {
      expect(
        (await listMyRepairs(world.ctx.db, who)).some((r) => r.id === report.id),
      ).toBe(false);
      expect(
        (
          await caseEvidenceRoute.GET(
            jsonRequest(
              "GET",
              `/api/issues/${report.id}/case-evidence`,
              undefined,
              cookieFor(who),
            ),
            params({ id: report.id }),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await exceptionsRoute.GET(
            jsonRequest(
              "GET",
              `/api/issues/${report.id}/exceptions`,
              undefined,
              cookieFor(who),
            ),
            params({ id: report.id }),
          )
        ).status,
      ).toBe(403);
      await expect(
        takeSeat(world.ctx.db, {
          reportIdOrReference: report.id,
          role: "funder",
          actor: who,
        }),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
    // The person seated on it still gets in.
    expect(
      (
        await caseEvidenceRoute.GET(
          jsonRequest(
            "GET",
            `/api/issues/${report.id}/case-evidence`,
            undefined,
            cookieFor(orgAdmin),
          ),
          params({ id: report.id }),
        )
      ).status,
    ).toBe(200);
  });
});

describe("the record of what operators did", () => {
  it("holds each action, by whom, with nothing secret in it", async () => {
    const entries = await listAdminAudit(world.ctx.db, operator);
    const actions = new Set(entries.map((e) => e.action));
    for (const action of [
      "invite_made",
      "school_added",
      "organisation_added",
      "account_approved",
      "account_suspended",
      "account_restored",
      "sessions_revoked",
      "reset_link_made",
    ]) {
      expect(actions.has(action), action).toBe(true);
    }
    expect(entries.find((e) => e.action === "organisation_added")?.by).toBe(
      "Olwethu Operator",
    );
    // The first operator's own invite was made with no account.
    expect(entries.at(-1)).toMatchObject({
      action: "invite_made",
      by: "Set-up (no account)",
    });
    const text = JSON.stringify(entries);
    expect(text).not.toMatch(
      /\/invite\/|\/reset\/|a-long-enough-password|another-long-password/,
    );
    expect(text).not.toMatch(/[A-Za-z0-9_-]{43}/);
    // Newest first.
    const times = entries.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);
  });

  it("is read only by operators and cannot be changed through any route", async () => {
    const get = (who?: { id: string }) =>
      auditRoute.GET(
        jsonRequest("GET", "/api/operator/audit", undefined, who ? cookieFor(who) : {}),
      );
    expect((await get()).status).toBe(401);
    expect((await get(school)).status).toBe(403);
    expect((await get(orgAdmin)).status).toBe(403);
    expect((await get(operator)).status).toBe(200);
    expect(Object.keys(auditRoute)).toEqual(["GET"]);
  });
});
