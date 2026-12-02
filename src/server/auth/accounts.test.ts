/**
 * Real accounts: nobody signs themselves up. An invite fixes the role, works
 * once and expires; a reset link does the same for a password; a suspended
 * account is signed out; five wrong passwords lock an account for a while.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as accountsRoute from "@/app/api/operator/accounts/route";
import * as bootstrapRoute from "@/app/api/operator/bootstrap/route";
import * as invitesRoute from "@/app/api/invites/route";
import * as inviteRoute from "@/app/api/invites/[token]/route";
import * as resetRoute from "@/app/api/auth/reset/[token]/route";
import * as sessionRoute from "@/app/api/auth/session/route";

import { schema } from "../db";
import { HttpError } from "../http";
import { addSchool } from "../operator/schools";
import { resetDatabase } from "../seed";
import {
  body,
  createTestWorld,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import {
  LOCK_MINUTES,
  MAX_FAILED_SIGN_INS,
  acceptInvite,
  createInvite,
  describeInvite,
  type AccountActor,
} from "./accounts";
import {
  accountForGoogle,
  newGoogleState,
  profileFromIdToken,
  readGoogleState,
} from "./google";
import { readSession, sessionFor } from "./session";

let world: TestWorld;
let operator: AccountActor;
let operatorCookie: Record<string, string>;
let schoolId: string;
let sampleSchoolId: string;

const PASSWORD = "a-long-enough-password";
const tokenOf = (url: string) => url.split("/").pop()!;
const cookieOf = (response: Response) => ({
  cookie: response.headers.get("set-cookie")!.split(";")[0],
});

async function userByEmail(email: string) {
  const [user] = await world.ctx.db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email));
  return user;
}

beforeAll(async () => {
  world = await createTestWorld();
  const [sample] = await world.ctx.db.select().from(schema.institutions).limit(1);
  sampleSchoolId = sample.id;

  // The first operator comes from the secret-guarded bootstrap route.
  const made = await bootstrapRoute.POST(
    jsonRequest(
      "POST",
      "/api/operator/bootstrap",
      { email: "operator@accounts.test" },
      { "x-cron-secret": "test-cron-secret" },
    ),
  );
  expect(made.status).toBe(201);
  const { url } = await body<{ url: string }>(made);
  const accepted = await inviteRoute.POST(
    jsonRequest("POST", "/api/invites/x", {
      displayName: "Olwethu Operator",
      email: "operator@accounts.test",
      password: PASSWORD,
    }),
    params({ token: tokenOf(url) }),
  );
  expect(accepted.status).toBe(201);
  operatorCookie = cookieOf(accepted);
  const user = await userByEmail("operator@accounts.test");
  operator = sessionFor(user).actor;
  schoolId = (
    await addSchool(world.ctx.db, {
      actor: operator,
      school: {
        name: "Accounts Test Primary",
        town: "Sebokeng",
        district: "Sedibeng West",
        province: "gauteng",
        phase: "primary",
      },
    })
  ).id;
}, 60_000);

afterAll(async () => {
  await world.close();
});

describe("the first operator", () => {
  it("is an operator with a read-only role", () => {
    expect(operator.operator).toBe(true);
    expect(operator.role).toBe("district_official");
  });

  it("cannot be made twice, and never without the secret", async () => {
    const again = await bootstrapRoute.POST(
      jsonRequest("POST", "/api/operator/bootstrap", undefined, {
        "x-cron-secret": "test-cron-secret",
      }),
    );
    expect(again.status).toBe(409);
    const noSecret = await bootstrapRoute.POST(
      jsonRequest("POST", "/api/operator/bootstrap"),
    );
    expect(noSecret.status).toBe(403);
  });
});

describe("invites", () => {
  it("make an account with the invited role, once", async () => {
    const { token } = await createInvite(world.ctx.db, {
      actor: operator,
      invite: { role: "buyer", note: "Vaal fund" },
    });
    expect((await describeInvite(world.ctx.db, token))?.state).toBe("open");

    const user = await acceptInvite(world.ctx.db, {
      token,
      displayName: "Fikile Funder",
      email: "Fikile@Accounts.Test",
      password: PASSWORD,
    });
    expect(user.role).toBe("buyer");
    expect(user.email).toBe("fikile@accounts.test");
    expect(user.operator).toBe(false);
    expect(user.publicLabel).toMatch(/^Funder F-[0-9A-F]{4}$/);
    expect(user.passwordHash).not.toContain(PASSWORD);

    expect((await describeInvite(world.ctx.db, token))?.state).toBe("used");
    await expect(
      acceptInvite(world.ctx.db, {
        token,
        displayName: "Someone Else",
        email: "else@accounts.test",
        password: PASSWORD,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await userByEmail("else@accounts.test")).toBeUndefined();
  });

  it("store only a hash of the link", async () => {
    const { token, link } = await createInvite(world.ctx.db, {
      actor: operator,
      invite: { role: "supplier" },
    });
    expect(link.tokenHash).not.toBe(token);
    const rows = await world.ctx.db.select().from(schema.accountLinks);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("expire after a week, and can be tied to one email address", async () => {
    const { token } = await createInvite(world.ctx.db, {
      actor: operator,
      invite: { role: "supplier", email: "themba@accounts.test" },
    });
    await expect(
      acceptInvite(world.ctx.db, {
        token,
        displayName: "Not Themba",
        email: "other@accounts.test",
        password: PASSWORD,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const later = Date.now() + 8 * 86_400_000;
    expect((await describeInvite(world.ctx.db, token, later))?.state).toBe("expired");
    await expect(
      acceptInvite(world.ctx.db, {
        token,
        displayName: "Themba Zulu",
        email: "themba@accounts.test",
        password: PASSWORD,
        now: later,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("refuse a short password and an email already in use", async () => {
    const { token } = await createInvite(world.ctx.db, {
      actor: operator,
      invite: { role: "independent_reviewer" },
    });
    await expect(
      acceptInvite(world.ctx.db, {
        token,
        displayName: "Sipho Reviewer",
        email: "sipho@accounts.test",
        password: "short",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      acceptInvite(world.ctx.db, {
        token,
        displayName: "Sipho Reviewer",
        email: "operator@accounts.test",
        password: PASSWORD,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    // Neither attempt used the link up.
    expect((await describeInvite(world.ctx.db, token))?.state).toBe("open");
  });

  it("need a school for a school admin", async () => {
    await expect(
      createInvite(world.ctx.db, { actor: operator, invite: { role: "school_admin" } }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    // Never into one of the walk-through's sample schools.
    await expect(
      createInvite(world.ctx.db, {
        actor: operator,
        invite: { role: "school_admin", institutionId: sampleSchoolId },
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    const { token } = await createInvite(world.ctx.db, {
      actor: operator,
      invite: { role: "school_admin", institutionId: schoolId },
    });
    const user = await acceptInvite(world.ctx.db, {
      token,
      displayName: "Nomvula Principal",
      email: "principal@accounts.test",
      password: PASSWORD,
    });
    expect(user.institutionId).toBe(schoolId);
  });

  it("let a school invite contractors only, and never an operator", async () => {
    const school = sessionFor(await userByEmail("principal@accounts.test")).actor;
    const made = await createInvite(world.ctx.db, {
      actor: school,
      invite: { role: "supplier" },
    });
    expect(made.link.role).toBe("supplier");
    for (const invite of [
      { role: "buyer" as const },
      { role: "independent_reviewer" as const },
      { role: "supplier" as const, operator: true },
    ]) {
      const error = await createInvite(world.ctx.db, { actor: school, invite }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).code).toBe("forbidden");
    }
  });

  it("are listed and cancelled through the route, and a cancelled link is dead", async () => {
    const made = await invitesRoute.POST(
      jsonRequest(
        "POST",
        "/api/invites",
        { role: "buyer", note: "cancel me" },
        operatorCookie,
      ),
    );
    expect(made.status).toBe(201);
    const { id, url } = await body<{ id: string; url: string }>(made);
    expect(url).toMatch(/\/invite\/[\w-]{40,}$/);

    const listed = await body<{ id: string; state: string }[]>(
      await invitesRoute.GET(
        jsonRequest("GET", "/api/invites", undefined, operatorCookie),
      ),
    );
    expect(listed.find((i) => i.id === id)?.state).toBe("open");
    expect(JSON.stringify(listed)).not.toContain(tokenOf(url));

    const cancelled = await invitesRoute.DELETE(
      jsonRequest("DELETE", "/api/invites", { id }, operatorCookie),
    );
    expect(cancelled.status).toBe(200);
    const refused = await inviteRoute.POST(
      jsonRequest("POST", "/api/invites/x", {
        displayName: "Too Late",
        email: "late@accounts.test",
        password: PASSWORD,
      }),
      params({ token: tokenOf(url) }),
    );
    expect(refused.status).toBe(409);
  });

  it("cannot be made by a signed-out visitor or a funder", async () => {
    const signedOut = await invitesRoute.POST(
      jsonRequest("POST", "/api/invites", { role: "buyer" }),
    );
    expect(signedOut.status).toBe(401);
    const funder = await invitesRoute.POST(
      jsonRequest(
        "POST",
        "/api/invites",
        { role: "buyer" },
        world.as("buyer@vaalridge.demo"),
      ),
    );
    expect(funder.status).toBe(403);
  });
});

describe("the operator's account list", () => {
  it("is closed to everyone else", async () => {
    const response = await accountsRoute.GET(
      jsonRequest(
        "GET",
        "/api/operator/accounts",
        undefined,
        world.as("district@vaalridge.demo"),
      ),
    );
    expect(response.status).toBe(403);
  });

  it("suspends an account, which signs it out, and restores it", async () => {
    const user = await userByEmail("fikile@accounts.test");
    const signIn = () =>
      sessionRoute.POST(
        jsonRequest("POST", "/api/auth/session", {
          email: "fikile@accounts.test",
          password: PASSWORD,
        }),
      );
    const first = await signIn();
    expect(first.status).toBe(200);
    const request = new Request("http://bona.test/", { headers: cookieOf(first) });
    expect(await readSession(request, world.ctx.db, world.ctx.secret)).not.toBeNull();

    const act = (action: string, userId: string) =>
      accountsRoute.POST(
        jsonRequest("POST", "/api/operator/accounts", { action, userId }, operatorCookie),
      );
    expect((await act("suspend", user.id)).status).toBe(200);
    expect(await readSession(request, world.ctx.db, world.ctx.secret)).toBeNull();
    expect((await signIn()).status).toBe(403);

    expect((await act("suspend", operator.id)).status).toBe(409);

    expect((await act("restore", user.id)).status).toBe(200);
    expect((await signIn()).status).toBe(200);
  });

  it("makes a reset link that sets a new password once", async () => {
    const user = await userByEmail("fikile@accounts.test");
    const made = await accountsRoute.POST(
      jsonRequest(
        "POST",
        "/api/operator/accounts",
        { action: "reset_link", userId: user.id },
        operatorCookie,
      ),
    );
    expect(made.status).toBe(201);
    const { url } = await body<{ url: string }>(made);
    const token = tokenOf(url);

    const reset = (password: string) =>
      resetRoute.POST(
        jsonRequest("POST", "/api/auth/reset/x", { password }),
        params({ token }),
      );
    expect((await reset("short")).status).toBe(422);
    expect((await reset("a-brand-new-password")).status).toBe(200);
    expect((await reset("another-new-password")).status).toBe(409);

    const old = await sessionRoute.POST(
      jsonRequest("POST", "/api/auth/session", {
        email: "fikile@accounts.test",
        password: PASSWORD,
      }),
    );
    expect(old.status).toBe(401);
    const fresh = await sessionRoute.POST(
      jsonRequest("POST", "/api/auth/session", {
        email: "fikile@accounts.test",
        password: "a-brand-new-password",
      }),
    );
    expect(fresh.status).toBe(200);
  });
});

describe("the test-data reset", () => {
  it("refuses to run once a real account exists, because it would delete it", async () => {
    await expect(resetDatabase(world.ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(await userByEmail("operator@accounts.test")).toBeDefined();
  });
});

describe("the sign-in lock", () => {
  it("locks after five wrong passwords, even for the right one, then opens again", async () => {
    const { token } = await createInvite(world.ctx.db, {
      actor: operator,
      invite: { role: "supplier" },
    });
    await acceptInvite(world.ctx.db, {
      token,
      displayName: "Lerato Locked",
      email: "lerato@accounts.test",
      password: PASSWORD,
    });
    const signIn = (password: string) =>
      sessionRoute.POST(
        jsonRequest("POST", "/api/auth/session", {
          email: "lerato@accounts.test",
          password,
        }),
      );
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) {
      expect((await signIn("wrong-password")).status).toBe(401);
    }
    // Locked: the right password gets the same reply as a wrong one, so the
    // answer never says an account exists or is locked.
    const wrong = await signIn("wrong-password");
    const locked = await signIn(PASSWORD);
    expect(locked.status).toBe(401);
    expect(await locked.text()).toBe(await wrong.text());

    // Move the lock into the past: the account opens with the right password.
    await world.ctx.db
      .update(schema.users)
      .set({ lockedUntil: new Date(Date.now() - 1000).toISOString() })
      .where(eq(schema.users.email, "lerato@accounts.test"));
    expect((await signIn(PASSWORD)).status).toBe(200);
    const user = await userByEmail("lerato@accounts.test");
    expect(user.failedSignIns).toBe(0);
    expect(user.lockedUntil).toBeNull();
    expect(LOCK_MINUTES).toBeGreaterThan(0);
  });
});

describe("sign in with Google", () => {
  const CLIENT = "client-id.apps.googleusercontent.com";
  const idToken = (claims: Record<string, unknown>) =>
    `h.${Buffer.from(
      JSON.stringify({
        iss: "https://accounts.google.com",
        aud: CLIENT,
        exp: Math.floor(Date.now() / 1000) + 600,
        email_verified: true,
        ...claims,
      }),
    ).toString("base64url")}.s`;

  it("reads a verified email and refuses the wrong audience, issuer or an old token", () => {
    expect(
      profileFromIdToken(idToken({ email: "Zama@Gmail.com", name: "Zama K" }), CLIENT),
    ).toEqual({ email: "zama@gmail.com", name: "Zama K" });
    for (const claims of [
      { email: "a@b.co", aud: "someone-else" },
      { email: "a@b.co", iss: "https://evil.example" },
      { email: "a@b.co", exp: 1 },
      { email: "a@b.co", email_verified: false },
    ]) {
      expect(() => profileFromIdToken(idToken(claims), CLIENT)).toThrow(HttpError);
    }
    expect(() => profileFromIdToken("not-a-token", CLIENT)).toThrow(HttpError);
  });

  it("keeps the state in a signed cookie that cannot be forged or reused late", () => {
    const { state, cookieValue } = newGoogleState("secret", "invite-token");
    expect(readGoogleState(cookieValue, "secret")).toMatchObject({
      state,
      invite: "invite-token",
    });
    expect(readGoogleState(cookieValue, "other-secret")).toBeNull();
    expect(readGoogleState(`${cookieValue}x`, "secret")).toBeNull();
    expect(readGoogleState(cookieValue, "secret", Date.now() + 3_600_000)).toBeNull();
    expect(readGoogleState(null, "secret")).toBeNull();
  });

  it("signs in an existing account, needs an invite for a new one, and keeps the invited role", async () => {
    const existing = await accountForGoogle(world.ctx.db, {
      profile: { email: "operator@accounts.test", name: "O" },
      invite: null,
    });
    expect(existing.id).toBe(operator.id);

    await expect(
      accountForGoogle(world.ctx.db, {
        profile: { email: "stranger@gmail.com", name: "Stranger" },
        invite: null,
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    const { token } = await createInvite(world.ctx.db, {
      actor: operator,
      invite: { role: "independent_reviewer" },
    });
    const made = await accountForGoogle(world.ctx.db, {
      profile: { email: "reviewer@gmail.com", name: "Rethabile Reviewer" },
      invite: token,
    });
    expect(made.role).toBe("independent_reviewer");
    expect(made.operator).toBe(false);

    // A Google-only account has no password that works.
    const withPassword = await sessionRoute.POST(
      jsonRequest("POST", "/api/auth/session", {
        email: "reviewer@gmail.com",
        password: "none$google",
      }),
    );
    expect(withPassword.status).toBe(401);
  });
});
