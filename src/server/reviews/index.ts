/**
 * A reviewer says they know someone on a repair. They give up the seat at
 * once, the operators are told to choose someone else, and that reviewer can
 * never be assigned to the repair again (`assignReviewer` checks).
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { CONFLICT_KINDS } from "../../../database/schema";
import { schema, type Db } from "../db";
import { listMyRepairs } from "../escrow/mine";
import { isSampleRepair, requireCaseParty } from "../escrow/parties";
import { HttpError } from "../http";
import { noteTo } from "../quotes/notes";
import { stepsOf } from "../repairs/steps";
import { requireReport, type Actor } from "../reports/common";

export const ConflictSchema = z.object({
  knows: z.enum(CONFLICT_KINDS),
  /** For the operators only. */
  note: z.string().trim().max(1000).default(""),
});

export async function stepDown(
  db: Db,
  input: { reportIdOrReference: string; actor: Actor } & z.infer<typeof ConflictSchema>,
): Promise<void> {
  const { actor } = input;
  const report = await requireReport(db, input.reportIdOrReference);
  const seat = await requireCaseParty(db, {
    reportIdOrReference: report.id,
    role: "reviewer",
    actor,
    whenOpen: "refuse",
  });
  if (!seat || (await isSampleRepair(db, report))) {
    throw new HttpError("conflict", "The walk-through keeps its test reviewer.");
  }
  const mine = (await listMyRepairs(db, actor)).find((r) => r.id === report.id);
  if (mine && ["finished", "refunded", "closed", "ended"].includes(mine.stage)) {
    throw new HttpError(
      "conflict",
      "This repair is over. Tell BonaWork directly if you knew someone on it.",
    );
  }
  const signedBefore = (await stepsOf(db, report.id)).some(
    (s) => s.text === "The reviewer signed the check",
  );
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.reviewerConflicts)
      .values({
        id: randomUUID(),
        reportId: report.id,
        reviewerId: actor.id,
        knows: input.knows,
        note: input.note,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing();
    // Only their own seat, in case an operator has just given it to someone else.
    await tx
      .delete(schema.caseParties)
      .where(
        and(eq(schema.caseParties.id, seat.id), eq(schema.caseParties.userId, actor.id)),
      );
  });
  await noteTo(db, report, "operators", {
    kind: "reviewer_stepped_down",
    title: "A repair needs another reviewer",
    body: signedBefore
      ? "The reviewer said they know someone on this repair. A check was already signed, so look at it again."
      : "The reviewer said they know someone on this repair, so they cannot check it.",
    key: actor.id,
    turn: true,
  });
}
