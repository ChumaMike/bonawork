/**
 * A school's own work in one read: its reports in full, where each repair
 * stands, and the people on its team. Only for a school administrator, and
 * only about their own school.
 */
import { and, asc, desc, eq } from "drizzle-orm";

import { STATUS_TEXT, type SchoolStatus } from "@/features/school/status";
import { can, type ReportCategory } from "@/shared";

import type { ReportRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { listMyRepairs, type MyRepair } from "../escrow/mine";
import { HttpError } from "../http";
import { loadBundles, requireInstitutionRow, type Actor } from "./common";
import { wordingFor, type Publication } from "./publication";

export interface SchoolReport extends MyRepair {
  category: ReportCategory;
  description: string;
  location: string;
  impact: ReportRow["impact"];
  status: SchoolStatus;
  updatedAt: string;
  /** What the public sees of the wording, and the public title. */
  publication: Publication;
  publicTitle: string;
  photos: { id: string; mediaType: string }[];
}

export interface SchoolWorkspace {
  school: { id: string; name: string; town: string; emis: string | null };
  reports: SchoolReport[];
  team: { id: string; name: string; you: boolean; state: "active" | "waiting" }[];
}

export async function schoolWorkspace(db: Db, actor: Actor): Promise<SchoolWorkspace> {
  if (!can(actor.role, "report:read:school") || actor.role !== "school_admin") {
    throw new HttpError("forbidden", "Only the school's own account can see this.");
  }
  if (!actor.institutionId) {
    throw new HttpError("forbidden", "This account is not attached to a school.");
  }
  const school = await requireInstitutionRow(db, actor.institutionId);
  if (school.sample !== Boolean(actor.test)) {
    throw new HttpError("forbidden", "This account cannot open this school.");
  }
  const repairs = new Map((await listMyRepairs(db, actor)).map((r) => [r.id, r]));
  const rows = await db
    .select()
    .from(schema.reports)
    .where(eq(schema.reports.institutionId, school.id))
    .orderBy(desc(schema.reports.createdAt))
    .limit(200);
  const reports: SchoolReport[] = [];
  for (const bundle of await loadBundles(db, rows)) {
    const { report } = bundle;
    const repair = repairs.get(report.id);
    // A report an operator kept from the school is not in the school's lists.
    const readable = school.sample || bundle.readerIds.has(actor.id);
    if (!repair || !readable) continue;
    const wording = wordingFor(report, school, bundle.moderation);
    const status: SchoolStatus = bundle.disputed
      ? "disputed"
      : report.status === "submitted"
        ? "new"
        : report.status === "repair_claimed"
          ? "claimed"
          : report.status === "verified"
            ? "verified"
            : report.status === "disputed"
              ? "disputed"
              : report.status === "rejected"
                ? "declined"
                : "open";
    reports.push({
      ...repair,
      category: report.category,
      description: report.description,
      location: report.location,
      impact: report.impact,
      status,
      updatedAt: report.updatedAt,
      publication: wording.publication,
      publicTitle: wording.title,
      photos: bundle.evidence
        .filter((e) => e.purpose === "problem")
        .map((e) => ({ id: e.id, mediaType: e.mediaType })),
    });
  }
  const people = await db
    .select({
      id: schema.users.id,
      name: schema.users.displayName,
      approvedAt: schema.users.approvedAt,
      suspendedAt: schema.users.suspendedAt,
    })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.institutionId, school.id),
        eq(schema.users.role, "school_admin"),
      ),
    )
    .orderBy(asc(schema.users.displayName));
  return {
    school: {
      id: school.id,
      name: school.name,
      town: school.town,
      emis: school.externalRef,
    },
    reports,
    team: people
      .filter((p) => !p.suspendedAt)
      .map((p) => ({
        id: p.id,
        name: p.name,
        you: p.id === actor.id,
        state: p.approvedAt ? "active" : "waiting",
      })),
  };
}

/** The school's repairs as rows for a spreadsheet. Holds the original wording. */
export function repairRows(workspace: SchoolWorkspace): (string | number | null)[][] {
  return [
    [
      "Reference",
      "Reported",
      "Problem",
      "Kind",
      "Place",
      "Status",
      "Contractor",
      "Agreed price (rand)",
      "Last change",
    ],
    ...workspace.reports.map((r) => [
      r.reference,
      r.createdAt.slice(0, 10),
      r.title,
      r.category.replaceAll("_", " "),
      r.location,
      STATUS_TEXT[r.status],
      r.seats.contractor,
      r.totalCents === null ? null : r.totalCents / 100,
      r.updatedAt.slice(0, 10),
    ]),
  ];
}
