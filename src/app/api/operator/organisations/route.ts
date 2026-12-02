import { z } from "zod";
import {
  ORGANISATION_KINDS,
  addOrganisation,
  listOrganisations,
} from "@/server/auth/organisations";
import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { begin } from "@/server/request";

const Body = z.object({
  kind: z.enum(ORGANISATION_KINDS),
  name: z.string().trim().min(2).max(120),
});

/** `GET /api/operator/organisations` — operators only. Every organisation and its size. */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  return ok(await listOrganisations(scope.ctx.db, session.actor), 200, {
    "cache-control": "no-store",
  });
});

/**
 * `POST /api/operator/organisations` — operators only. Adds a funder,
 * contractor or reviewer organisation so its administrator can be invited.
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  const body = await parseJson(request, Body);
  await addOrganisation(scope.ctx.db, { actor: session.actor, ...body });
  return ok(await listOrganisations(scope.ctx.db, session.actor), 201);
});
