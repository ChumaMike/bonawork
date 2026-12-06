/**
 * Emails: the person whose turn it is gets one, once, with nothing private in
 * it; a refusal is tried again; silence from the provider is not.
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

import {
  acceptInvite,
  createInvite,
  createResetLink,
  revokeInvite,
  type AccountActor,
} from "../auth/accounts";
import { sessionFor } from "../auth/session";
import { schema } from "../db";
import { assignContractor } from "../escrow/parties";
import { addSchool } from "../operator/schools";
import { createReport } from "../reports/create";
import { createTestWorld, type TestWorld } from "../test/harness";
import { errorFacts } from "../usage/log";
import { INVITE_EMAILS_PER_DAY, retryEmails } from "./email";
import {
  emailState,
  sesProvider,
  setEmailSettings,
  signAws,
  type Email,
  type SendResult,
} from "./email-provider";
import { notifyRepair } from "./index";

let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let repairId: string;
let outbox: Email[];
let answer: SendResult;

const SENT: SendResult = { status: "sent", providerId: "m-1" };
const log = () => world.ctx.db.select().from(schema.emailMessages);
const join = async (
  invite: Parameters<typeof createInvite>[1]["invite"],
  name: string,
  by: AccountActor | null = operator,
) => {
  const { token } = await createInvite(world.ctx.db, { actor: by, invite });
  const user = await acceptInvite(world.ctx.db, {
    token,
    displayName: `${name} Surname`,
    email: `${name.toLowerCase()}@email.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
};

beforeAll(async () => {
  world = await createTestWorld();
  operator = await join({ role: "district_official", operator: true }, "Olwethu", null);
  const added = await addSchool(world.ctx.db, {
    actor: operator,
    school: {
      name: "Email Primary School",
      town: "Sebokeng",
      district: "Sedibeng West",
      province: "gauteng",
      phase: "primary",
    },
  });
  school = await join({ role: "school_admin", institutionId: added.id }, "Nomsa");
  await join({ role: "supplier" }, "Themba");
  const report = await createReport(world.ctx, {
    actor: school,
    institutionIdOrSlug: added.id,
    category: "sanitation",
    title: "Blocked drain behind Grade 4",
    description: "It overflows.",
    location: "Grade 4",
    anonymous: false,
    uploads: [],
  });
  repairId = report.id;
  await assignContractor(world.ctx.db, {
    reportIdOrReference: repairId,
    email: "themba@email.test",
    actor: school,
  });
}, 120_000);

beforeEach(async () => {
  outbox = [];
  answer = SENT;
  await world.ctx.db.delete(schema.emailMessages);
  await world.ctx.db.delete(schema.notifications);
  setEmailSettings({
    siteUrl: "https://bonawork.test",
    provider: {
      name: "ses",
      send: async (email) => {
        outbox.push(email);
        return answer;
      },
    },
  });
});
afterEach(() => setEmailSettings(null));
afterAll(() => world.close());

describe("it is your turn", () => {
  it("emails the person who acts next, once, with nothing private", async () => {
    await notifyRepair(world.ctx.db, repairId, { type: "money_locked" });
    await notifyRepair(world.ctx.db, repairId, { type: "money_locked" });
    // The school is told in the app too, but nothing is needed from it.
    expect(outbox.map((e) => e.to)).toEqual(["themba@email.test"]);
    expect(outbox[0].text).toContain(`https://bonawork.test/issues/${repairId}/escrow`);
    expect(JSON.stringify(outbox[0])).not.toMatch(/drain|Grade|Primary|Surname|money/i);
    const [row] = await log();
    expect(row).toMatchObject({ status: "sent", attempts: 1, payload: null });
  });

  it("sends nothing while email is off", async () => {
    setEmailSettings(null);
    await notifyRepair(world.ctx.db, repairId, { type: "money_locked" });
    expect(await log()).toEqual([]);
  });

  it("tries a refusal again later, and gives up after five", async () => {
    answer = { status: "retry", error: "http_429" };
    await notifyRepair(world.ctx.db, repairId, { type: "money_locked" });
    expect(await log()).toMatchObject([{ status: "pending", lastError: "http_429" }]);
    // Not due yet.
    expect(await retryEmails(world.ctx.db)).toBe(0);
    let now = Date.now();
    for (let i = 0; i < 6; i += 1) {
      now += 6 * 3_600_000;
      await retryEmails(world.ctx.db, { now });
    }
    expect(outbox).toHaveLength(5);
    expect(await log()).toMatchObject([{ status: "failed", attempts: 5, payload: null }]);
  });

  it("never repeats one the provider may have taken", async () => {
    answer = { status: "uncertain", error: "no_reply" };
    await notifyRepair(world.ctx.db, repairId, { type: "money_locked" });
    await retryEmails(world.ctx.db, { now: Date.now() + 86_400_000 });
    expect(outbox).toHaveLength(1);
    expect(await log()).toMatchObject([{ status: "uncertain" }]);
  });

  it("sends a waiting message once when two servers retry together", async () => {
    answer = { status: "retry", error: "http_500" };
    await notifyRepair(world.ctx.db, repairId, { type: "money_locked" });
    answer = SENT;
    const now = Date.now() + 3_600_000;
    await Promise.all([1, 2, 3].map(() => retryEmails(world.ctx.db, { now })));
    expect(outbox).toHaveLength(2);
  });
});

describe("invite and reset links", () => {
  it("emails the link, keeps no copy of it, and drops a cancelled one", async () => {
    answer = { status: "retry", error: "http_500" };
    const { link, token } = await createInvite(world.ctx.db, {
      actor: operator,
      invite: { role: "supplier", email: "new.person@email.test" },
    });
    expect(outbox[0].text).toContain(`https://bonawork.test/invite/${token}`);
    // While it waits for another try the link is stored encrypted only.
    expect(JSON.stringify(await log())).not.toContain(token);
    await revokeInvite(world.ctx.db, { actor: operator, id: link.id });
    answer = SENT;
    await retryEmails(world.ctx.db, { now: Date.now() + 3_600_000 });
    expect(outbox).toHaveLength(1);
    expect(await log()).toMatchObject([{ status: "cancelled", payload: null }]);
  });

  it("sends nothing for an invite with no address, and a reset to its owner", async () => {
    await createInvite(world.ctx.db, { actor: operator, invite: { role: "supplier" } });
    expect(outbox).toHaveLength(0);
    await createResetLink(world.ctx.db, { actor: operator, userId: school.id });
    expect(outbox.map((e) => e.to)).toEqual(["nomsa@email.test"]);
  });

  it("limits how many invite emails a school can cause in a day", async () => {
    for (let i = 0; i < INVITE_EMAILS_PER_DAY + 2; i += 1) {
      await createInvite(world.ctx.db, {
        actor: school,
        invite: { role: "supplier", email: `plumber${i}@email.test` },
      });
    }
    expect(outbox).toHaveLength(INVITE_EMAILS_PER_DAY);
  });

  it("does not write to a suspended account", async () => {
    answer = { status: "retry", error: "http_500" };
    await createResetLink(world.ctx.db, { actor: operator, userId: school.id });
    const set = (suspendedAt: string | null) =>
      world.ctx.db
        .update(schema.users)
        .set({ suspendedAt })
        .where(eq(schema.users.id, school.id));
    await set(new Date().toISOString());
    await retryEmails(world.ctx.db, { now: Date.now() + 3_600_000 });
    await set(null);
    expect(outbox).toHaveLength(1);
  });
});

describe("Amazon SES", () => {
  it("signs a request the way AWS documents it", () => {
    // The worked example in AWS's Signature Version 4 guide.
    const signed = signAws({
      method: "GET",
      url: new URL("https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08"),
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=utf-8",
        host: "iam.amazonaws.com",
        "x-amz-date": "20150830T123600Z",
      },
      body: "",
      region: "us-east-1",
      service: "iam",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    });
    expect(signed).toContain(
      "Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
    );
  });

  it("knows a refusal from silence", async () => {
    const result = async (fetcher: () => Promise<Response>) =>
      (
        await sesProvider({
          from: "a@b.test",
          region: "af-south-1",
          accessKeyId: "id",
          secretAccessKey: "key",
          fetcher: vi.fn(fetcher) as unknown as typeof fetch,
        }).send({ to: "c@d.test", subject: "s", text: "t" })
      ).status;
    expect(await result(async () => Response.json({ MessageId: "1" }))).toBe("sent");
    expect(await result(async () => new Response("", { status: 429 }))).toBe("retry");
    expect(await result(async () => new Response("", { status: 400 }))).toBe("failed");
    const refused = new TypeError("x", { cause: { code: "ECONNREFUSED" } });
    expect(await result(() => Promise.reject(refused))).toBe("retry");
    expect(await result(() => Promise.reject(new Error("timeout")))).toBe("uncertain");
  });

  it("stays off until everything is set", () => {
    expect(emailState({})).toBe("off");
    expect(emailState({ EMAIL_PROVIDER: "ses", APP_URL: "https://x.test" })).toBe(
      "incomplete",
    );
    expect(emailState({ EMAIL_PROVIDER: "record", APP_URL: "https://x.test" })).toBe(
      "record",
    );
  });
});

describe("error logging", () => {
  it("keeps the values of a failed query out of the log", () => {
    const error = new Error("insert failed\nparams: thandi@school.test", {
      cause: new Error("Key (email)=(thandi@school.test) exists"),
    });
    const facts = errorFacts(error);
    expect(JSON.stringify(facts)).not.toContain("thandi");
    expect(facts.at.length).toBeGreaterThan(0);
    expect(facts.cause?.kind).toBe("Error");
  });
});
