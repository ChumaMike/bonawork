/**
 * "This looks like an existing report": token overlap within the same
 * school, same algorithm as the frontend fixture so the two behave alike.
 * Verified reports are excluded — a fault that returns after a verified
 * repair is new information (TS-02).
 */
import { and, eq, ne } from "drizzle-orm";
import type { ReportCategory } from "@/shared";
import type { ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { wordingFor } from "./publication";

const STOP_WORDS = new Set(
  "the and are has have with that this from they them there their were been for not but into near when since school".split(
    " ",
  ),
);

export function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3 && !STOP_WORDS.has(word))
    .map((word) => word.replace(/(ing|ed|s)$/, ""));
}

export function scoreSimilarity(
  report: Pick<ReportRow, "title" | "description" | "location" | "category">,
  wanted: Set<string>,
  category?: ReportCategory,
): number {
  const overlap = words(
    `${report.title} ${report.description} ${report.location}`,
  ).filter((w) => wanted.has(w)).length;
  if (overlap === 0) return 0;
  return overlap + (category && report.category === category ? 1 : 0);
}

export async function findSimilarReports(
  db: Db,
  input: {
    institutionId: string;
    text: string;
    category?: ReportCategory;
    limit?: number;
  },
): Promise<ReportRow[]> {
  const wanted = new Set(words(input.text));
  if (wanted.size === 0) return [];
  const candidates = await db
    .select({
      report: schema.reports,
      institution: schema.institutions,
      moderation: schema.reportModeration,
    })
    .from(schema.reports)
    .innerJoin(
      schema.institutions,
      eq(schema.institutions.id, schema.reports.institutionId),
    )
    .leftJoin(
      schema.reportModeration,
      eq(schema.reportModeration.reportId, schema.reports.id),
    )
    .where(
      and(
        eq(schema.reports.institutionId, input.institutionId),
        ne(schema.reports.status, "verified"),
      ),
    );
  return candidates
    .flatMap(({ report, institution, moderation }) => {
      // Only public wording is compared. Comparing private text would tell
      // anyone who types a name whether a hidden report contains it.
      const { publication, title, description, location } = wordingFor(
        report,
        institution,
        moderation,
      );
      if (publication === "declined") return [];
      const text =
        publication === "waiting"
          ? { title, description: "", location: "" }
          : { title, description, location };
      const score = scoreSimilarity(
        { ...text, category: report.category },
        wanted,
        input.category,
      );
      // A report still waiting may be the same problem: offer it by category.
      const sameKind = publication === "waiting" && input.category === report.category;
      return [{ report, score: sameKind ? Math.max(score, 1) : score }];
    })
    .filter((c) => c.score >= 1)
    .sort(
      (a, b) => b.score - a.score || b.report.updatedAt.localeCompare(a.report.updatedAt),
    )
    .slice(0, input.limit ?? 3)
    .map((c) => c.report);
}
