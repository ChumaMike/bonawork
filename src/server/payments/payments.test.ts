/**
 * Bank payments on a real repair: the whole road, every refusal, and what
 * happens when the money is late, short, doubled or missing.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import * as paymentsRoute from "@/app/api/issues/[id]/payments/route";
import * as cronRoute from "@/app/api/cron/payments/route";
import type { ReviewRecord } from "@/features/agent/contracts";

import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { confirmRepairBudget } from "../escrow/budget";
import { createCaseEscrow, type EscrowDeps } from "../escrow/cases";
import { assignContractor, assignReviewer, findCaseParty } from "../escrow/parties";
import { addCaseEvidence } from "../evidence/case-evidence";
import { checkUploads } from "../evidence/validate";
import { listNotifications } from "../notifications";
import { addSchool } from "../operator/schools";
import { startAssessment, submitRepairClaim } from "../reports/admin";
import { loadBundle, requireReport } from "../reports/common";
import { createReport } from "../reports/create";
import {
  body as readBody,
  createTestWorld,
  jsonRequest,
  params,
  png,
  type TestWorld,
} from "../test/harness";
import { toSummary } from "../view";
import {
  ask,
  cannotPay,
  commit,
  decide,
  end,
  feeBps,
  feeCents,
  loadPayments,
  notReceived,
  object,
  paymentMode,
  paymentsFor,
  realSchoolMode,
  received,
  reject,
  requireNotCommitted,
  sent,
  settleAll,
  sign,
  start,
  verifyHistory,
  type PaymentDeps,
} from ".";

const DAY = 86_400_000;
const T0 = Date.now() + 1000;
const NOTE = "All of it is on site and ready.";

let world: TestWorld;
let deps: PaymentDeps;
let operator: AccountActor;
let school: AccountActor;
let otherSchool: AccountActor;
let funder: AccountActor;
let otherFunder: AccountActor;
let contractor: AccountActor;
let otherContractor: AccountActor;
let reviewer: AccountActor;
let otherReviewer: AccountActor;
let schoolId: string;
let files = 0;

async function account(
  role: Parameters<typeof createInvite>[1]["invite"]["role"],
  label: string,
  institutionId: string | null = null,
): Promise<AccountActor> {
  const { token } = await createInvite(world.ctx.db, {
    actor: operator,
    invite: { role, institutionId },
  });
  const user = await acceptInvite(world.ctx.db, {
    token,
    displayName: label,
    email: `${label}@payments.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}

beforeAll(async () => {
  world = await createTestWorld();
  deps = { db: world.ctx.db, ledger: world.ctx.ledger, store: world.ctx.store };
  const { token } = await createInvite(world.ctx.db, {
    actor: null,
    invite: { role: "district_official", operator: true },
  });
  operator = sessionFor(
    await acceptInvite(world.ctx.db, {
      token,
      displayName: "Operator",
      email: "operator@payments.test",
      password: "a-long-enough-password",
    }),
  ).actor;
  const place = {
    town: "Sebokeng",
    district: "Sedibeng West",
    province: "gauteng" as const,
    phase: "primary" as const,
  };
  const one = await addSchool(world.ctx.db, {
    actor: operator,
    school: { ...place, name: "Payments Primary" },
  });
  const two = await addSchool(world.ctx.db, {
    actor: operator,
    school: { ...place, name: "Elsewhere High" },
  });
  schoolId = one.id;
  school = await account("school_admin", "school", one.id);
  otherSchool = await account("school_admin", "other-school", two.id);
  funder = await account("buyer", "funder");
  otherFunder = await account("buyer", "other-funder");
  contractor = await account("supplier", "contractor");
  otherContractor = await account("supplier", "other-contractor");
  reviewer = await account("independent_reviewer", "reviewer");
  otherReviewer = await account("independent_reviewer", "other-reviewer");
}, 120_000);

afterAll(() => world.close());
afterEach(() => {
  delete process.env.BONAWORK_REAL_SCHOOL_MODE;
});

/** R3 000 for materials and R4 500 for the work, with everyone named. */
async function ready(): Promise<string> {
  const report = await createReport(deps, {
    actor: school,
    institutionIdOrSlug: schoolId,
    category: "sanitation",
    title: `Blocked drain ${randomUUID().slice(0, 6)}`,
    description: "The drain overflows when it rains.",
    location: "Behind Grade 4",
    anonymous: false,
    uploads: [],
  });
  await startAssessment(deps, {
    reportIdOrReference: report.id,
    actor: school,
    note: "We are looking into it.",
  });
  await assignContractor(world.ctx.db, {
    reportIdOrReference: report.id,
    email: "contractor@payments.test",
    actor: school,
  });
  await confirmRepairBudget(world.ctx.db, {
    reportIdOrReference: report.id,
    actor: school,
    lines: [
      { description: "Pipe", quantity: 1, kind: "material", unitPriceCents: 300_000 },
      { description: "Labour", quantity: 1, kind: "service", unitPriceCents: 450_000 },
    ],
  });
  await assignReviewer(world.ctx.db, {
    reportIdOrReference: report.id,
    reviewerId: reviewer.id,
    actor: operator,
  });
  return report.id;
}

const on = (id: string, actor: AccountActor, now = T0) => ({
  reportIdOrReference: id,
  actor,
  requestId: randomUUID(),
  now,
});

async function commitOn(id: string, actor = funder, now = T0) {
  const { offer } = await loadPayments(world.ctx.db, { reportIdOrReference: id, actor });
  await commit(deps, {
    ...on(id, actor, now),
    offerHash: offer!.offerHash,
    understood: true,
  });
}

async function upload(
  id: string,
  actor: AccountActor,
  document: "delivery" | "completion" | "payment_document",
  milestone: 0 | 1,
  file = png(`file-${(files += 1)}`),
): Promise<string> {
  const [row] = await addCaseEvidence(deps, {
    reportIdOrReference: id,
    actor,
    document,
    milestone,
    uploads: await checkUploads([file]),
  });
  return row.id;
}

async function started(now = T0): Promise<string> {
  const id = await ready();
  await commitOn(id, funder, now);
  await start(deps, { ...on(id, contractor, now), understood: true });
  return id;
}

async function asked(id: string, index: 0 | 1, now = T0) {
  await upload(id, contractor, index === 0 ? "delivery" : "completion", index);
  await ask(deps, { ...on(id, contractor, now), index, note: NOTE });
}

async function reviewOf(id: string, index: 0 | 1): Promise<ReviewRecord> {
  const report = await requireReport(world.ctx.db, id);
  return {
    version: 1,
    caseRef: report.reference,
    stage: index === 0 ? "materials" : "completion",
    milestone: "The check",
    items: [
      {
        id: "check-1",
        text: "It is there",
        lineId: null,
        origin: "template",
        result: "pass",
        note: "",
      },
    ],
    photoWarnings: [],
    reviewedAt: new Date(T0).toISOString(),
  };
}

async function signed(id: string, index: 0 | 1, now = T0) {
  const view = await see(id, reviewer, now);
  await sign(deps, {
    ...on(id, reviewer, now),
    index,
    review: await reviewOf(id, index),
    evidence: view.commitment!.evidence[index],
  });
}

const see = (id: string, actor: AccountActor | null, now = T0) =>
  loadPayments(world.ctx.db, { reportIdOrReference: id, actor, now });
const check = async (id: string, index: 0 | 1, now = T0) =>
  (await paymentsFor(world.ctx.db, [id], now)).get(id)!.checks[index];

/** Check 1 signed at T0; due two days later. */
const DUE = T0 + 2 * DAY + 1000;
async function due(): Promise<string> {
  const id = await started();
  await asked(id, 0);
  await signed(id, 0);
  return id;
}

async function pay(
  id: string,
  index: 0 | 1,
  amountCents: number,
  now: number,
  more: Partial<Parameters<typeof sent>[1]> = {},
) {
  await sent(deps, {
    ...on(id, funder, now),
    index,
    evidenceId: await upload(id, funder, "payment_document", index),
    amountCents,
    reference: "BB-2026-000123 C1",
    sentOn: new Date(now).toISOString().slice(0, 10),
    accountConfirmed: true,
    ...more,
  });
}
const lastTransfer = async (id: string, now = DUE) =>
  (await see(id, contractor, now)).commitment!.transfers!.at(-1)!.id;

describe("how a repair is paid", () => {
  it("uses bank mode at a real school and never an escrow", async () => {
    const id = await ready();
    const report = await requireReport(world.ctx.db, id);
    expect(await paymentMode(world.ctx.db, report)).toBe("bank");
    await expect(
      createCaseEscrow({ db: world.ctx.db } as unknown as EscrowDeps, {
        reportIdOrReference: id,
        funder: "x" as never,
        funderKind: "demo",
        terms: { amounts: [BigInt(1), BigInt(1)], challengeSeconds: 60 },
        actorId: funder.id,
      }),
    ).rejects.toThrow(/straight from their bank/);
  });

  it("lets devnet tests switch, but not production", () => {
    const test = { BONAWORK_REAL_SCHOOL_MODE: "escrow_sandbox" };
    expect(realSchoolMode({})).toBe("bank");
    expect(realSchoolMode(test)).toBe("escrow_sandbox");
    expect(realSchoolMode({ ...test, VERCEL_ENV: "production" })).toBe("bank");
  });

  it("keeps the mode once a funder has committed, whatever the setting says", async () => {
    const id = await ready();
    await commitOn(id);
    process.env.BONAWORK_REAL_SCHOOL_MODE = "escrow_sandbox";
    const report = await requireReport(world.ctx.db, id);
    expect(await paymentMode(world.ctx.db, report)).toBe("bank");
  });

  it("keeps the fee off unless both settings are given", () => {
    expect(feeBps({})).toBe(0);
    expect(feeBps({ BONAWORK_FEE_BPS: "200" })).toBe(0);
    expect(feeBps({ BONAWORK_FEE_ENABLED: "true", BONAWORK_FEE_BPS: "200" })).toBe(200);
    expect(feeBps({ BONAWORK_FEE_ENABLED: "true", BONAWORK_FEE_BPS: "5000" })).toBe(0);
    expect(feeCents(750_001, 200)).toBe(15_000);
  });
});

describe("the whole road", () => {
  it("goes from committed to confirmed twice, then verified", async () => {
    const id = await due();
    expect(await check(id, 0)).toMatchObject({ state: "committed", work: "signed" });
    // The clock alone makes it due, before anything is written down.
    expect(await check(id, 0, DUE)).toMatchObject({
      state: "payment_due",
      next: "funder",
    });
    const total = (await see(id, funder)).commitment!.totalCents;
    expect(total).toBe(750_000);
    const first = (await check(id, 0)).amountCents;
    await pay(id, 0, first, DUE);
    expect(await check(id, 0, DUE)).toMatchObject({
      state: "funder_says_sent",
      next: "contractor",
      receivedCents: 0,
    });
    await received(deps, {
      ...on(id, contractor, DUE),
      index: 0,
      transferId: await lastTransfer(id),
      receivedCents: first,
    });
    expect(await check(id, 0, DUE)).toMatchObject({ state: "contractor_confirmed" });

    await asked(id, 1, DUE);
    expect((await check(id, 1, DUE)).next).toBe("school");
    await expect(signed(id, 1, DUE)).rejects.toThrow(/not yet confirmed/);
    await submitRepairClaim(deps, {
      reportIdOrReference: id,
      actor: school,
      note: "The drain runs clear.",
      uploads: [],
    });
    await signed(id, 1, DUE);
    // Signed is not verified while the school can still object.
    expect((await requireReport(world.ctx.db, id)).status).toBe("repair_claimed");
    const later = DUE + 2 * DAY + 1000;
    await settleAll(deps, later);
    expect((await requireReport(world.ctx.db, id)).status).toBe("verified");
    await pay(id, 1, total - first, later);
    await received(deps, {
      ...on(id, contractor, later),
      index: 1,
      transferId: await lastTransfer(id, later),
      receivedCents: total - first,
    });
    expect(await check(id, 1, later)).toMatchObject({
      state: "contractor_confirmed",
      next: null,
    });
    const view = await see(id, funder, later);
    expect(view.history).toMatchObject({ intact: true });
    // The public history never says "paid" or "escrow", and holds no note.
    const lines = (await loadBundle(world.ctx.db, id)).events
      .map((e) => e.note)
      .join(" ");
    expect(lines).not.toMatch(/\bpaid\b|escrow|locked|All of it is on site/i);
  });

  it("tells the next person, and never names an amount", async () => {
    const id = await due();
    await settleAll(deps, DUE);
    await settleAll(deps, DUE);
    const notes = (await listNotifications(world.ctx.db, funder.id, 500)).items.filter(
      (n) => n.repair?.id === id,
    );
    expect(notes.filter((n) => n.kind === "bank_due")).toHaveLength(1);
    expect(notes.map((n) => n.body).join(" ")).not.toMatch(/R\d/);
  });
});

describe("the wrong person is refused", () => {
  it("at the commitment", async () => {
    const id = await ready();
    const { offer } = await see(id, funder);
    const go = (actor: AccountActor) =>
      commit(deps, { ...on(id, actor), offerHash: offer!.offerHash, understood: true });
    for (const actor of [school, contractor, reviewer, operator]) {
      await expect(go(actor)).rejects.toMatchObject({ code: "forbidden" });
    }
    await go(funder);
    await expect(go(otherFunder)).rejects.toMatchObject({ code: "forbidden" });
    await expect(go(funder)).rejects.toMatchObject({ code: "conflict" });
  });

  it("at every later step", async () => {
    const id = await ready();
    await commitOn(id);
    for (const actor of [funder, otherContractor, school, reviewer, operator]) {
      await expect(
        start(deps, { ...on(id, actor), understood: true }),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
    await start(deps, { ...on(id, contractor), understood: true });
    await upload(id, contractor, "delivery", 0);
    const step = (actor: AccountActor, now = T0) => ({
      ...on(id, actor, now),
      index: 0 as const,
      note: NOTE,
    });
    await expect(ask(deps, step(otherContractor))).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(ask(deps, step(funder))).rejects.toMatchObject({ code: "forbidden" });
    await ask(deps, step(contractor));
    const review = await reviewOf(id, 0);
    for (const actor of [otherReviewer, contractor, funder, school, operator]) {
      await expect(reject(deps, step(actor))).rejects.toMatchObject({
        code: "forbidden",
      });
      await expect(
        sign(deps, { ...on(id, actor), index: 0, review, evidence: [] }),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
    for (const actor of [otherSchool, funder, contractor, reviewer, operator]) {
      await expect(object(deps, step(actor))).rejects.toMatchObject({
        code: "forbidden",
      });
    }
    await object(deps, step(school));
    for (const actor of [school, funder, contractor, reviewer]) {
      await expect(
        decide(deps, { ...step(actor), outcome: "recheck" }),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
    await decide(deps, { ...step(operator), outcome: "recheck" });
    await signed(id, 0);
    for (const actor of [otherFunder, contractor, school, reviewer, operator]) {
      await expect(cannotPay(deps, step(actor, DUE))).rejects.toMatchObject({
        code: "forbidden",
      });
    }
    await pay(id, 0, (await check(id, 0)).amountCents, DUE);
    const transferId = await lastTransfer(id);
    for (const actor of [funder, otherContractor, school, reviewer, operator]) {
      await expect(
        received(deps, { ...step(actor, DUE), transferId, receivedCents: 1 }),
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(
        notReceived(deps, { ...step(actor, DUE), transferId }),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
    for (const actor of [otherFunder, otherContractor, school, reviewer]) {
      await expect(end(deps, step(actor, DUE))).rejects.toMatchObject({
        code: "forbidden",
      });
    }
  });

  it("when reading: outsiders get the mode and that someone committed, the reviewer no bank records", async () => {
    const id = await due();
    await pay(id, 0, (await check(id, 0)).amountCents, DUE);
    for (const actor of [
      null,
      otherFunder,
      otherContractor,
      otherReviewer,
      otherSchool,
    ]) {
      expect(await see(id, actor, DUE)).toEqual({
        mode: "bank",
        committed: true,
        offer: null,
        commitment: null,
        history: null,
      });
    }
    const theirs = await see(id, reviewer, DUE);
    expect(theirs.commitment!.transfers).toBeNull();
    expect(theirs.history!.entries.map((e) => e.kind)).not.toContain("sent");
    expect((await see(id, school, DUE)).commitment!.transfers).toHaveLength(1);
  });

  it("through the route: signed out, test accounts and a missing tick", async () => {
    const id = await ready();
    const { offer } = await see(id, funder);
    const request = {
      requestId: randomUUID(),
      action: "commit",
      offerHash: offer!.offerHash,
    };
    const cookie = (userId: string) => ({
      cookie: `bona_session=${createSessionToken(userId, world.ctx.secret)}`,
    });
    const post = (json: unknown, headers: Record<string, string> = {}) =>
      paymentsRoute.POST(
        jsonRequest("POST", `/api/issues/${id}/payments`, json, headers),
        params({ id }),
      );
    expect((await post({ ...request, understood: true })).status).toBe(401);
    const demo = (await world.ctx.db.select().from(schema.users)).find(
      (u) => u.email.endsWith(".demo") && u.role === "buyer",
    )!;
    expect((await post({ ...request, understood: true }, cookie(demo.id))).status).toBe(
      403,
    );
    expect((await post(request, cookie(funder.id))).status).toBe(422);
    const made = await post({ ...request, understood: true }, cookie(funder.id));
    expect(made.status).toBe(201);
    expect(await readBody(made)).toMatchObject({ commitment: { totalCents: 750_000 } });
    const cron = (headers = {}) =>
      cronRoute.GET(jsonRequest("GET", "/api/cron/payments", undefined, headers));
    expect((await cron()).status).toBe(403);
    expect((await cron({ "x-cron-secret": "test-cron-secret" })).status).toBe(200);
  });
});

describe("what was agreed cannot change", () => {
  it("refuses an offer that changed while it was being read", async () => {
    const id = await ready();
    const { offer } = await see(id, funder);
    await confirmRepairBudget(world.ctx.db, {
      reportIdOrReference: id,
      actor: school,
      lines: [
        { description: "Pipe", quantity: 3, kind: "material", unitPriceCents: 300_000 },
      ],
    });
    await expect(
      commit(deps, { ...on(id, funder), offerHash: offer!.offerHash, understood: true }),
    ).rejects.toThrow(/changed while you were reading/);
    expect(await findCaseParty(world.ctx.db, id, "funder")).toBeNull();
  });

  it("guards the prices and the contractor", async () => {
    const id = await ready();
    await requireNotCommitted(world.ctx.db, id);
    await commitOn(id);
    await expect(requireNotCommitted(world.ctx.db, id)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("refuses a signature when the files changed after the reviewer looked", async () => {
    const id = await started();
    await asked(id, 0);
    const before = (await see(id, reviewer)).commitment!.evidence[0];
    await upload(id, contractor, "delivery", 0);
    await expect(
      sign(deps, {
        ...on(id, reviewer),
        index: 0,
        review: await reviewOf(id, 0),
        evidence: before,
      }),
    ).rejects.toThrow(/changed while you were checking/);
  });
});

describe("stopping", () => {
  it("before work starts, opens the repair for another funder", async () => {
    const id = await ready();
    await commitOn(id);
    await end(deps, { ...on(id, funder), note: "Our budget was cut this month." });
    expect(await findCaseParty(world.ctx.db, id, "funder")).toBeNull();
    await commitOn(id, otherFunder);
    expect((await see(id, otherFunder)).history).toMatchObject({ intact: true });
    expect((await see(id, funder)).commitment).toBeNull();
  });

  it("after work starts, only past a deadline the contractor missed", async () => {
    const id = await started();
    const stop = (actor: AccountActor, now: number) =>
      end(deps, { ...on(id, actor, now), note: "The contractor has not come back." });
    await expect(stop(funder, T0)).rejects.toThrow(/Work has started/);
    await expect(stop(contractor, T0 + 15 * DAY)).rejects.toThrow(/Work has started/);
    await stop(funder, T0 + 15 * DAY);
    expect((await check(id, 0)).work).toBe("ended");
    expect((await check(id, 1)).work).toBe("ended");
  });

  it("does not let a slow reviewer or a late funder cost the contractor the job", async () => {
    const waiting = await started();
    await asked(waiting, 0);
    await expect(
      end(deps, {
        ...on(waiting, funder, T0 + 60 * DAY),
        note: "It is past the deadline.",
      }),
    ).rejects.toThrow(/Work has started/);

    const id = await due();
    const late = T0 + 40 * DAY;
    await expect(
      end(deps, { ...on(id, funder, late), note: "It is past the deadline." }),
    ).rejects.toThrow(/Work has started/);
    const amount = (await check(id, 0)).amountCents;
    await received(deps, {
      ...on(id, contractor, late),
      index: 0,
      transferId: null,
      receivedCents: amount,
    });
    expect(Date.parse((await check(id, 1, late)).deadline!)).toBeGreaterThan(
      late + 6 * DAY,
    );
  });

  it("by an operator, leaves a payment that is already due", async () => {
    const id = await due();
    await end(deps, {
      ...on(id, operator, DUE),
      note: "The school is closing this block.",
    });
    expect(await check(id, 0, DUE)).toMatchObject({
      state: "payment_due",
      next: "funder",
    });
    expect((await check(id, 1, DUE)).work).toBe("ended");
    await pay(id, 0, (await check(id, 0, DUE)).amountCents, DUE);
  });
});

describe("objections", () => {
  const say = (id: string, actor: AccountActor, now = T0) => ({
    ...on(id, actor, now),
    index: 0 as const,
    note: "These are not the pipes we agreed on.",
  });

  it("are refused before there is something to check, and after the waiting time", async () => {
    const early = await started();
    await expect(object(deps, say(early, school))).rejects.toThrow(
      /nothing to object to/,
    );
    const id = await due();
    await expect(object(deps, say(id, school, DUE))).rejects.toThrow(/has ended/);
  });

  it("freeze a check that was asked for or signed, however long it takes", async () => {
    for (const alreadySigned of [false, true]) {
      const id = await started();
      await asked(id, 0);
      if (alreadySigned) await signed(id, 0);
      await object(deps, say(id, school));
      expect((await check(id, 0, T0 + 90 * DAY)).state).toBe("committed");
      await expect(signed(id, 0)).rejects.toThrow(/BonaWork decides first/);
      expect(toSummary(await loadBundle(world.ctx.db, id), null).status).toBe("disputed");
      await decide(deps, { ...say(id, operator), outcome: "recheck" });
      expect((await check(id, 0, T0 + 90 * DAY)).state).toBe("committed");
      await signed(id, 0);
    }
  });

  it("can end with the check not being owed, and Check 2 with it", async () => {
    const id = await due();
    await object(deps, say(id, school));
    await decide(deps, { ...say(id, operator), outcome: "not_owed" });
    expect(await check(id, 0, DUE)).toMatchObject({ state: "committed", work: "ended" });
    expect((await check(id, 1, DUE)).work).toBe("ended");
    await expect(pay(id, 0, 100, DUE)).rejects.toThrow(/not due/);
  });

  it("a check that was not approved must be asked for again", async () => {
    const id = await started();
    await asked(id, 0);
    await reject(deps, { ...say(id, reviewer) });
    await expect(signed(id, 0)).rejects.toThrow(/ask for it again/);
    await ask(deps, { ...on(id, contractor), index: 0, note: NOTE });
    await signed(id, 0);
  });
});

describe("the money", () => {
  it("is not asked for before it is due", async () => {
    const id = await due();
    await expect(pay(id, 0, 300_000, T0)).rejects.toThrow(/not due yet/);
  });

  it("needs a proof by this funder, for this check, used once anywhere", async () => {
    const id = await due();
    const amount = (await check(id, 0)).amountCents;
    const wrong = await upload(id, funder, "payment_document", 1);
    await expect(pay(id, 0, amount, DUE, { evidenceId: wrong })).rejects.toThrow(
      /Add your proof/,
    );
    const same = () => png("the-very-same-proof");
    const proof = await upload(id, funder, "payment_document", 0, same());
    await pay(id, 0, amount, DUE, { evidenceId: proof });
    const other = await due();
    const copy = await upload(other, funder, "payment_document", 0, same());
    await expect(pay(other, 0, amount, DUE, { evidenceId: copy })).rejects.toThrow(
      /already used/,
    );
  });

  it("refuses an account number, a future date and an unexplained amount", async () => {
    const id = await due();
    const amount = (await check(id, 0)).amountCents;
    await expect(pay(id, 0, amount, DUE, { reference: "62 1234 56789" })).rejects.toThrow(
      /account number/,
    );
    await expect(pay(id, 0, amount, DUE, { sentOn: "2099-01-01" })).rejects.toThrow(
      /future/,
    );
    await expect(pay(id, 0, amount - 1, DUE)).rejects.toThrow(/still owed/);
  });

  it("adds up part payments and shows what is missing", async () => {
    const id = await due();
    const amount = (await check(id, 0)).amountCents;
    await pay(id, 0, 100_000, DUE, { amountDiffers: true });
    await received(deps, {
      ...on(id, contractor, DUE),
      index: 0,
      transferId: await lastTransfer(id),
      receivedCents: 100_000,
    });
    expect(await check(id, 0, DUE)).toMatchObject({
      state: "problem_reported",
      next: "funder",
      receivedCents: 100_000,
    });
    await pay(id, 0, amount - 100_000, DUE);
    await received(deps, {
      ...on(id, contractor, DUE),
      index: 0,
      transferId: await lastTransfer(id),
      receivedCents: amount,
    });
    // More than was owed: confirmed, with the extra visible.
    expect(await check(id, 0, DUE)).toMatchObject({
      state: "contractor_confirmed",
      receivedCents: amount + 100_000,
    });
  });

  it("can be missing, arrive later, and be taken back", async () => {
    const id = await due();
    const amount = (await check(id, 0)).amountCents;
    await pay(id, 0, amount, DUE);
    const transferId = await lastTransfer(id);
    const step = () => ({
      ...on(id, contractor, DUE),
      index: 0 as const,
      transferId,
      note: NOTE,
    });
    await notReceived(deps, step());
    expect((await check(id, 0, DUE)).state).toBe("problem_reported");
    await received(deps, { ...step(), receivedCents: amount });
    expect((await check(id, 0, DUE)).state).toBe("contractor_confirmed");
    await notReceived(deps, step());
    expect(await check(id, 0, DUE)).toMatchObject({
      state: "problem_reported",
      receivedCents: 0,
    });
  });

  it("is late after seven days, reminded once, and never confirmed by silence", async () => {
    const id = await due();
    const late = T0 + 10 * DAY;
    expect((await check(id, 0, late)).late).toBe(true);
    await settleAll(deps, late);
    await settleAll(deps, late + DAY);
    await cannotPay(deps, {
      ...on(id, funder, late),
      index: 0,
      note: "I could not reach the contractor to confirm the account.",
    });
    await pay(id, 0, (await check(id, 0)).amountCents, late);
    await settleAll(deps, late + 30 * DAY);
    expect((await check(id, 0, late + 30 * DAY)).state).toBe("funder_says_sent");
    const kinds = (await see(id, funder, late)).history!.entries.map((e) => e.kind);
    expect(kinds.filter((k) => k === "reminded_late")).toHaveLength(1);
    expect(kinds.filter((k) => k === "reminded_silent")).toHaveLength(1);
  });
});

describe("repeats and the record", () => {
  it("a repeated request moves nothing twice", async () => {
    const id = await due();
    const request = {
      ...on(id, contractor, DUE),
      index: 0 as const,
      transferId: null,
      receivedCents: 100,
    };
    await Promise.all([received(deps, request), received(deps, request)]);
    await received(deps, request);
    expect((await check(id, 0, DUE)).receivedCents).toBe(100);
    await expect(
      cannotPay(deps, { ...request, actor: funder, note: NOTE }),
    ).rejects.toThrow(/already used/);
  });

  it("shows a changed, removed or reordered entry", async () => {
    const id = await due();
    const rows = await world.ctx.db
      .select()
      .from(schema.bankPaymentEvents)
      .where(eq(schema.bankPaymentEvents.reportId, id))
      .orderBy(schema.bankPaymentEvents.seq);
    expect(rows.length).toBeGreaterThan(3);
    expect(verifyHistory(rows)).toBeNull();
    expect(verifyHistory(rows.map((r, i) => (i === 1 ? { ...r, at: "x" } : r)))).toBe(1);
    expect(verifyHistory(rows.filter((_, i) => i !== 1))).toBe(1);
    expect(verifyHistory([rows[1], rows[0], ...rows.slice(2)])).toBe(0);
    await world.ctx.db
      .update(schema.bankPaymentEvents)
      .set({ payload: { amounts: [1, 1] } })
      .where(eq(schema.bankPaymentEvents.id, rows[0].id));
    expect((await see(id, funder)).history!.intact).toBe(false);
  });

  it("keeps no words in the hashed part", async () => {
    const id = await due();
    const rows = await world.ctx.db
      .select()
      .from(schema.bankPaymentEvents)
      .where(eq(schema.bankPaymentEvents.reportId, id));
    expect(JSON.stringify(rows)).not.toContain(NOTE);
  });
});
