import { z } from "zod";
import { REPORT_CATEGORIES } from "@/shared";
import { requirePermission } from "@/server/auth/session";
import { checkUploads } from "@/server/evidence/validate";
import { FormBoolean, ok, parseForm, route } from "@/server/http";
import { GUEST_REPORTER, loadBundle } from "@/server/reports/common";
import { createReport } from "@/server/reports/create";
import { begin, deps } from "@/server/request";
import { toReportCategory, toSubmissionReceipt } from "@/server/view";

const Fields = z.object({
  schoolId: z.string().min(1, "Choose a school."),
  category: z.string().transform(toReportCategory).pipe(z.enum(REPORT_CATEGORIES)),
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().min(1, "Describe the problem.").max(5000),
  location: z.string().trim().max(200).default(""),
  anonymous: FormBoolean.default(false),
  /** Optional JSON: how the problem affects the learners. */
  impact: z.string().max(2000).optional(),
});

const Impact = z
  .object({
    learners: z.number().int().min(0).max(100_000).optional(),
    since: z.string().trim().max(80).optional(),
    instead: z.array(z.string().trim().max(80)).max(8).optional(),
    danger: z.enum(["yes", "unhealthy", "no"]).optional(),
  })
  .strict();

/** The impact answers, or null when none were given or they do not parse. */
function parseImpact(text: string | undefined) {
  if (!text) return null;
  try {
    const parsed = Impact.safeParse(JSON.parse(text));
    return parsed.success && Object.keys(parsed.data).length > 0 ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * `POST /api/reports` — multipart: fields + `evidence` files (0..n). Returns a `SubmissionReceipt`.
 * No session is required: a signed-out visitor reports as "Reporter" with no reporter id.
 * A signed-in account is recorded. A school admin may report for their own
 * school; other staff accounts are refused (`forbidden`).
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  // A school admin may report for their own school; `createReport` checks which school.
  const actor = !scope.session
    ? GUEST_REPORTER
    : scope.session.actor.role === "school_admin"
      ? scope.session.actor
      : requirePermission(scope.session, "report:create").actor;
  const { fields, files } = await parseForm(request, Fields);
  const uploads = await checkUploads(files);
  const report = await createReport(deps(scope.ctx), {
    actor,
    institutionIdOrSlug: fields.schoolId,
    category: fields.category,
    title: fields.title,
    description: fields.description,
    location: fields.location,
    anonymous: fields.anonymous,
    impact: parseImpact(fields.impact),
    uploads,
  });
  const bundle = await loadBundle(scope.ctx.db, report.id);
  return ok(toSubmissionReceipt(bundle), 201);
});
