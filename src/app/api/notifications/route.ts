import { z } from "zod";
import { requireSession } from "@/server/auth/session";
import { ok, parseJson, route } from "@/server/http";
import { listNotifications, markRead } from "@/server/notifications";
import { begin } from "@/server/request";

const Body = z.object({
  /** The notes to mark as read. Leave out to mark all of them. */
  ids: z.array(z.uuid()).max(100).optional(),
});

/**
 * `GET /api/notifications` — signed in. The caller's own notes, newest first,
 * and how many are unread.
 */
export const GET = route(async (request) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  return ok(await listNotifications(scope.ctx.db, session.actor.id), 200, {
    "cache-control": "private, no-store",
  });
});

/**
 * `POST /api/notifications` — signed in. Body `{ ids? }`. Marks the caller's
 * own notes as read and returns the list again.
 */
export const POST = route(async (request) => {
  const scope = await begin(request);
  const session = requireSession(scope.session);
  const body = await parseJson(request, Body);
  await markRead(scope.ctx.db, { userId: session.actor.id, ids: body.ids });
  return ok(await listNotifications(scope.ctx.db, session.actor.id), 200, {
    "cache-control": "private, no-store",
  });
});
