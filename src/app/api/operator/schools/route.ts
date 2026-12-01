import { z } from "zod";
import { ProvinceSchema } from "@/shared";
import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { addSchool } from "@/server/operator/schools";
import { begin } from "@/server/request";

const Body = z.object({
  name: z.string().trim().min(3).max(120),
  town: z.string().trim().min(2).max(80),
  district: z.string().trim().min(2).max(120),
  province: ProvinceSchema,
  phase: z.enum(["primary", "secondary", "combined", "special"]),
  externalRef: z.string().trim().max(40).nullish(),
  learnerCount: z.number().int().min(0).max(20_000).nullish(),
});

/**
 * `POST /api/operator/schools` — operators only. Adds a school so its
 * administrator can be invited. Returns `{ id, name, slug }`.
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  const body = await parseJson(request, Body);
  const school = await addSchool(scope.ctx.db, { actor: session.actor, school: body });
  return ok({ id: school.id, name: school.name, slug: school.slug }, 201);
});
