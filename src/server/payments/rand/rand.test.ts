/** Test money through a pretend partner: when it fails, waits, repeats or is wrong. */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as reconcileRoute from "@/app/api/cron/reconcile/route";

import { createSessionToken } from "../../auth/session";
import { schema } from "../../db";
import { createTestWorld, jsonRequest, params, type TestWorld } from "../../test/harness";
import {
  BadWebhookError,
  balances,
  createSandboxProvider,
  receiveWebhook,
  reconcile,
  recordChainLeg,
  recordedVault,
  runLeg,
  type Behaviour,
  type ProviderKind,
} from ".";

const SECRET = "sandbox-test-secret";
const HOUR = 3_600_000;
let world: TestWorld;
let reportIds: string[];
let clock = Date.now();

beforeAll(async () => {
  world = await createTestWorld();
  reportIds = (await world.ctx.db.select().from(schema.reports)).map((r) => r.id);
}, 120_000);
afterAll(() => world.close());

/** A partner, and a repair no other test uses. */
function setup(how: Partial<Record<ProviderKind, Behaviour>> = {}, feeCents = 0) {
  const provider = createSandboxProvider(world.ctx.db, {
    secret: SECRET,
    now: () => clock,
    feeCents,
    delayMs: HOUR,
    behave: (kind) => how[kind] ?? "ok",
  });
  const input = { reportId: reportIds.pop()!, trip: "in", amountCents: 300_000 };
  return { provider, input, db: world.ctx.db };
}
const differencesFor = async (
  provider: ReturnType<typeof setup>["provider"],
  reportId: string,
  now = clock,
) => {
  const [report] = await world.ctx.db
    .select()
    .from(schema.reports)
    .where(eq(schema.reports.id, reportId));
  const all = (await reconcile(world.ctx.db, provider, null, now)).differences;
  return all.filter((d) => d.repair === report.reference).map((d) => d.what);
};

describe("the whole route", () => {
  it("ends in the contractor's bank, with fees on top and every entry balanced", async () => {
    const { provider, input, db } = setup({}, 250);
    await runLeg(db, provider, "deposit", input);
    await runLeg(db, provider, "to_token", input);
    await recordChainLeg(db, "lock", { ...input, signature: randomUUID() });
    const out = { ...input, trip: "out:0" };
    await recordChainLeg(db, "release", { ...out, signature: randomUUID() });
    await runLeg(db, provider, "to_rand", out);
    await runLeg(db, provider, "payout", { ...out, payee: "checked-person" });
    const held = await balances(db, input.reportId);
    expect(held.get("contractor_bank")).toBe(300_000);
    expect(held.get("escrow")).toBe(0);
    expect(held.get("partner_fees")).toBe(1_000);
    expect([...held.values()].reduce((a, b) => a + b, 0)).toBe(0);
    expect(await differencesFor(provider, input.reportId)).toEqual([]);
  });

  it("moves money once, however often a step is asked for", async () => {
    const { provider, input, db } = setup();
    await Promise.all([1, 2, 3].map(() => runLeg(db, provider, "deposit", input)));
    expect((await balances(db, input.reportId)).get("funder_rand")).toBe(300_000);
    await expect(
      runLeg(db, provider, "deposit", { ...input, amountCents: 1 }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("refuses part cents, zero and a payout to nobody", async () => {
    const { provider, input, db } = setup();
    for (const amountCents of [0, -5, 10.5]) {
      await expect(
        runLeg(db, provider, "deposit", { ...input, amountCents }),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }
    await expect(runLeg(db, provider, "payout", input)).rejects.toThrow(/payee/);
  });
});

describe("a partner that misbehaves", () => {
  it("failing or sending the wrong amount stops the route and is shown", async () => {
    for (const [how, said] of [
      ["fail", /failed/],
      ["wrong_amount", /moved R2999\.00 instead of R3000\.00/],
    ] as const) {
      const { provider, input, db } = setup({ deposit: how });
      await runLeg(db, provider, "deposit", input);
      await expect(runLeg(db, provider, "to_token", input)).rejects.toThrow(
        /not finished/,
      );
      expect((await differencesFor(provider, input.reportId)).join()).toMatch(said);
    }
  });

  it("a delay waits, and the signed webhook finishes it once", async () => {
    const { provider, input, db } = setup({ deposit: "delay" });
    const leg = await runLeg(db, provider, "deposit", input);
    expect(leg.state).toBe("pending");
    const hook = () => provider.webhooksFor({ key: leg.id, kind: "deposit" })[0];
    // Sent too early, it changes nothing and does not block the real one.
    expect(await receiveWebhook(db, provider, hook(), clock)).toBe("handled");
    expect((await balances(db, input.reportId)).size).toBe(0);
    clock += 2 * HOUR;
    expect((await differencesFor(provider, input.reportId)).join()).toMatch(
      /done at the partner and pending in our record/,
    );
    expect(await receiveWebhook(db, provider, hook(), clock)).toBe("handled");
    expect(await receiveWebhook(db, provider, hook(), clock)).toBe("repeat");
    expect((await balances(db, input.reportId)).get("funder_rand")).toBe(300_000);
    expect(await differencesFor(provider, input.reportId)).toEqual([]);
  });

  it("repeated webhooks count once", async () => {
    const { provider, input, db } = setup({ deposit: "repeat" });
    const leg = await runLeg(db, provider, "deposit", input);
    const hooks = provider.webhooksFor({ key: leg.id, kind: "deposit" });
    expect(hooks).toHaveLength(2);
    expect(await receiveWebhook(db, provider, hooks[0], clock)).toBe("handled");
    expect(await receiveWebhook(db, provider, hooks[1], clock)).toBe("repeat");
    expect((await balances(db, input.reportId)).get("funder_rand")).toBe(300_000);
  });

  it("a webhook that is unsigned, changed, forged or old is refused", async () => {
    const { provider, db } = setup();
    const [hook] = provider.webhooksFor({ key: randomUUID(), kind: "deposit" });
    const forged = createSandboxProvider(db, { secret: "other", now: () => clock });
    const [theirs] = forged.webhooksFor({ key: randomUUID(), kind: "deposit" });
    for (const [bad, at] of [
      [{ ...hook, signature: "" }, clock],
      [{ ...hook, body: `${hook.body} ` }, clock],
      [theirs, clock],
      [hook, clock + HOUR],
    ] as const) {
      await expect(receiveWebhook(db, provider, bad, at)).rejects.toBeInstanceOf(
        BadWebhookError,
      );
    }
  });
});

describe("reconciliation", () => {
  it("shows money the partner moved that we never asked for, and tampered entries", async () => {
    const { provider, input, db } = setup();
    const key = randomUUID();
    await provider.payout({ key, amountCents: 5_000, payee: "who" });
    const unknown = (await reconcile(db, provider, null)).differences;
    expect(unknown.map((d) => d.what).join()).toMatch(/R50\.00 that we did not ask for/);
    const leg = await runLeg(db, provider, "deposit", input);
    await db
      .update(schema.randEntries)
      .set({ amountCents: 1 })
      .where(eq(schema.randEntries.legId, leg.id));
    expect((await differencesFor(provider, input.reportId)).join()).toMatch(
      /do not balance/,
    );
  });

  it("works out what the vault should hold from our own transactions", () => {
    const tx = (step: "fund" | "release" | "resolve_refund", index?: 0 | 1) => ({
      step,
      index,
      signature: "s",
      at: "t",
    });
    const amounts = ["300", "200"] as [string, string];
    expect(recordedVault(amounts, [])).toBe(BigInt(0));
    expect(recordedVault(amounts, [tx("fund")])).toBe(BigInt(500));
    expect(recordedVault(amounts, [tx("fund"), tx("release", 0)])).toBe(BigInt(200));
    expect(
      recordedVault(amounts, [tx("fund"), tx("release", 0), tx("resolve_refund", 1)]),
    ).toBe(BigInt(0));
  });

  it("finds a release that reached Solana but not our record", async () => {
    const { db, input } = setup();
    const at = new Date(clock - HOUR).toISOString();
    const key = "11111111111111111111111111111112";
    await db.insert(schema.escrowCases).values({
      id: randomUUID(),
      reportId: input.reportId,
      escrowAddress: key,
      vaultAddress: key,
      caseHash: "c",
      termsHash: "t",
      funderAddress: key,
      funderKind: "demo",
      contractorAddress: key,
      schoolAddress: key,
      reviewerAddress: key,
      layout: 2,
      trancheAmounts: ["300000", "200000"],
      challengeSeconds: 60,
      transactions: [{ step: "fund", signature: "s", at }],
      createdAt: at,
      updatedAt: at,
    });
    const chain = (amount: number) => ({
      getCaseOnChain: async () => ({ vault: { amount: BigInt(amount) } }) as never,
    });
    const said = async (amount: number) =>
      (await reconcile(db, null, chain(amount), clock)).differences
        .filter((d) => d.where === "chain")
        .map((d) => d.what);
    expect(await said(500_000)).toEqual([]);
    expect(await said(200_000)).toEqual([
      "The escrow holds R2000.00 on Solana. Our record says R5000.00.",
    ]);
  });

  it("is for operators and jobs only", async () => {
    const call = (headers: Record<string, string> = {}) =>
      reconcileRoute.GET(
        jsonRequest("GET", "/api/cron/reconcile", undefined, headers),
        params({}),
      );
    expect((await call()).status).toBe(401);
    const [user] = (await world.ctx.db.select().from(schema.users)).filter(
      (u) => u.role === "buyer",
    );
    const cookie = `bona_session=${createSessionToken(user.id, world.ctx.secret)}`;
    expect((await call({ cookie })).status).toBe(403);
  });
});
