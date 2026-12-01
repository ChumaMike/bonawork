"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { useAudience } from "@/data/audience";
import { ApiError } from "@/data/errors";
import { signIn, signOut, useSession } from "@/data/session";
import { accountsApi, homeFor } from "@/features/accounts/api";
import { CAST } from "@/features/demo/cast";
import { DEMO_PEOPLE, personForRole, type DemoPerson } from "@/features/demo/steps";
import { useBecome } from "./live";

const DOES: Record<DemoPerson, { who: string; does: string; cta: string }> = {
  school: {
    who: "School admin",
    does: "Reports the problem, can object, confirms the job is finished.",
    cta: "Sign in as Nomvula",
  },
  funder: {
    who: "Funder, Vaal Ridge repair fund",
    does: "Locks the money for a repair she wants fixed.",
    cta: "Sign in as Naledi",
  },
  contractor: {
    who: "Contractor, plumber",
    does: "Does the work and asks for each check.",
    cta: "Sign in as Themba",
  },
  reviewer: {
    who: "Independent reviewer",
    does: "Works for none of them. Visits the site and signs each check.",
    cta: "Sign in as Sipho",
  },
  public: {
    who: "Parent, journalist, you",
    does: "No sign-in. Watches the money and can release it after the wait.",
    cta: "Continue without signing in",
  },
};

/** Sign in: with email, or with one of the five test accounts in one click. */
export function DemoSignIn() {
  const audience = useAudience();
  const { become, busy, error } = useBecome();
  const { session: signedIn } = useSession();
  // A real account is nobody in the walk-through's cast.
  const current =
    audience.status === "ready" && (!signedIn || signedIn.user.test)
      ? personForRole(audience.role)
      : null;

  return (
    <div className="page-wrap flex flex-col gap-8 py-10 sm:py-14">
      <header className="flex max-w-[640px] flex-col gap-3">
        <h1 className="text-[2.25rem] leading-none font-bold tracking-[-0.045em] sm:text-5xl">
          Sign in to BonaWork
        </h1>
        <p className="text-[1.1rem] leading-relaxed text-muted">
          Schools, funders, contractors and reviewers each see their own work on a repair.
        </p>
      </header>
      <div className="flex flex-wrap items-start gap-10 sm:gap-14">
        <EmailSignIn />
        <section
          className="flex min-w-0 flex-[999_1_560px] flex-col gap-3"
          aria-labelledby="test-accounts-title"
        >
          <h2
            id="test-accounts-title"
            className="text-[1.375rem] font-semibold tracking-[-0.02em]"
          >
            Or use a test account
          </h2>
          <p className="max-w-[600px] leading-relaxed text-muted">
            Five people work on one repair at Thandolwethu Primary, and this browser gets
            its own copy of it. One click signs you in as each of them. Switch at any time
            from your name at the top of the page.
          </p>
          <ul className="mt-2 border-t border-line" data-testid="demo-people">
            {DEMO_PEOPLE.map((p) => (
              <li key={p}>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void become(p)}
                  aria-current={p === current ? "true" : undefined}
                  className={cn(
                    "grid w-full gap-x-5 gap-y-1 border-b border-line px-1 py-5 text-left text-ink hover:bg-sunken disabled:opacity-60 sm:grid-cols-[200px_minmax(0,1fr)_auto] sm:items-center",
                    p === current && "bg-brand-soft",
                  )}
                >
                  <span>
                    <span className="block text-[1.15rem] font-semibold">
                      {CAST[p].name}
                    </span>
                    <span className="text-sm text-muted">
                      {DOES[p].who}
                      {p === current ? " · you now" : ""}
                    </span>
                  </span>
                  <span className="leading-snug text-muted">{DOES[p].does}</span>
                  <span className="font-semibold text-brand-strong">
                    {busy === p ? "Opening…" : DOES[p].cta}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {error ? (
            <p role="alert" className="font-medium text-danger">
              {error}
            </p>
          ) : null}
          <p className="text-sm text-muted">
            Test rand on Solana devnet. The transactions are real.
          </p>
        </section>
      </div>
    </div>
  );
}

/** Why the trip to Google and back did not sign the person in. */
const GOOGLE_ERRORS: Record<string, string> = {
  google_off: "Google sign-in is not set up on this server. Use your email and password.",
  google_failed: "Google sign-in did not finish. Try again.",
  no_account:
    "No BonaWork account uses that Google address. You need an invite to make one.",
  refused:
    "That account cannot sign in. It may be suspended, or the invite was for another address.",
  invite_closed: "That invite has been used, has expired or was cancelled.",
};

function EmailSignIn() {
  const router = useRouter();
  const search = useSearchParams();
  const { session } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    GOOGLE_ERRORS[search.get("error") ?? ""] ?? null,
  );
  const [google, setGoogle] = useState(false);
  const arrived = search.get("go") === "1";

  useEffect(() => {
    accountsApi
      .providers()
      .then((providers) => setGoogle(providers.google))
      .catch(() => setGoogle(false));
  }, []);

  // Back from Google with a session: go to where this account works.
  useEffect(() => {
    if (arrived && session) router.replace(homeFor(session.user));
  }, [arrived, session, router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password) return setError("Type your email and password.");
    setBusy(true);
    setError(null);
    try {
      const signedIn = await signIn(email, password);
      router.push(homeFor(signedIn.user));
    } catch (caught) {
      // The server says why: wrong details, a locked account or a suspended one.
      setError(
        caught instanceof ApiError ? caught.message : "Something went wrong. Try again.",
      );
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="email-sign-in-title"
      className="flex min-w-0 flex-[1_1_340px] flex-col gap-3.5 rounded-[18px] border border-line bg-surface p-6"
    >
      <h2
        id="email-sign-in-title"
        className="text-[1.375rem] font-semibold tracking-[-0.02em]"
      >
        Sign in with email
      </h2>
      <p className="text-[0.95rem] leading-normal text-muted">
        Funders can also lock money from an email wallet (Pollar), so they never handle
        crypto.
      </p>
      {session ? (
        <div className="flex flex-col gap-3">
          <p>
            Signed in as{" "}
            <strong className="font-semibold">{session.user.displayName}</strong>.
          </p>
          {session.user.operator ? (
            <ButtonLink href="/operator">People and accounts</ButtonLink>
          ) : null}
          <Button variant="secondary" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-3.5">
          <label className="flex flex-col gap-1.5 font-medium">
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@school.co.za"
              autoComplete="username"
              className="h-12 rounded-xl border border-line-strong px-3.5 font-normal"
            />
          </label>
          <label className="flex flex-col gap-1.5 font-medium">
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              className="h-12 rounded-xl border border-line-strong px-3.5 font-normal"
            />
          </label>
          {error ? (
            <p role="alert" className="text-sm font-medium text-danger">
              {error}
            </p>
          ) : null}
          <Button type="submit" loading={busy}>
            Sign in
          </Button>
          {google ? (
            <a
              href="/api/auth/google/start"
              className="inline-flex min-h-12 items-center justify-center rounded-full border border-line-strong px-5 font-medium hover:border-ink"
            >
              Sign in with Google
            </a>
          ) : null}
          <p className="text-sm leading-normal text-muted">
            No account? You need an invite from BonaWork or from your school. Forgot your
            password? Ask BonaWork for a reset link.
          </p>
        </form>
      )}
    </section>
  );
}
