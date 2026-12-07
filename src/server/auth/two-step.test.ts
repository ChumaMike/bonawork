/**
 * Two-step login: an operator's password alone opens nothing, a code works
 * once, and a lost phone is another operator's job.
 */
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import * as accountsRoute from "@/app/api/operator/accounts/route";
import * as issueFiles from "@/app/api/issues/[id]/case-evidence/route";
import * as resetRoute from "@/app/api/auth/two-step/reset/route";
import * as sessionRoute from "@/app/api/auth/session/route";
import * as twoStepRoute from "@/app/api/auth/two-step/route";

import { schema } from "../db";
import { DEMO_CASE_REFERENCE } from "../seed";
import {
  body,
  createTestWorld,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import { acceptInvite, createInvite } from "./accounts";
import { seal, unseal } from "./secret-box";
import { codeFor, stepAt, twoStepRequired } from "./two-step";

let world: TestWorld;
const PASSWORD = "a-long-enough-password";
type Headers = Record<string, string>;

const cookieOf = (response: Response): Headers => ({
  cookie: response.headers.get("set-cookie")!.split(";")[0],
});
const signIn = (email: string) =>
  sessionRoute.POST(
    jsonRequest("POST", "/api/auth/session", { email, password: PASSWORD }),
  );
const twoStep = (who: Headers, json: object) =>
  twoStepRoute.POST(jsonRequest("POST", "/api/auth/two-step", json, who));
const accounts = async (who: Headers) =>
  (await accountsRoute.GET(jsonRequest("GET", "/api/operator/accounts", undefined, who)))
    .status;
const userOf = async (email: string) =>
  (
    await world.ctx.db.select().from(schema.users).where(eq(schema.users.email, email))
  )[0];
const stored = async (email: string) => {
  const user = await userOf(email);
  const [row] = await world.ctx.db
    .select()
    .from(schema.twoStepLogins)
    .where(eq(schema.twoStepLogins.userId, user.id));
  return row;
};
/** The code the app shows now, or `offset` steps from now. */
const appCode = async (email: string, offset = 0) =>
  codeFor(unseal("two-step", (await stored(email)).secret)!, stepAt(Date.now()) + offset);

async function setUp(email: string) {
  const half = cookieOf(await signIn(email));
  await twoStep(half, { action: "start" });
  // The step before now, so the code for now is still unused.
  const done = await twoStep(half, { action: "check", code: await appCode(email, -1) });
  expect(done.status).toBe(200);
  const { recoveryCodes } = await body<{ recoveryCodes: string[] }>(done.clone());
  return { half, full: cookieOf(done), recoveryCodes };
}

beforeAll(async () => {
  world = await createTestWorld();
  for (const [name, operator] of [
    ["olwethu", true],
    ["second", true],
    ["funder", false],
  ] as const) {
    const { token } = await createInvite(world.ctx.db, {
      actor: null,
      invite: { role: operator ? "district_official" : "buyer", operator },
    });
    await acceptInvite(world.ctx.db, {
      token,
      displayName: name,
      email: `${name}@twostep.test`,
      password: PASSWORD,
    });
  }
}, 120_000);
beforeEach(async () => {
  await world.ctx.db.delete(schema.twoStepLogins);
  vi.stubEnv("VERCEL", "1");
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => world.close());

const ME = "olwethu@twostep.test";

describe("two-step login", () => {
  it("is required in production, and always on Vercel", () => {
    expect(twoStepRequired({ NODE_ENV: "test" })).toBe(false);
    expect(twoStepRequired({ NODE_ENV: "production" })).toBe(true);
    const off = { NODE_ENV: "production", OPERATOR_TWO_STEP: "off" };
    expect(twoStepRequired(off)).toBe(false);
    expect(twoStepRequired({ ...off, VERCEL: "1" })).toBe(true);
  });

  it("computes the codes in the published standard", () => {
    // RFC 6238, appendix B, cut to six digits.
    const secret = Buffer.from("12345678901234567890").toString("hex");
    expect(codeFor(secret, stepAt(59_000))).toBe("287082");
    expect(codeFor(secret, stepAt(1_111_111_109_000))).toBe("081804");
  });

  it("opens nothing for an operator with only a password", async () => {
    const response = await signIn(ME);
    expect((await body<{ twoStep: string }>(response.clone())).twoStep).toBe("setup");
    const half = cookieOf(response);
    expect(await accounts(half)).toBe(401);
    // The operator's other role reads every private file, so that is shut too.
    const files = await issueFiles.GET(
      jsonRequest("GET", "/api/x", undefined, half),
      params({ id: DEMO_CASE_REFERENCE }),
    );
    expect(files.status).toBe(401);
    const session = await sessionRoute.GET(
      jsonRequest("GET", "/api/auth/session", undefined, half),
    );
    expect(await body(session)).toBeNull();
  });

  it("signs in with a code, and each code works once", async () => {
    const { half, full } = await setUp(ME);
    expect(await accounts(full)).toBe(200);
    expect(await accounts(half)).toBe(401);
    const code = await appCode(ME);
    expect((await twoStep(half, { action: "check", code })).status).toBe(200);
    expect((await twoStep(half, { action: "check", code })).status).toBe(403);
    // A password alone cannot replace the app that is in use.
    expect((await twoStep(half, { action: "start" })).status).toBe(409);
  });

  it("takes a recovery code once, and stores neither it nor the secret in the clear", async () => {
    const { half, recoveryCodes } = await setUp(ME);
    expect(recoveryCodes).toHaveLength(10);
    expect(JSON.stringify(await stored(ME))).not.toContain(recoveryCodes[0]);
    const code = recoveryCodes[0].toLowerCase();
    expect((await twoStep(half, { action: "check", code })).status).toBe(200);
    expect((await twoStep(half, { action: "check", code })).status).toBe(403);
    expect((await stored(ME)).recoveryHashes).toHaveLength(9);
  });

  it("locks after five wrong codes, even for the right one", async () => {
    const { half } = await setUp(ME);
    for (let i = 0; i < 5; i += 1) {
      expect((await twoStep(half, { action: "check", code: "AAAAAA" })).status).toBe(403);
    }
    const right = { action: "check", code: await appCode(ME) };
    expect((await twoStep(half, right)).status).toBe(403);
  });

  it("is reset by another operator or the server, never by yourself", async () => {
    const mine = await setUp(ME);
    const other = await setUp("second@twostep.test");
    const reset = async (who: Headers) =>
      (
        await resetRoute.POST(
          jsonRequest("POST", "/api/auth/two-step/reset", { email: ME }, who),
        )
      ).status;
    expect(await reset({})).toBe(401);
    expect(await reset(cookieOf(await signIn("funder@twostep.test")))).toBe(403);
    expect(await reset(mine.half)).toBe(401);
    expect(await reset(mine.full)).toBe(403);
    expect(await reset(other.full)).toBe(200);
    // Every old session of that operator is gone.
    expect(await accounts(mine.full)).toBe(401);
    expect(await reset({ "x-cron-secret": "test-cron-secret" })).toBe(200);
  });

  it("is not for anyone else", async () => {
    const response = await signIn("funder@twostep.test");
    expect(await body(response.clone())).not.toHaveProperty("twoStep");
    const start = await twoStep(cookieOf(response), { action: "start" });
    expect(start.status).toBe(403);
  });
});

describe("stored secrets", () => {
  it("open only with the same key and purpose", () => {
    const key = { DATA_ENCRYPTION_KEY: "one" };
    const sealed = seal("a", "hello", key);
    expect(unseal("a", sealed, key)).toBe("hello");
    expect(unseal("b", sealed, key)).toBeNull();
    expect(unseal("a", sealed, { DATA_ENCRYPTION_KEY: "two" })).toBeNull();
  });
});
