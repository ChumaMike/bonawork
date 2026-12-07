/**
 * The named contractor's quote for a repair.
 *
 *   - Only the contractor the school named can send one, and only the
 *     repair's own school can accept it or ask for changes.
 *   - A version is never edited. Sending again makes the next version.
 *   - Accepting copies the lines into the repair's budget through the same
 *     rules the school's own prices go through (`confirmRepairBudget`).
 *   - Nothing changes once money is locked or a funder has committed.
 *
 * Who reads them: the school and oversight read every version. A contractor
 * reads their own. The funder and the reviewer read the accepted one.
 */
import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { SCOUT_MAX_PARTS, computeBudget } from "@/features/agent/contracts";

import type { RepairBudgetLine, RepairQuoteRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { BudgetLineSchema, confirmRepairBudget } from "../escrow/budget";
import { checkTerms } from "../escrow/cases";
import {
  fundingStarted,
  isSampleRepair,
  requireCaseParty,
  requireCaseSchool,
  requireNoFunding,
} from "../escrow/parties";
import { documentOf, requireEvidenceReader } from "../evidence/case-evidence";
import { HttpError } from "../http";
import { requireReport, requireSameWorld, type Actor } from "../reports/common";
import { noteTo } from "./notes";

export const SendQuoteSchema = z.object({
  lines: z.array(BudgetLineSchema).min(1).max(SCOUT_MAX_PARTS),
  note: z.string().trim().max(2000).default(""),
  /** The contractor's own quotation, already added to the repair's files. */
  evidenceId: z.uuid().nullish(),
});

export const DecideQuoteSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("accept"),
    quoteId: z.uuid(),
    check1Days: z.number().int().optional(),
    check2Days: z.number().int().optional(),
  }),
  z.object({
    action: z.literal("ask_changes"),
    quoteId: z.uuid(),
    reason: z.string().trim().min(10, "Say what must change, in a sentence.").max(2000),
  }),
]);

export type QuoteView = {
  id: string;
  version: number;
  status: RepairQuoteRow["status"];
  /** Public label, e.g. "Contractor C-7FE7". */
  by: string;
  lines: RepairBudgetLine[];
  totalCents: number;
  /** Check 1 and Check 2, by the same 40/60 rule the budget uses. */
  checks: [number, number];
  note: string;
  evidenceId: string | null;
  sentAt: string;
  decidedAt: string | null;
  reason: string | null;
};

export type RepairQuotes = {
  /** Newest first. */
  quotes: QuoteView[];
  can: { send: boolean; decide: boolean };
  /** True once money is locked or a funder has committed. */
  closed: boolean;
};

/** Quotes are for real repairs; the walk-through keeps its own steps. */
async function requireRealRepair(db: Db, idOrReference: string, actor: Actor) {
  const report = await requireReport(db, idOrReference);
  await requireSameWorld(db, report, actor);
  if (await isSampleRepair(db, report)) {
    throw new HttpError("conflict", "The walk-through does not use quotes.");
  }
  return report;
}

const requireOpenReport = (status: string) => {
  if (status === "rejected") {
    throw new HttpError("invalid_transition", "The school declined this report.");
  }
};

export async function sendQuote(
  db: Db,
  input: {
    reportIdOrReference: string;
    actor: Actor;
    lines: RepairBudgetLine[];
    note?: string;
    evidenceId?: string | null;
  },
): Promise<RepairQuoteRow> {
  const { actor } = input;
  const report = await requireRealRepair(db, input.reportIdOrReference, actor);
  await requireCaseParty(db, {
    reportIdOrReference: report.id,
    role: "contractor",
    actor,
    whenOpen: "refuse",
  });
  requireOpenReport(report.status);
  await requireNoFunding(db, report.id);

  const budget = computeBudget(input.lines);
  // The same limits the money itself has, so an accepted quote always fits.
  checkTerms({
    amounts: [BigInt(budget.materialsCents), BigInt(budget.completionCents)],
    challengeSeconds: 60,
  });
  if (input.evidenceId) {
    const [file] = await db
      .select()
      .from(schema.evidenceCommitments)
      .where(eq(schema.evidenceCommitments.id, input.evidenceId))
      .limit(1);
    if (
      !file ||
      file.reportId !== report.id ||
      file.uploadedBy !== actor.id ||
      documentOf(file) !== "quotation"
    ) {
      throw new HttpError(
        "invalid_input",
        "The attached file must be a quotation you added to this repair.",
      );
    }
  }

  const row = await db.transaction(async (tx) => {
    // One at a time per repair, so two sends never share a version number.
    await tx
      .select({ id: schema.reports.id })
      .from(schema.reports)
      .where(eq(schema.reports.id, report.id))
      .for("update");
    const [last] = await tx
      .select()
      .from(schema.repairQuotes)
      .where(eq(schema.repairQuotes.reportId, report.id))
      .orderBy(desc(schema.repairQuotes.version))
      .limit(1);
    // A phone with a weak signal may send the same quote twice.
    if (
      last?.status === "sent" &&
      last.contractorId === actor.id &&
      last.note === (input.note ?? "") &&
      last.evidenceId === (input.evidenceId ?? null) &&
      sameLines(last.lines, input.lines)
    ) {
      return last;
    }
    await tx
      .update(schema.repairQuotes)
      .set({ status: "replaced" })
      .where(
        and(
          eq(schema.repairQuotes.reportId, report.id),
          eq(schema.repairQuotes.status, "sent"),
        ),
      );
    const next: RepairQuoteRow = {
      id: randomUUID(),
      reportId: report.id,
      version: (last?.version ?? 0) + 1,
      contractorId: actor.id,
      lines: input.lines,
      totalCents: budget.totalCents,
      note: input.note ?? "",
      evidenceId: input.evidenceId ?? null,
      status: "sent",
      sentAt: new Date().toISOString(),
      decidedBy: null,
      decidedAt: null,
      reason: null,
    };
    await tx.insert(schema.repairQuotes).values(next);
    return next;
  });
  await noteTo(db, report, "school", {
    kind: "quote_sent",
    title: "The contractor sent a quote",
    body: "Accept it, or ask for changes and say what must change.",
    key: String(row.version),
    turn: true,
  });
  return row;
}

const sameLines = (a: RepairBudgetLine[], b: RepairBudgetLine[]) => {
  const plain = (lines: RepairBudgetLine[]) =>
    JSON.stringify(
      lines.map((l) => [l.description, l.quantity, l.kind, l.unitPriceCents]),
    );
  return plain(a) === plain(b);
};

/** The school accepts the quote it was shown, or asks for changes with a reason. */
export async function decideQuote(
  db: Db,
  input: { reportIdOrReference: string; actor: Actor } & z.infer<
    typeof DecideQuoteSchema
  >,
): Promise<void> {
  const { actor } = input;
  const report = await requireRealRepair(db, input.reportIdOrReference, actor);
  await requireCaseSchool(db, { reportIdOrReference: report.id, actor });
  requireOpenReport(report.status);

  const quote = await db.transaction(async (tx) => {
    await tx
      .select({ id: schema.reports.id })
      .from(schema.reports)
      .where(eq(schema.reports.id, report.id))
      .for("update");
    await requireNoFunding(tx, report.id);
    const [row] = await tx
      .select()
      .from(schema.repairQuotes)
      .where(
        and(
          eq(schema.repairQuotes.id, input.quoteId),
          eq(schema.repairQuotes.reportId, report.id),
        ),
      )
      .limit(1);
    if (!row) throw new HttpError("not_found", "That quote is not on this repair.");
    if (row.status !== "sent") {
      throw new HttpError(
        "conflict",
        "This quote was already answered or replaced by a newer one. Load the page again.",
      );
    }
    // Not a quote from a contractor the school has since replaced.
    const [seat] = await tx
      .select({ userId: schema.caseParties.userId })
      .from(schema.caseParties)
      .where(
        and(
          eq(schema.caseParties.reportId, report.id),
          eq(schema.caseParties.role, "contractor"),
        ),
      )
      .limit(1);
    if (seat?.userId !== row.contractorId) {
      throw new HttpError(
        "conflict",
        "This quote is from a contractor who is no longer on the repair.",
      );
    }
    const accepted = input.action === "accept";
    if (accepted) {
      await confirmRepairBudget(tx, {
        reportIdOrReference: report.id,
        actor,
        lines: row.lines,
        check1Days: input.check1Days,
        check2Days: input.check2Days,
      });
    }
    await tx
      .update(schema.repairQuotes)
      .set({
        status: accepted ? "accepted" : "changes_asked",
        decidedBy: actor.id,
        decidedAt: new Date().toISOString(),
        reason: input.action === "ask_changes" ? input.reason : null,
      })
      .where(eq(schema.repairQuotes.id, row.id));
    return row;
  });
  await noteTo(
    db,
    report,
    { userId: quote.contractorId },
    input.action === "accept"
      ? {
          kind: "quote_accepted",
          title: "The school accepted your quote",
          body: "Wait until a funder commits before you start or buy anything.",
          key: String(quote.version),
        }
      : {
          kind: "quote_changes",
          title: "The school asked for changes to your quote",
          body: "Read what must change, then send a new quote.",
          key: String(quote.version),
          turn: true,
        },
  );
}

export async function listQuotes(
  db: Db,
  input: { reportIdOrReference: string; actor: Actor },
): Promise<RepairQuotes> {
  const { actor } = input;
  const report = await requireRealRepair(db, input.reportIdOrReference, actor);
  const standing = await requireEvidenceReader(db, report, actor);
  const rows = await db
    .select({ quote: schema.repairQuotes, label: schema.users.publicLabel })
    .from(schema.repairQuotes)
    .innerJoin(schema.users, eq(schema.users.id, schema.repairQuotes.contractorId))
    .where(eq(schema.repairQuotes.reportId, report.id))
    .orderBy(desc(schema.repairQuotes.version));
  const isSchool =
    actor.role === "school_admin" && actor.institutionId === report.institutionId;
  const seesAll = standing.school || standing.oversight;
  const closed = await fundingStarted(db, report.id);
  const open = !closed && report.status !== "rejected";
  return {
    quotes: rows
      .filter(({ quote }) =>
        seesAll
          ? true
          : standing.seat === "contractor"
            ? quote.contractorId === actor.id
            : quote.status === "accepted",
      )
      .map(({ quote, label }) => {
        const { materialsCents, completionCents } = computeBudget(quote.lines);
        return {
          id: quote.id,
          version: quote.version,
          status: quote.status,
          by: label,
          lines: quote.lines,
          totalCents: quote.totalCents,
          checks: [materialsCents, completionCents],
          note: quote.note,
          evidenceId: quote.evidenceId,
          sentAt: quote.sentAt,
          decidedAt: quote.decidedAt,
          reason: quote.reason,
        };
      }),
    can: { send: open && standing.seat === "contractor", decide: open && isSchool },
    closed,
  };
}
