import { z } from "zod";
import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { importSchools } from "@/server/reports/school-import";
import { begin } from "@/server/request";
import { ProvinceSchema } from "@/shared";

const Body = z.object({
  /** False is a preview: nothing is saved. */
  apply: z.boolean(),
  rows: z
    .array(
      z.object({
        emis: z.string().regex(/^(?=.*[1-9])\d{6,12}$/),
        name: z.string().trim().min(3).max(200),
        town: z.string().trim().min(1).max(120),
        district: z.string().trim().min(1).max(120),
        province: ProvinceSchema,
        phase: z.enum(["primary", "secondary", "combined", "special"]),
        learners: z.number().int().min(0).max(99_999).nullable(),
      }),
    )
    .min(1)
    .max(2_500),
});

/** `POST /api/schools/import` — operators only. Up to 2 500 schools at a time. */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireOperator(requireSession(scope.session));
  const { rows, apply } = await parseJson(request, Body);
  return ok(await importSchools(scope.ctx.db, { actor, rows, apply }));
});
