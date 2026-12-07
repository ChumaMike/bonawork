/**
 * The wording of a report on printed pages and spreadsheets, which travel.
 * Anyone can write a report and it can name a child, so paper only ever
 * carries what the public may read, whoever prints it.
 */
import { inArray } from "drizzle-orm";

import type { ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { moderationOf, wordingFor } from "../reports/publication";

export type TravelWording = { title: string; description: string };

export async function travelWording(
  db: Db,
  reports: ReportRow[],
): Promise<Map<string, TravelWording>> {
  if (reports.length === 0) return new Map();
  const [moderation, schools] = await Promise.all([
    moderationOf(
      db,
      reports.map((r) => r.id),
    ),
    db
      .select({ id: schema.institutions.id, sample: schema.institutions.sample })
      .from(schema.institutions)
      .where(
        inArray(schema.institutions.id, [
          ...new Set(reports.map((r) => r.institutionId)),
        ]),
      ),
  ]);
  const sample = new Map(schools.map((s) => [s.id, s.sample]));
  return new Map(
    reports.map((r) => {
      const words = wordingFor(
        r,
        { sample: sample.get(r.institutionId) ?? false },
        moderation.get(r.id) ?? null,
      );
      const description = words.publication === "public" ? words.description : "";
      return [r.id, { title: words.title, description }];
    }),
  );
}
