/**
 * Taking down a file that should never have been uploaded: a child's face, an
 * ID document, the wrong repair. An operator does it, with a written reason.
 *
 * Only the bytes go. The evidence row keeps its fingerprint, version and time,
 * and the removal is recorded beside it, so the history still adds up. From
 * the moment the removal is recorded nobody can open the file, even if the
 * store is slow to delete it.
 *
 * Nothing is ever removed on a timer. `EVIDENCE_RETENTION_DAYS` only counts
 * the files that are older than the owner's chosen period.
 */
import { and, count, eq, isNull, lt, ne } from "drizzle-orm";

import { recordAdmin } from "../auth/audit";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import type { EvidenceStore } from "./store";

export async function findRemoval(db: Db, evidenceId: string) {
  const [row] = await db
    .select()
    .from(schema.evidenceRemovals)
    .where(eq(schema.evidenceRemovals.evidenceId, evidenceId))
    .limit(1);
  return row ?? null;
}

export type RemovalResult = {
  removedAt: string;
  /** The same file on other repairs. Each is removed on its own. */
  otherCopies: number;
};

export async function removeEvidence(
  deps: { db: Db; store: EvidenceStore },
  input: {
    actor: { id: string; operator?: boolean };
    evidenceId: string;
    reason: string;
    now?: number;
  },
): Promise<RemovalResult> {
  const { db, store } = deps;
  if (!input.actor.operator) {
    throw new HttpError("forbidden", "Only an operator can remove a file.");
  }
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 1000) {
    throw new HttpError("invalid_input", "Write why, in 10 to 1000 characters.");
  }
  const [evidence] = await db
    .select()
    .from(schema.evidenceCommitments)
    .where(eq(schema.evidenceCommitments.id, input.evidenceId))
    .limit(1);
  if (!evidence) throw new HttpError("not_found", "That file does not exist.");

  const at = new Date(input.now ?? Date.now()).toISOString();
  const added = await db
    .insert(schema.evidenceRemovals)
    .values({
      evidenceId: evidence.id,
      removedBy: input.actor.id,
      reason,
      removedAt: at,
      bytesDeletedAt: null,
    })
    .onConflictDoNothing()
    .returning({ id: schema.evidenceRemovals.evidenceId });
  if (added.length > 0) {
    await recordAdmin(db, {
      actorId: input.actor.id,
      action: "evidence_removed",
      subjectType: "repair",
      subjectId: evidence.reportId,
      summary: `Removed file ${evidence.version} from a repair. Its fingerprint is kept.`,
      now: input.now,
    });
  }
  const removal = (await findRemoval(db, evidence.id))!;
  if (!removal.bytesDeletedAt) {
    try {
      await store.remove(evidence.storageKey);
    } catch {
      throw new HttpError(
        "conflict",
        "Nobody can open the file any more, but the storage did not confirm it was deleted. Remove it again to finish.",
      );
    }
    await db
      .update(schema.evidenceRemovals)
      .set({ bytesDeletedAt: at })
      .where(eq(schema.evidenceRemovals.evidenceId, evidence.id));
  }
  const [copies] = await db
    .select({ n: count() })
    .from(schema.evidenceCommitments)
    .leftJoin(
      schema.evidenceRemovals,
      eq(schema.evidenceRemovals.evidenceId, schema.evidenceCommitments.id),
    )
    .where(
      and(
        eq(schema.evidenceCommitments.digest, evidence.digest),
        ne(schema.evidenceCommitments.id, evidence.id),
        isNull(schema.evidenceRemovals.evidenceId),
      ),
    );
  return { removedAt: removal.removedAt, otherCopies: copies.n };
}

/** The owner's retention period in days, or null while it is undecided. */
export function retentionDays(
  source: Record<string, string | undefined> = process.env,
): number | null {
  const days = Number(source.EVIDENCE_RETENTION_DAYS);
  return Number.isInteger(days) && days > 0 ? days : null;
}

/** How many kept files are older than the period. A count only: nothing is deleted. */
export async function filesPastRetention(
  db: Db,
  days: number,
  now = Date.now(),
): Promise<number> {
  const cutoff = new Date(now - days * 86_400_000).toISOString();
  const [row] = await db
    .select({ n: count() })
    .from(schema.evidenceCommitments)
    .leftJoin(
      schema.evidenceRemovals,
      eq(schema.evidenceRemovals.evidenceId, schema.evidenceCommitments.id),
    )
    .where(
      and(
        lt(schema.evidenceCommitments.createdAt, cutoff),
        isNull(schema.evidenceRemovals.evidenceId),
      ),
    );
  return row.n;
}
