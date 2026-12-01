import {
  googleAuthUrl,
  googleConfig,
  googleRedirectUri,
  googleStateCookie,
  newGoogleState,
} from "@/server/auth/google";
import { getContext } from "@/server/context";

/**
 * `GET /api/auth/google/start[?invite=token]` — sends the browser to Google.
 * With an invite, a new account is made for the Google address on the way
 * back. Without Google keys on this server it returns to the sign-in page.
 */
export async function GET(request: Request): Promise<Response> {
  const ctx = await getContext();
  const url = new URL(request.url);
  const config = googleConfig(ctx.env);
  if (!config) {
    return new Response(null, {
      status: 302,
      headers: { location: `${url.origin}/sign-in?error=google_off` },
    });
  }
  const invite = url.searchParams.get("invite");
  const { state, cookieValue } = newGoogleState(
    ctx.secret,
    invite && invite.length <= 200 ? invite : null,
  );
  return new Response(null, {
    status: 302,
    headers: {
      location: googleAuthUrl({
        clientId: config.clientId,
        redirectUri: googleRedirectUri(url.origin),
        state,
      }),
      "set-cookie": googleStateCookie(cookieValue, ctx.env.NODE_ENV === "production"),
      "cache-control": "no-store",
    },
  });
}
