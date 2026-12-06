import {
  GOOGLE_STATE_COOKIE,
  accountForGoogle,
  cookieFromRequest,
  exchangeGoogleCode,
  googleConfig,
  googleRedirectUri,
  googleStateCookie,
  readGoogleState,
} from "@/server/auth/google";
import { createSessionToken, sessionCookie } from "@/server/auth/session";
import { twoStepNeed } from "@/server/auth/two-step";
import { getContext } from "@/server/context";
import { HttpError } from "@/server/http";
import { logError } from "@/server/usage/log";

/** The reason shown on the sign-in page; see `GOOGLE_ERRORS` in the sign-in screen. */
function reasonFor(error: unknown): string {
  if (!(error instanceof HttpError)) return "google_failed";
  if (error.code === "not_found") return "no_account";
  if (error.code === "forbidden") return "refused";
  if (error.code === "conflict") return "invite_closed";
  return "google_failed";
}

/**
 * `GET /api/auth/google/callback` — Google sends the browser back here. The
 * state must match the cookie set by `start`; then the code is swapped for the
 * person's verified email and they are signed in to the account that uses it,
 * or to a new one when they came through an invite.
 */
export async function GET(request: Request): Promise<Response> {
  const ctx = await getContext();
  const url = new URL(request.url);
  const secure = ctx.env.NODE_ENV === "production";
  const headers = new Headers({ "cache-control": "no-store" });
  headers.append("set-cookie", googleStateCookie(null, secure));
  const back = (reason: string) => {
    headers.set("location", `${url.origin}/sign-in?error=${reason}`);
    return new Response(null, { status: 302, headers });
  };

  const config = googleConfig(ctx.env);
  if (!config) return back("google_off");
  const remembered = readGoogleState(
    cookieFromRequest(request, GOOGLE_STATE_COOKIE),
    ctx.secret,
  );
  const code = url.searchParams.get("code");
  if (!remembered || !code || url.searchParams.get("state") !== remembered.state) {
    return back("google_failed");
  }
  try {
    const profile = await exchangeGoogleCode({
      code,
      config,
      redirectUri: googleRedirectUri(url.origin),
    });
    const user = await accountForGoogle(ctx.db, { profile, invite: remembered.invite });
    headers.append(
      "set-cookie",
      sessionCookie(
        createSessionToken(user.id, ctx.secret, Date.now(), user.sessionVersion),
        secure,
      ),
    );
    // An operator gives their two-step code on the account page.
    const next = (await twoStepNeed(ctx.db, user)) ? "/account" : "/sign-in?go=1";
    headers.set("location", `${url.origin}${next}`);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    if (!(error instanceof HttpError)) logError("google", error);
    return back(reasonFor(error));
  }
}
