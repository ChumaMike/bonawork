import { requireOperator, requireSession } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { recordSchoolJoined } from "@/server/reports/school-import";
import { begin } from "@/server/request";

/** `POST /api/schools/:schoolId/participation` — operators only. The school agreed to take part. */
export const POST = route<{ schoolId: string }>(async (request, { schoolId }) => {
  const scope = await begin(request);
  const { actor } = requireOperator(requireSession(scope.session));
  await recordSchoolJoined(scope.ctx.db, { actor, schoolId });
  return ok({ participation: "participating" });
});
