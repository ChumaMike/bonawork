/**
 * The wording of a report on printed pages and spreadsheets, which travel.
 * Anyone can write a report and it can name a child, so the original title and
 * description never go in one.
 *
 * INTEGRATION (Tab 5): return Tab 2's approved wording, from `moderationOf`
 * and `wordingFor` in `../reports/publication`. Until then: the kind of problem.
 */
import type { ReportRow } from "../../../database/schema";
import type { Db } from "../db";

const CATEGORY_TITLE: Record<ReportRow["category"], string> = {
  sanitation: "Toilets and sanitation problem",
  water: "Water problem",
  electricity: "Electricity problem",
  buildings: "Building problem",
  safety: "Safety problem",
  learning_resources: "Learning resources problem",
  other: "Problem reported",
};

export type TravelWording = { title: string; description: string };

export async function travelWording(
  db: Db,
  reports: ReportRow[],
): Promise<Map<string, TravelWording>> {
  void db;
  return new Map(
    reports.map((r) => [r.id, { title: CATEGORY_TITLE[r.category], description: "" }]),
  );
}
