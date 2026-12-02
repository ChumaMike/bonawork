import { createHash, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { createInvite } from "@/server/auth/accounts";
import { getContext } from "@/server/context";
import { schema } from "@/server/db";
import { HttpError, ok, parseJson, route } from "@/server/http";

const Body = z.object({
  /** The first operator's own email address. Only this address can use the link. */
  email: z.string().trim().toLowerCase().email().max(254),
});

/** The first operator's link works for one hour. */
const BOOTSTRAP_LINK_MS = 60 * 60 * 1000;

const digest = (value: string) => createHash("sha256").update(value).digest();

function secretMatches(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const given =
    request.headers.get("x-cron-secret") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  return timingSafeEqual(digest(given), digest(secret));
}

/**
 * `POST /api/operator/bootstrap` — body `{ email }`. Makes the invite for the
 * FIRST operator: tied to that email address, valid for one hour. Guarded by
 * `CRON_SECRET`, and it only works while no operator account exists; after that, operators invite each other from the operator page.
 * The operator's role is district official: they can read every case and the
 * audit trail, and cannot fund, claim or verify a repair.
 */
export const POST = route(async (request) => {
  const ctx = await getContext();
  if (!secretMatches(request, ctx.env.CRON_SECRET)) {
    throw new HttpError("forbidden", "A valid x-cron-secret header is required.");
  }
  const [existing] = await ctx.db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.operator, true))
    .limit(1);
  if (existing) {
    throw new HttpError(
      "conflict",
      "An operator already exists. Ask them for an invite from the operator page.",
    );
  }
  const body = await parseJson(request, Body);
  const { link, token } = await createInvite(ctx.db, {
    actor: null,
    invite: {
      role: "district_official",
      operator: true,
      email: body.email,
      note: "First operator",
    },
    expiresInMs: BOOTSTRAP_LINK_MS,
  });
  return ok(
    {
      expiresAt: link.expiresAt,
      url: `${new URL(request.url).origin}/invite/${token}`,
    },
    201,
    { "cache-control": "no-store" },
  );
});
