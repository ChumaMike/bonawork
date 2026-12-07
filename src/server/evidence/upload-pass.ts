/**
 * Lets the person who just made a report add its photos without an account.
 * The pass names one report, works for 24 hours and is signed with a key
 * derived from `AUTH_SECRET`. Nothing is stored.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { and, count, eq, isNull, or } from "drizzle-orm";

import { sessionSecret } from "../auth/session";
import { schema, type Db } from "../db";
import { HttpError } from "../http";

export const UPLOAD_PASS_HEADER = "x-upload-pass";
export const MAX_REPORTER_FILES = 5;
const PASS_MS = 24 * 60 * 60 * 1000;

const secretNow = () =>
  sessionSecret({
    AUTH_SECRET: process.env.AUTH_SECRET,
    NODE_ENV: process.env.NODE_ENV ?? "development",
  });

const sign = (reportId: string, expires: string, secret: string) =>
  createHmac("sha256", `bona-upload-pass:${secret}`)
    .update(`${reportId}:${expires}`)
    .digest("base64url");

export function issueUploadPass(
  reportId: string,
  now = Date.now(),
  secret = secretNow(),
): string {
  const expires = String(now + PASS_MS);
  return `${expires}.${sign(reportId, expires, secret)}`;
}

export function checkUploadPass(
  pass: string | null,
  reportId: string,
  now = Date.now(),
  secret = secretNow(),
): boolean {
  const [expires, signature] = (pass ?? "").split(".");
  if (!expires || !signature || !(Number(expires) > now)) return false;
  const expected = Buffer.from(sign(reportId, expires, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Refuses the sixth reporter's file on a report. Call it inside the
 * transaction that adds the files: the report's row is locked first, so
 * uploads sent at the same moment are counted one after the other.
 */
export async function requireReporterRoom(
  tx: Db,
  reportId: string,
  adding: number,
): Promise<void> {
  await tx
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(eq(schema.reports.id, reportId))
    .for("update");
  const [row] = await tx
    .select({ n: count() })
    .from(schema.evidenceCommitments)
    .where(
      and(
        eq(schema.evidenceCommitments.reportId, reportId),
        or(
          eq(schema.evidenceCommitments.uploadedByRole, "reporter"),
          isNull(schema.evidenceCommitments.uploadedBy),
        ),
      ),
    );
  if (row.n + adding > MAX_REPORTER_FILES) {
    throw new HttpError(
      "conflict",
      `A report can have ${MAX_REPORTER_FILES} photos from the person who made it.`,
    );
  }
}
