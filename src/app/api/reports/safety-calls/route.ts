import { z } from "zod";
import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { recordSafetyCall } from "@/server/reports/safety";
import { begin } from "@/server/request";
import { SAFETY_SERVICES } from "../../../../../database/schema";

const Body = z.object({
  reportId: z.uuid(),
  service: z.enum(SAFETY_SERVICES),
  phonedAt: z.iso.datetime(),
  caseNumber: z.string().trim().min(1).max(100),
});

/** `POST /api/reports/safety-calls` — operators only. Who was phoned about a safety concern. */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireOperator(requireSession(scope.session));
  const input = await parseJson(request, Body);
  await recordSafetyCall(scope.ctx.db, { actor, ...input });
  return ok({ reportId: input.reportId }, 201, { "cache-control": "private, no-store" });
});
