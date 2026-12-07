import { and, asc, count, desc, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { ProvinceSchema } from "@/shared";
import { requireOperator, requireSession } from "@/server/auth/session";
import { schema } from "@/server/db";
import { ok, parseJson, queryOf, route } from "@/server/http";
import { likeText } from "@/server/operator/repairs";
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

const Query = z.object({
  q: z.string().trim().max(80).default(""),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * `GET /api/operator/schools` — operators only. `?q=&offset=`: 25 real
 * schools, the ones that have joined first, with the total in `x-total-count`. The walk-through's sample schools are left out.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  requireOperator(requireSession(scope.session));
  const { q, offset } = Query.parse(queryOf(request));
  const { institutions } = schema;
  const where = and(
    eq(institutions.sample, false),
    q
      ? or(
          ilike(institutions.name, likeText(q)),
          ilike(institutions.town, likeText(q)),
          ilike(institutions.externalRef, likeText(q)),
        )
      : undefined,
  );
  const [rows, [{ n }]] = await Promise.all([
    scope.ctx.db
      .select({ id: institutions.id, name: institutions.name, town: institutions.town })
      .from(institutions)
      .where(where)
      // "participating" sorts last, so this puts it first.
      .orderBy(
        desc(institutions.participation),
        asc(institutions.name),
        asc(institutions.id),
      )
      .limit(25)
      .offset(offset),
    scope.ctx.db.select({ n: count() }).from(institutions).where(where),
  ]);
  return ok(rows, 200, { "cache-control": "no-store", "x-total-count": String(n) });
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
