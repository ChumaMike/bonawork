import { z } from "zod";
import { requireSession } from "@/server/auth/session";
import {
  EVIDENCE_DOCUMENTS,
  addCaseEvidence,
  isSampleCase,
  listCaseEvidence,
} from "@/server/evidence/case-evidence";
import { checkUploads } from "@/server/evidence/validate";
import { ok, parseForm, route } from "@/server/http";
import { begin, requireWorld } from "@/server/request";

const Fields = z.object({
  document: z.enum(EVIDENCE_DOCUMENTS),
  /** "0" = Check 1, "1" = Check 2, empty = the whole job. */
  milestone: z
    .enum(["", "0", "1"])
    .default("")
    .transform((v) => (v === "" ? null : (Number(v) as 0 | 1))),
  /** The earlier file this one corrects. */
  replaces: z.uuid().optional(),
});

/**
 * `GET /api/issues/:id/case-evidence` — signed in. The repair's files (no
 * bytes) and what this person may add. Only for the repair's school, the
 * people seated on it and oversight.
 */
export const GET = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requireSession(scope.session);
  return ok(
    await listCaseEvidence(scope.ctx.db, {
      reportIdOrReference: id,
      actor: session.actor,
    }),
    200,
    { "cache-control": "private, no-store" },
  );
});

/**
 * `POST /api/issues/:id/case-evidence` — signed in. Multipart `document`,
 * `milestone`, optional `replaces`, and one `evidence` file (JPEG, PNG, WebP,
 * HEIC or PDF, up to 4 MB, checked by its bytes). The server sets the time.
 * Returns the repair's files again.
 */
export const POST = route<{ id: string }>(async (request, { id }) => {
  const scope = await begin(request);
  await requireWorld(scope, id);
  const session = requireSession(scope.session);
  const { fields, files } = await parseForm(request, Fields);
  const uploads = await checkUploads(files, 1, 1, {
    sample: await isSampleCase(scope.ctx.db, id),
  });
  await addCaseEvidence(
    { db: scope.ctx.db, store: scope.ctx.store },
    {
      reportIdOrReference: id,
      actor: session.actor,
      document: fields.document,
      milestone: fields.milestone,
      replacesId: fields.replaces ?? null,
      uploads,
    },
  );
  return ok(
    await listCaseEvidence(scope.ctx.db, {
      reportIdOrReference: id,
      actor: session.actor,
    }),
    201,
    { "cache-control": "private, no-store" },
  );
});
