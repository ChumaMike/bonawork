/**
 * The report on one repair that its people can print, and a funder's summary
 * of every repair they fund. Paper travels, so both use the public wording,
 * public labels and dates, never what people wrote to each other.
 */
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";

import type { RepairBudgetLine, ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { checkStates } from "../escrow/mine";
import { listCaseParties, type PublicCaseParty } from "../escrow/parties";
import { documentOf, requireEvidenceReader } from "../evidence/case-evidence";
import { HttpError } from "../http";
import { requireReport, type Actor } from "../reports/common";
import type { Cell } from "./csv";
import { paymentsFor } from "./payments";
import { objectionsIn, stepsOf, type RepairStep } from "./steps";
import { travelWording } from "./wording";
import { ESCROW_WORK, myWork, settledOf, type WorkCheck } from "./work";

export type ReportCheck = Pick<
  WorkCheck,
  "check" | "amountCents" | "payment" | "settled"
> & { work: WorkCheck["work"] | null };

export type RepairReport = {
  reference: string;
  title: string;
  description: string;
  school: string;
  town: string;
  status: ReportRow["status"];
  reportedAt: string;
  madeAt: string;
  people: Pick<PublicCaseParty, "role" | "label">[];
  price: {
    /** The accepted quote it came from, or null when the school typed it. */
    quoteVersion: number | null;
    totalCents: number;
    lines: RepairBudgetLine[];
    confirmedAt: string;
  } | null;
  checks: [ReportCheck, ReportCheck];
  steps: RepairStep[];
  objections: number;
  photos: { id: string; check: 1 | 2; kind: string; addedAt: string }[];
  verify: { fingerprint: string; escrowAddress: string | null };
};

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PHOTO_KINDS = ["delivery", "progress", "completion", "inspection"];

export async function repairReport(
  db: Db,
  input: { reportIdOrReference: string; actor: Actor },
): Promise<RepairReport> {
  const report = await requireReport(db, input.reportIdOrReference);
  const standing = await requireEvidenceReader(db, report, input.actor);
  // On a walk-through repair any test reviewer passes the check above.
  if (!standing.school && !standing.seat && !standing.oversight) {
    throw new HttpError("forbidden", "Only this repair's people can open its report.");
  }
  const reviewer = standing.seat === "reviewer";
  const { institutions, repairBudgets, escrowCases, repairQuotes } = schema;
  const { evidenceCommitments } = schema;
  const [[school], [budget], [escrow], [quote], people, steps, files, wording, payments] =
    await Promise.all([
      db.select().from(institutions).where(eq(institutions.id, report.institutionId)),
      db.select().from(repairBudgets).where(eq(repairBudgets.reportId, report.id)),
      db.select().from(escrowCases).where(eq(escrowCases.reportId, report.id)),
      db
        .select()
        .from(repairQuotes)
        .where(
          and(eq(repairQuotes.reportId, report.id), eq(repairQuotes.status, "accepted")),
        )
        .orderBy(desc(repairQuotes.version))
        .limit(1),
      listCaseParties(db, { reportIdOrReference: report.id, viewerId: null }),
      stepsOf(db, report.id),
      // A file an operator removed stays on the record but cannot be shown.
      db
        .select()
        .from(evidenceCommitments)
        .where(
          and(
            eq(evidenceCommitments.reportId, report.id),
            notInArray(
              evidenceCommitments.id,
              db
                .select({ id: schema.evidenceRemovals.evidenceId })
                .from(schema.evidenceRemovals),
            ),
          ),
        ),
      travelWording(db, [report]),
      paymentsFor(db, [report.id]),
    ]);
  const payment = payments.get(report.id);
  const states = escrow ? checkStates(escrow) : null;
  const priced = budget ? [budget.materialsCents, budget.completionCents] : null;

  const checkOf = (index: 0 | 1): ReportCheck => {
    const check = (index + 1) as 1 | 2;
    if (payment) {
      const c = payment.checks[index];
      return {
        check,
        amountCents: c.amountCents,
        payment: reviewer ? null : c.state,
        work: c.work,
        settled: null,
      };
    }
    const state = states?.activated ? states.checks[index].state : null;
    const settled = state && !reviewer ? settledOf(state) : null;
    return {
      check,
      amountCents: escrow
        ? Number(escrow.trancheAmounts[index])
        : (priced?.[index] ?? null),
      payment: state && !settled && !reviewer ? "committed" : null,
      work: state ? ESCROW_WORK[state] : null,
      settled,
    };
  };

  return {
    reference: report.reference,
    ...wording.get(report.id)!,
    school: school.name,
    town: school.town,
    status: report.status,
    reportedAt: report.createdAt,
    madeAt: new Date().toISOString(),
    people: people.map(({ role, label }) => ({ role, label })),
    price: budget
      ? {
          // Accepting confirms the price, so a later confirmation replaced it.
          quoteVersion:
            quote?.decidedAt && budget.confirmedAt <= quote.decidedAt
              ? quote.version
              : null,
          totalCents: budget.totalCents,
          lines: budget.lines,
          confirmedAt: budget.confirmedAt,
        }
      : null,
    checks: [checkOf(0), checkOf(1)],
    steps: reviewer ? steps.filter((s) => !s.money) : steps,
    objections: objectionsIn(steps),
    photos: files.flatMap((f) => {
      const kind = documentOf(f);
      if (f.milestone !== 0 && f.milestone !== 1) return [];
      if (!PHOTO_KINDS.includes(kind) || !PHOTO_TYPES.includes(f.mediaType)) return [];
      const check = (f.milestone + 1) as 1 | 2;
      return [{ id: f.id, check, kind, addedAt: f.createdAt }];
    }),
    verify: {
      fingerprint: report.commitment,
      escrowAddress: escrow?.escrowAddress ?? null,
    },
  };
}

export type FunderSummary = {
  madeAt: string;
  repairs: {
    id: string;
    reference: string;
    title: string;
    school: string;
    verified: boolean;
    checks: ReportCheck[];
    totalCents: number;
  }[];
};

/** Every repair this funder is seated on. */
export async function funderSummary(db: Db, actor: Actor): Promise<FunderSummary> {
  if (actor.role !== "buyer") {
    throw new HttpError("forbidden", "Only a funder has a funding summary.");
  }
  const work = (await myWork(db, actor)).filter((r) => r.yours === "funder");
  const ids = work.map((r) => r.id);
  const reports = ids.length
    ? await db.select().from(schema.reports).where(inArray(schema.reports.id, ids))
    : [];
  const wording = await travelWording(db, reports);
  return {
    madeAt: new Date().toISOString(),
    repairs: work.map((r) => {
      const checks = (r.checks ?? []).map((c) => ({
        check: c.check,
        amountCents: c.amountCents,
        payment: c.payment,
        work: c.work,
        settled: c.settled,
      }));
      return {
        id: r.id,
        reference: r.reference,
        title: wording.get(r.id)?.title ?? "",
        school: r.school,
        verified: reports.find((x) => x.id === r.id)?.status === "verified",
        checks,
        totalCents: checks.reduce((sum, c) => sum + (c.amountCents ?? 0), 0),
      };
    }),
  };
}

const perCheck = (n: 1 | 2) => [
  `Check ${n} (rand)`,
  `Check ${n} work`,
  `Check ${n} payment`,
];

export const summaryRows = (summary: FunderSummary): Cell[][] => [
  [
    "Reference",
    "School",
    "Problem",
    "Independently verified",
    ...perCheck(1),
    ...perCheck(2),
  ],
  ...summary.repairs.map((r) => [
    r.reference,
    r.school,
    r.title,
    r.verified ? "yes" : "no",
    ...[0, 1].flatMap((i): Cell[] => {
      const c = r.checks[i];
      if (!c) return [null, null, null];
      const rand = c.amountCents === null ? null : c.amountCents / 100;
      return [rand, c.work, c.payment ?? (c.settled ? `test rand ${c.settled}` : null)];
    }),
  ]),
];
