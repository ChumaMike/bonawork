import { z } from "zod";
import { requireOperator, requireSession } from "@/server/auth/session";
import { removeEvidence } from "@/server/evidence/removal";
import { HttpError, ok, parseJson, route } from "@/server/http";
import { isUuid } from "@/server/reports/common";
import { begin } from "@/server/request";

const Body = z.object({ reason: z.string().max(1000) });

/**
 * `POST /api/evidence/:id/removal` — operators only. Body `{ reason }`.
 * Deletes the file's bytes. Its fingerprint, time and the fact that it was
 * removed stay. This cannot be undone. It works on walk-through repairs too,
 * because anyone can upload a file there.
 */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  const session = requireOperator(requireSession(scope.session));
  if (!isUuid(id)) throw new HttpError("not_found", "That file does not exist.");
  const { reason } = await parseJson(request, Body);
  return ok(
    await removeEvidence(scope.ctx, { actor: session.actor, evidenceId: id, reason }),
    200,
    { "cache-control": "no-store" },
  );
});
