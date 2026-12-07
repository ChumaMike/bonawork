import { z } from "zod";
import {
  closeDataRequest,
  createDataRequest,
  eraseForRequest,
  exportForRequest,
  listDataRequests,
} from "@/server/auth/privacy";
import { requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { begin } from "@/server/request";

const Create = z.object({
  kind: z.enum(["see", "correct", "delete"]),
  details: z.string().trim().max(2000).default(""),
  /** Operators only: a request that came by phone, email or letter. */
  about: z
    .object({
      email: z.string().trim().toLowerCase().email().optional(),
      contact: z.string().trim().max(200).optional(),
    })
    .optional(),
});

const Handle = z.discriminatedUnion("action", [
  z.object({ action: z.literal("export"), id: z.uuid() }),
  z.object({ action: z.literal("erase"), id: z.uuid() }),
  z.object({
    action: z.literal("close"),
    id: z.uuid(),
    status: z.enum(["done", "refused"]),
    outcome: z.string().max(2000),
  }),
]);

const NO_STORE = { "cache-control": "no-store" };

/** `GET /api/auth/data-requests` — operators only. Every request, newest first. */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireSession(scope.session);
  return ok(await listDataRequests(scope.ctx.db, actor), 200, NO_STORE);
});

/**
 * `POST /api/auth/data-requests` — signed in. Asks to see, correct or delete
 * your own information. An operator can log one for somebody else (`about`).
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireSession(scope.session);
  const body = await parseJson(request, Create);
  return ok(await createDataRequest(scope.ctx.db, { actor, ...body }), 201, NO_STORE);
});

/**
 * `PATCH /api/auth/data-requests` — operators only. `export` returns what is
 * held about the account, `erase` deletes what identifies it, `close` records
 * the outcome.
 */
export const PATCH = route(async (request) => {
  const scope = await begin(request);
  const { actor } = requireSession(scope.session);
  const body = await parseJson(request, Handle);
  const { db } = scope.ctx;
  if (body.action === "export") {
    return ok(await exportForRequest(db, { actor, id: body.id }), 200, NO_STORE);
  }
  if (body.action === "erase") await eraseForRequest(db, { actor, id: body.id });
  else await closeDataRequest(db, { actor, ...body });
  return ok(await listDataRequests(db, actor), 200, NO_STORE);
});
