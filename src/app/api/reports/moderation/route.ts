import { z } from "zod";
import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, parseJson, queryOf, route } from "@/server/http";
import { decidePublication, listModeration } from "@/server/reports/moderation";
import { begin } from "@/server/request";
import { MODERATION_DECLINE_REASONS } from "../../../../../database/schema";

const Query = z.object({
  view: z.enum(["waiting", "decided", "safety"]).default("waiting"),
  page: z.coerce.number().int().min(0).max(10_000).default(0),
});

const Body = z.discriminatedUnion("decision", [
  z.object({
    reportId: z.uuid(),
    decision: z.literal("approve"),
    title: z.string().trim().min(3).max(140),
    description: z.string().trim().min(1).max(5000),
    location: z.string().trim().max(200).default(""),
  }),
  z.object({
    reportId: z.uuid(),
    decision: z.literal("decline"),
    reason: z.enum(MODERATION_DECLINE_REASONS),
    note: z.string().trim().max(1000).optional(),
    hideFromSchool: z.boolean().optional(),
  }),
]);

const PRIVATE = { "cache-control": "private, no-store" };

/** `GET /api/reports/moderation?view=&page=` — operators only. Reports and their original words. */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireOperator(requireSession(scope.session));
  const query = Query.parse(queryOf(request));
  return ok(await listModeration(scope.ctx.db, { actor, ...query }), 200, PRIVATE);
});

/** `POST /api/reports/moderation` — operators only. Approve (with any edits) or decline. */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireOperator(requireSession(scope.session));
  const { reportId, ...decision } = await parseJson(request, Body);
  const row = await decidePublication(scope.ctx.db, { reportId, actor, decision });
  return ok({ reportId, state: row.state, edited: row.edited }, 200, PRIVATE);
});
