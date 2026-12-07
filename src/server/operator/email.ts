/**
 * The delivery log of Tab 1's emails, newest first. Read with plain SQL
 * because the table arrives with Tab 1's branch; null until it exists.
 */
import { sql } from "drizzle-orm";

import type { Db } from "../db";

export type EmailEntry = {
  id: string;
  kind: string;
  to: string;
  status: string;
  attempts: number;
  error: string | null;
  at: string;
};
export type EmailLog = { total: number; undelivered: number; entries: EmailEntry[] };

/** postgres-js returns the rows themselves; PGlite returns them under `rows`. */
const rowsOf = <T>(result: unknown): T[] =>
  Array.isArray(result) ? (result as T[]) : (result as { rows: T[] }).rows;

export async function emailLog(
  db: Db,
  input: { offset: number; limit: number },
): Promise<EmailLog | null> {
  const [table] = rowsOf<{ name: string | null }>(
    await db.execute(sql`select to_regclass('email_messages')::text as name`),
  );
  if (!table?.name) return null;
  const [totals] = rowsOf<{ total: number; undelivered: number }>(
    await db.execute(sql`select count(*)::int as total,
      (count(*) filter (where status in ('failed', 'uncertain')))::int as undelivered
      from email_messages`),
  );
  const entries = rowsOf<EmailEntry>(
    await db.execute(sql`select id, kind, to_address as "to", status, attempts,
      last_error as error, updated_at as at from email_messages
      order by created_at desc, id limit ${input.limit} offset ${input.offset}`),
  );
  return { ...totals, entries };
}
