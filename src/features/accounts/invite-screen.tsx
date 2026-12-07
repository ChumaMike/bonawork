"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { privacyApi } from "@/app/privacy/api";
import { Button, ButtonLink } from "@/components/ui/button";
import { ApiError } from "@/data/errors";
import { setSessionFromServer } from "@/data/session";
import {
  ROLE_DOES,
  ROLE_AS,
  accountsApi,
  homeFor,
  type LinkState,
  type PublicInvite,
} from "./api";
import { PolicyLinks } from "./account-screen";
import { control } from "./form";

const CLOSED: Record<Exclude<LinkState, "open">, { title: string; text: string }> = {
  used: {
    title: "This invite has been used",
    text: "An account was already made with it. If that was you, sign in.",
  },
  expired: {
    title: "This invite has expired",
    text: "Invites last seven days. Ask the person who sent it for a new one.",
  },
  revoked: {
    title: "This invite was cancelled",
    text: "Ask the person who sent it for a new one.",
  },
};

type Load =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "ready"; invite: PublicInvite; google: boolean };

/** `/invite/:token`: make the account an invite names. */
export function InviteScreen() {
  const { token } = useParams<{ token: string }>();
  const [load, setLoad] = useState<Load>({ status: "loading" });

  useEffect(() => {
    let live = true;
    Promise.all([
      accountsApi.invite(token),
      accountsApi.providers().catch(() => ({ google: false })),
    ])
      .then(([invite, providers]) => {
        if (live) setLoad({ status: "ready", invite, google: providers.google });
      })
      .catch(() => {
        if (live) setLoad({ status: "missing" });
      });
    return () => {
      live = false;
    };
  }, [token]);

  return (
    <div className="page-wrap flex max-w-[620px] flex-col gap-6 py-10 sm:py-14">
      {load.status === "loading" ? (
        <p role="status" className="text-muted">
          Checking your invite…
        </p>
      ) : load.status === "missing" ? (
        <Closed
          title="This invite link is not valid"
          text="Check that you opened the whole link. If it still does not work, ask for a new one."
        />
      ) : load.invite.state !== "open" ? (
        <Closed {...CLOSED[load.invite.state]} />
      ) : (
        <Accept token={token} invite={load.invite} google={load.google} />
      )}
    </div>
  );
}

function Closed({ title, text }: { title: string; text: string }) {
  return (
    <>
      <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">{title}</h1>
      <p className="text-base leading-relaxed text-muted">{text}</p>
      <ButtonLink href="/sign-in" variant="secondary" className="self-start">
        Go to sign in
      </ButtonLink>
    </>
  );
}

function Accept({
  token,
  invite,
  google,
}: {
  token: string;
  invite: PublicInvite;
  google: boolean;
}) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState(invite.email ?? "");
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (displayName.trim().length < 2) return setError("Type your full name.");
    if (!email.trim()) return setError("Type your email address.");
    if (password.length < 10)
      return setError("Use a password of at least 10 characters.");
    if (!agreed) return setError("Read the privacy notice and terms, then tick the box.");
    setBusy(true);
    setError(null);
    try {
      const session = await accountsApi.acceptInvite(token, {
        displayName,
        email,
        password,
      });
      // If this fails, the account page asks again.
      await privacyApi.acceptPolicies().catch(() => {});
      const twoStep = session.user.operator
        ? await privacyApi.twoStep().catch(() => null)
        : null;
      if (twoStep?.need) {
        // Not signed in until two-step login is set up.
        setSessionFromServer(null);
        return router.push("/account");
      }
      setSessionFromServer(session);
      router.push(homeFor(session.user));
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "Something went wrong. Try again.",
      );
      setBusy(false);
    }
  }

  return (
    <>
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl leading-none font-bold tracking-[-0.045em] sm:text-4xl">
          Make your BonaWork account
        </h1>
        <p className="text-base leading-relaxed text-muted">
          You were invited as{" "}
          <strong className="font-semibold text-ink">
            {invite.operator ? "an operator" : ROLE_AS[invite.role]}
          </strong>
          {invite.school ? (
            <>
              {" "}
              at <strong className="font-semibold text-ink">{invite.school}</strong>
            </>
          ) : null}
          .{" "}
          {invite.operator
            ? "You invite people and manage accounts. You cannot move money."
            : ROLE_DOES[invite.role]}
        </p>
      </header>

      <form
        onSubmit={submit}
        noValidate
        className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-6"
      >
        <label className="flex flex-col gap-1.5 font-medium">
          Full name
          <input
            className={control}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoComplete="name"
          />
          <span className="text-sm font-normal text-muted">
            Kept private. The public sees a label such as “Contractor C-7F3A”.
          </span>
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Email
          <input
            className={control}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            readOnly={invite.email !== null}
            autoComplete="username"
          />
          {invite.email ? (
            <span className="text-sm font-normal text-muted">
              This invite was made for this address.
            </span>
          ) : null}
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Password
          <input
            className={control}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
          <span className="text-sm font-normal text-muted">At least 10 characters.</span>
        </label>
        <div className="flex items-start gap-3">
          <input
            id="invite-agree"
            type="checkbox"
            className="mt-1 size-5 shrink-0"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
          <label htmlFor="invite-agree">
            I have read and accept the <PolicyLinks />.
          </label>
        </div>
        {error ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        ) : null}
        <Button type="submit" loading={busy}>
          Make my account
        </Button>
        {google ? (
          <a
            href={`/api/auth/google/start?invite=${encodeURIComponent(token)}`}
            className="inline-flex min-h-12 items-center justify-center rounded-full border border-line-strong px-5 font-medium hover:border-ink"
          >
            Use my Google account instead
          </a>
        ) : null}
      </form>
      <p className="text-sm text-muted">
        Already have an account?{" "}
        <Link href="/sign-in" className="font-semibold text-brand-strong underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
