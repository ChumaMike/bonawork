/**
 * Sign in with Google. On only when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET
 * are set. Google proves the email address; it never creates an account on
 * its own: a new person still needs an invite, and the invite still fixes
 * their role.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";

import type { UserRow } from "../../../database/schema";
import { schema, type Db } from "../db";
import { HttpError } from "../http";
import { acceptInvite } from "./accounts";

export const GOOGLE_STATE_COOKIE = "bona_google";
const STATE_TTL_SECONDS = 600;

export type GoogleConfig = { clientId: string; clientSecret: string };

export function googleConfig(env: {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}): GoogleConfig | null {
  return env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
    : null;
}

export const googleRedirectUri = (origin: string) => `${origin}/api/auth/google/callback`;

// -------------------------------------------------------------------- state

export type GoogleState = { state: string; invite: string | null; exp: number };

const sign = (payload: string, secret: string) =>
  createHmac("sha256", secret).update(`google:${payload}`).digest("base64url");

/** A fresh state value and the signed cookie that remembers it (and the invite). */
export function newGoogleState(
  secret: string,
  invite: string | null,
  now = Date.now(),
): { state: string; cookieValue: string } {
  const state = randomBytes(24).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ state, invite, exp: now + STATE_TTL_SECONDS * 1000 }),
  ).toString("base64url");
  return { state, cookieValue: `${payload}.${sign(payload, secret)}` };
}

/** The remembered state, or null when the cookie is missing, forged or stale. */
export function readGoogleState(
  cookieValue: string | null,
  secret: string,
  now = Date.now(),
): GoogleState | null {
  const [payload, signature] = (cookieValue ?? "").split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString(),
    ) as GoogleState;
    if (typeof parsed.state !== "string" || typeof parsed.exp !== "number") return null;
    return parsed.exp < now ? null : parsed;
  } catch {
    return null;
  }
}

export function googleStateCookie(value: string | null, secure: boolean): string {
  const base = `${GOOGLE_STATE_COOKIE}=${value ?? ""}; Path=/api/auth/google; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  return `${base}; Max-Age=${value ? STATE_TTL_SECONDS : 0}`;
}

export function cookieFromRequest(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

export function googleAuthUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", input.state);
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

// ------------------------------------------------------------------ profile

export type GoogleProfile = { email: string; name: string };

/**
 * Reads the ID token Google's token endpoint returned. It came straight from
 * Google over TLS in exchange for our client secret, so its claims are checked
 * (issuer, audience, expiry, verified email) but its signature is not.
 */
export function profileFromIdToken(
  idToken: string,
  clientId: string,
  now = Date.now(),
): GoogleProfile {
  const refuse = () => new HttpError("unauthenticated", "Google sign-in failed.");
  const part = idToken.split(".")[1];
  if (!part) throw refuse();
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(part, "base64url").toString()) as Record<
      string,
      unknown
    >;
  } catch {
    throw refuse();
  }
  const issuer = claims.iss;
  if (issuer !== "https://accounts.google.com" && issuer !== "accounts.google.com")
    throw refuse();
  if (claims.aud !== clientId) throw refuse();
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now) throw refuse();
  if (typeof claims.email !== "string" || claims.email_verified !== true) {
    throw new HttpError(
      "forbidden",
      "That Google account has no verified email address.",
    );
  }
  return {
    email: claims.email.trim().toLowerCase(),
    name: typeof claims.name === "string" ? claims.name.trim() : "",
  };
}

/** Swaps the one-time code for the person's profile. */
export async function exchangeGoogleCode(input: {
  code: string;
  config: GoogleConfig;
  redirectUri: string;
  fetcher?: typeof fetch;
  now?: number;
}): Promise<GoogleProfile> {
  const response = await (input.fetcher ?? fetch)("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: input.config.clientId,
      client_secret: input.config.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!response.ok) throw new HttpError("unauthenticated", "Google sign-in failed.");
  const body = (await response.json()) as { id_token?: unknown };
  if (typeof body.id_token !== "string")
    throw new HttpError("unauthenticated", "Google sign-in failed.");
  return profileFromIdToken(body.id_token, input.config.clientId, input.now);
}

/**
 * The account for a Google profile: the one that already uses that email, or
 * a new one when the person arrived through an invite. Nobody else gets in.
 */
export async function accountForGoogle(
  db: Db,
  input: { profile: GoogleProfile; invite: string | null },
): Promise<UserRow> {
  const { profile } = input;
  const [existing] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, profile.email))
    .limit(1);
  if (existing) {
    if (existing.suspendedAt) {
      throw new HttpError("forbidden", "This account is suspended. Contact BonaWork.");
    }
    return existing;
  }
  if (!input.invite) {
    throw new HttpError(
      "not_found",
      "No BonaWork account uses that Google address. You need an invite first.",
    );
  }
  return acceptInvite(db, {
    token: input.invite,
    displayName: profile.name.length >= 2 ? profile.name : profile.email.split("@")[0],
    email: profile.email,
    password: null,
  });
}
