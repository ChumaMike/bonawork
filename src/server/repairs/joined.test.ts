/**
 * The places where reporting, quotes, bank payments, notes and the printed
 * report meet, and the upgrade of a database that stopped at migration 0013.
 */
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as evidenceRoute from "@/app/api/issues/[id]/evidence/route";
import * as reportsRoute from "@/app/api/reports/route";
import type { ReviewRecord } from "@/features/agent/contracts";

import { migrations } from "../../../database/migrations/bundle";
import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { addOrganisation } from "../auth/organisations";
import { createDataRequest, eraseForRequest } from "../auth/privacy";
import { sessionFor } from "../auth/session";
import { applyMigrations, schema, type Db } from "../db";
import { confirmRepairBudget } from "../escrow/budget";
import { listMyRepairs } from "../escrow/mine";
import { assignContractor, assignReviewer } from "../escrow/parties";
import { addCaseEvidence, listCaseEvidence } from "../evidence/case-evidence";
import { checkUploads } from "../evidence/validate";
import { listNotifications } from "../notifications";
import { countNeedsOperator, operatorRepairPage } from "../operator/repairs";
import { addSchool } from "../operator/schools";
import {
  ask,
  commit,
  decide,
  loadPayments,
  object,
  settleDue,
  sign,
  start,
  type PaymentDeps,
} from "../payments";
import { decideQuote, listQuotes, sendQuote } from "../quotes";
import { declineReport, startAssessment } from "../reports/admin";
import { requireReport } from "../reports/common";
import { decidePublication } from "../reports/moderation";
import { moderationOf, originalReaders } from "../reports/publication";
import {
  body,
  createTestWorld,
  formRequest,
  params,
  png,
  type TestWorld,
} from "../test/harness";
import { repairReport } from "./report";

const NAME = "Lindiwexample";
const DAY = 86_400_000;
let world: TestWorld;
let db: Db;
let deps: PaymentDeps;
let schoolId: string;
let operator: AccountActor;
let school: AccountActor;
let funder: AccountActor;
let contractor: AccountActor;
let reviewer: AccountActor;

async function account(
  invite: Parameters<typeof createInvite>[1]["invite"],
  name: string,
  actor: AccountActor | null = operator,
) {
  const { token } = await createInvite(db, { actor, invite });
  const user = await acceptInvite(db, {
    token,
    displayName: name,
    email: `${name}@joined.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}

type Sent = { issueId: string; uploadPass: string };

/** A signed-out report, sent the way the phone sends it. */
async function report(key = randomUUID()) {
  const response = await reportsRoute.POST(
    formRequest("POST", "/api/reports", {
      schoolId,
      category: "water",
      title: `${NAME} broke the tap`,
      description: `${NAME} broke the tap.`,
      submissionKey: key,
    }),
  );
  return { status: response.status, sent: await body<Sent>(response) };
}

const addPhoto = (id: string, pass: string | null, label: string) =>
  evidenceRoute.POST(
    formRequest(
      "POST",
      `/api/issues/${id}/evidence`,
      { purpose: "problem" },
      [png(label)],
      pass ? { "x-upload-pass": pass } : {},
    ),
    params({ id }),
  );

const on = (id: string, actor: AccountActor, now = Date.now()) => ({
  reportIdOrReference: id,
  actor,
  requestId: randomUUID(),
  now,
});

const LINES = [
  {
    description: "Tap",
    quantity: 1,
    kind: "material" as const,
    unitPriceCents: 40_000,
  },
  {
    description: "Labour",
    quantity: 1,
    kind: "service" as const,
    unitPriceCents: 60_000,
  },
];

async function quoted(): Promise<string> {
  const { sent } = await report();
  const id = sent.issueId;
  await startAssessment(deps, { reportIdOrReference: id, actor: school, note: "Yes." });
  await assignContractor(db, {
    reportIdOrReference: id,
    email: "contractor@joined.test",
    actor: school,
  });
  const quote = await sendQuote(db, {
    reportIdOrReference: id,
    actor: contractor,
    lines: LINES,
  });
  await decideQuote(db, {
    reportIdOrReference: id,
    actor: school,
    action: "accept",
    quoteId: quote.id,
  });
  return id;
}

async function committed(): Promise<string> {
  const id = await quoted();
  const { offer } = await loadPayments(db, { reportIdOrReference: id, actor: funder });
  await commit(deps, {
    ...on(id, funder),
    offerHash: offer!.offerHash,
    understood: true,
  });
  return id;
}

async function askedForCheck1(): Promise<string> {
  const id = await committed();
  await assignReviewer(db, {
    reportIdOrReference: id,
    reviewerId: reviewer.id,
    actor: operator,
  });
  await start(deps, { ...on(id, contractor), understood: true });
  await addCaseEvidence(deps, {
    reportIdOrReference: id,
    actor: contractor,
    document: "delivery",
    milestone: 0,
    uploads: await checkUploads([png(randomUUID())]),
  });
  await ask(deps, { ...on(id, contractor), index: 0, note: "It is all on site." });
  return id;
}

const markSafety = (id: string) =>
  decidePublication(db, {
    reportId: id,
    actor: operator,
    decision: { decision: "decline", reason: "safeguarding" },
  } as Parameters<typeof decidePublication>[1]);

beforeAll(async () => {
  world = await createTestWorld();
  db = world.ctx.db;
  deps = { db, ledger: world.ctx.ledger, store: world.ctx.store };
  operator = await account({ role: "district_official", operator: true }, "boss", null);
  const place = await addSchool(db, {
    actor: operator,
    school: {
      name: "Joined Primary",
      town: "Sebokeng",
      district: "Sedibeng West",
      province: "gauteng",
      phase: "primary",
    },
  });
  schoolId = place.id;
  school = await account({ role: "school_admin", institutionId: schoolId }, "school");
  funder = await account({ role: "buyer" }, "funder");
  contractor = await account({ role: "supplier" }, "contractor");
  reviewer = await account({ role: "independent_reviewer" }, "reviewer");
}, 120_000);
// These tests send more reports than one phone may in an hour.
beforeEach(async () => {
  await db.delete(schema.reportLimits);
});
afterAll(() => world.close());

describe("a signed-out report", () => {
  it("gives a pass for its own photos, also when it is sent again", async () => {
    const key = randomUUID();
    const first = await report(key);
    const again = await report(key);
    expect(first.status).toBe(201);
    expect(again.sent.issueId).toBe(first.sent.issueId);
    const id = first.sent.issueId;
    expect((await addPhoto(id, null, "no-pass")).status).toBe(403);
    expect((await addPhoto(id, first.sent.uploadPass, "one")).status).toBe(201);
    expect((await addPhoto(id, again.sent.uploadPass, "two")).status).toBe(201);
    const other = await report();
    expect((await addPhoto(id, other.sent.uploadPass, "other")).status).toBe(403);
  });

  it("tells the school and the operators once", async () => {
    const key = randomUUID();
    const { sent } = await report(key);
    await report(key);
    const mine = (await listNotifications(db, school.id)).items.filter(
      (n) => n.repair?.id === sent.issueId,
    );
    expect(mine.map((n) => n.href)).toEqual([`/school/reports/${sent.issueId}`]);
    const { reference } = await requireReport(db, sent.issueId);
    const theirs = (await listNotifications(db, operator.id)).items.filter((n) =>
      n.body.includes(reference),
    );
    expect(theirs).toMatchObject([{ href: "/operator/reports", repair: null }]);
  });
});

describe("after a funder commits", () => {
  it("freezes the price, the quote and the contractor", async () => {
    const id = await committed();
    const frozen = /A funder has committed/;
    await expect(
      confirmRepairBudget(db, { reportIdOrReference: id, actor: school, lines: LINES }),
    ).rejects.toThrow(frozen);
    await expect(
      sendQuote(db, { reportIdOrReference: id, actor: contractor, lines: LINES }),
    ).rejects.toThrow(frozen);
    await account({ role: "supplier" }, `second-${id.slice(0, 6)}`);
    await expect(
      assignContractor(db, {
        reportIdOrReference: id,
        email: `second-${id.slice(0, 6)}@joined.test`,
        actor: school,
      }),
    ).rejects.toThrow(frozen);
    const { quotes } = await listQuotes(db, { reportIdOrReference: id, actor: school });
    expect(quotes.map((q) => q.status)).toEqual(["accepted"]);
  });

  it("shows a bank objection to the operators until it is decided", async () => {
    const before = await countNeedsOperator(db);
    const id = await askedForCheck1();
    await object(deps, { ...on(id, school), index: 0, note: "The tap is not here." });
    const list = () => operatorRepairPage(db, operator, { show: "objections" });
    expect((await list()).repairs.find((r) => r.id === id)?.stage).toBe("disputed");
    expect(await countNeedsOperator(db)).toBe(before + 1);
    await decide(deps, {
      ...on(id, operator),
      index: 0,
      outcome: "not_owed",
      note: "The materials never came.",
    });
    expect((await list()).repairs.some((r) => r.id === id)).toBe(false);
    expect(await countNeedsOperator(db)).toBe(before);
  });

  it("writes a due payment down when a page is opened, before the daily job", async () => {
    const id = await askedForCheck1();
    const { commitment } = await loadPayments(db, {
      reportIdOrReference: id,
      actor: reviewer,
    });
    const { reference } = await requireReport(db, id);
    const review: ReviewRecord = {
      version: 1,
      caseRef: reference,
      stage: "materials",
      milestone: "Check 1",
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
      reviewedAt: new Date().toISOString(),
    };
    await sign(deps, {
      ...on(id, reviewer),
      index: 0,
      review,
      evidence: commitment!.evidence[0],
    });
    const kinds = async () =>
      (
        await db
          .select()
          .from(schema.bankPaymentEvents)
          .where(eq(schema.bankPaymentEvents.reportId, id))
      ).map((e) => e.kind);
    await settleDue(deps, [id]);
    expect(await kinds()).not.toContain("payment_due");
    const later = Date.now() + 3 * DAY;
    await settleDue(deps, [id], later);
    await settleDue(deps, [id], later);
    expect((await kinds()).filter((k) => k === "payment_due")).toHaveLength(1);
    expect(
      (await listNotifications(db, funder.id)).items.some(
        (n) => n.repair?.id === id && n.kind === "bank_due",
      ),
    ).toBe(true);

    const paper = await repairReport(db, { reportIdOrReference: id, actor: funder });
    expect(JSON.stringify(paper)).not.toContain(NAME);
    expect(paper.steps.map((s) => s.text)).toEqual(
      expect.arrayContaining([
        "The funder committed to pay",
        "The reviewer signed the check",
        "The payment became due",
      ]),
    );
    const forReviewer = await repairReport(db, {
      reportIdOrReference: id,
      actor: reviewer,
    });
    expect(forReviewer.steps.some((s) => s.money)).toBe(false);
  });
});

describe("a safety concern", () => {
  it("disappears from old notes and takes no new people or commitment", async () => {
    const id = await quoted();
    const title = async (who: AccountActor) =>
      (await listNotifications(db, who.id)).items.find((n) => n.repair?.id === id)?.repair
        ?.title;
    expect(await title(contractor)).toContain(NAME);
    expect(await title(school)).toContain(NAME);
    const { offer } = await loadPayments(db, { reportIdOrReference: id, actor: funder });
    await markSafety(id);
    expect(await title(contractor)).toBe("Water problem");
    expect(await title(school)).toBe("Water problem");
    expect(
      (await loadPayments(db, { reportIdOrReference: id, actor: funder })).offer,
    ).toBeNull();
    await expect(
      commit(deps, {
        ...on(id, funder),
        offerHash: offer!.offerHash,
        understood: true,
      }),
    ).rejects.toThrow();
    await expect(
      assignReviewer(db, {
        reportIdOrReference: id,
        reviewerId: reviewer.id,
        actor: operator,
      }),
    ).rejects.toThrow(/not open for repair work/);
  });

  it("leaves the money of work under way with its funder and contractor only", async () => {
    const id = await askedForCheck1();
    await markSafety(id);
    for (const who of [funder, contractor]) {
      const view = await loadPayments(db, { reportIdOrReference: id, actor: who });
      expect(view.commitment?.totalCents).toBe(100_000);
      expect(JSON.stringify(view)).not.toContain(NAME);
    }
    const hidden = await loadPayments(db, { reportIdOrReference: id, actor: school });
    expect(hidden.commitment).toBeNull();
    const row = (await listMyRepairs(db, funder)).find((r) => r.id === id);
    expect(row?.title).toBe("Water problem");
  });
});

describe("access rules where the parts meet", () => {
  it("does not let the school decline a repair a funder has committed to", async () => {
    const id = await committed();
    await expect(
      declineReport(deps, { reportIdOrReference: id, actor: school, reason: "No." }),
    ).rejects.toThrow(/cannot be declined/);
    const open = (await report()).sent.issueId;
    await declineReport(deps, {
      reportIdOrReference: open,
      actor: school,
      reason: "No.",
    });
  });

  it("gives a reviewer attached to a school none of its files or payments", async () => {
    const id = await committed();
    const attached = await account(
      { role: "independent_reviewer", institutionId: schoolId },
      "attached",
    );
    expect(attached.institutionId).toBe(schoolId);
    const asked = { reportIdOrReference: id, actor: attached };
    await expect(listCaseEvidence(db, asked)).rejects.toMatchObject({
      code: "forbidden",
    });
    const view = await loadPayments(db, asked);
    expect(view.commitment).toBeNull();
    expect(view.committed).toBe(true);
    await expect(listQuotes(db, asked)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("lets only an operator attach a reviewer to a school", async () => {
    const organisation = await addOrganisation(db, {
      actor: operator,
      kind: "reviewer",
      name: "Joined Reviewers",
    });
    const lead = await account(
      { role: "independent_reviewer", organisationId: organisation.id, orgAdmin: true },
      "lead",
    );
    const colleague = await account(
      {
        role: "independent_reviewer",
        organisationId: organisation.id,
        institutionId: schoolId,
      },
      "colleague",
      lead,
    );
    expect(colleague.institutionId).toBeNull();
  });

  it("keeps a safety concern from district officials who are not operators", async () => {
    const official = await account({ role: "district_official" }, "official");
    const { sent } = await report();
    const row = await requireReport(db, sent.issueId);
    const readers = async () =>
      (await originalReaders(db, [row], await moderationOf(db, [row.id]))).get(row.id)!;
    expect((await readers()).has(official.id)).toBe(true);
    await markSafety(row.id);
    expect((await readers()).has(official.id)).toBe(false);
    expect((await readers()).has(operator.id)).toBe(true);
  });

  it("opens only the checks' files to the people of a safety concern under way", async () => {
    const id = await askedForCheck1();
    await addCaseEvidence(deps, {
      reportIdOrReference: id,
      actor: school,
      document: "problem",
      milestone: null,
      uploads: await checkUploads([png(`problem ${id}`)]),
    });
    const milestones = async (who: AccountActor) =>
      (await listCaseEvidence(db, { reportIdOrReference: id, actor: who })).items.map(
        (i) => i.milestone,
      );
    expect(await milestones(funder)).toEqual([0, null]);
    await markSafety(id);
    expect(await milestones(funder)).toEqual([0]);
    expect(await milestones(reviewer)).toEqual([0]);
    await expect(milestones(school)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("does not delete an account while its bank payment is open", async () => {
    const id = await committed();
    // As it stands when the last payment falls due.
    await db.update(schema.reports).set({ status: "verified" });
    const request = await createDataRequest(db, {
      actor: funder,
      kind: "delete",
      details: "",
    });
    await expect(
      eraseForRequest(db, { actor: operator, id: request.id }),
    ).rejects.toThrow(/bank payment/);
    expect((await requireReport(db, id)).status).toBe("verified");
  });
});

describe("the upgrade from 0013", () => {
  it("keeps what is there and adds the new tables", async () => {
    const client = new PGlite();
    const old = drizzle(client, { schema }) as unknown as Db;
    const added = migrations.splice(14);
    try {
      expect(added.length).toBeGreaterThan(0);
      expect(migrations.at(-1)?.tag).toMatch(/^0013_/);
      await applyMigrations(old);
      await client.query(
        `INSERT INTO institutions (id, slug, name, town, district, province, phase, created_at)
         VALUES (gen_random_uuid(), 'kept', 'Kept Primary', 'T', 'D', 'gauteng', 'primary', '2026-12-01')`,
      );
      migrations.push(...added);
      await applyMigrations(old);
      const kept = await client.query<{ name: string }>(
        `SELECT name FROM institutions WHERE slug = 'kept'`,
      );
      expect(kept.rows).toEqual([{ name: "Kept Primary" }]);
      await client.query(`SELECT * FROM bank_commitments, report_moderation, job_runs`);
    } finally {
      if (migrations.length === 14) migrations.push(...added);
      await client.close();
    }
  }, 60_000);
});
