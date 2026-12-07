"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { ApiError } from "@/data/errors";
import { setSessionFromServer } from "@/data/session";
import { accountsApi, homeFor, type LinkState } from "./api";
import { control } from "./form";

const CLOSED: Record<Exclude<LinkState, "open"> | "missing", string> = {
  missing: "This reset link is not valid. Check that you opened the whole link.",
  used: "This reset link has already been used.",
  expired: "This reset link has expired. They last 24 hours. Ask for a new one.",
  revoked: "This reset link was cancelled. Ask for a new one.",
};

/** `/reset/:token`: choose a new password from a one-time link. */
export function ResetScreen() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [state, setState] = useState<LinkState | "missing" | "loading">("loading");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    accountsApi
      .resetState(token)
      .then((reset) => {
        if (live) setState(reset.state);
      })
      .catch(() => {
        if (live) setState("missing");
      });
    return () => {
      live = false;
    };
  }, [token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password.length < 10)
      return setError("Use a password of at least 10 characters.");
    if (password !== again) return setError("The two passwords are not the same.");
    setBusy(true);
    setError(null);
    try {
      const session = await accountsApi.resetPassword(token, password);
      if ((session as { twoStep?: string | null }).twoStep) {
        // An operator still gives their two-step code.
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
    <div className="page-wrap flex max-w-[560px] flex-col gap-6 py-10 sm:py-14">
      <h1 className="text-3xl leading-none font-bold tracking-[-0.045em] sm:text-4xl">
        Choose a new password
      </h1>
      {state === "loading" ? (
        <p role="status" className="text-muted">
          Checking your link…
        </p>
      ) : state !== "open" ? (
        <>
          <p className="text-base leading-relaxed text-muted">{CLOSED[state]}</p>
          <ButtonLink href="/sign-in" variant="secondary" className="self-start">
            Go to sign in
          </ButtonLink>
        </>
      ) : (
        <form
          onSubmit={submit}
          noValidate
          className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-6"
        >
          <label className="flex flex-col gap-1.5 font-medium">
            New password
            <input
              className={control}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
            <span className="text-sm font-normal text-muted">
              At least 10 characters.
            </span>
          </label>
          <label className="flex flex-col gap-1.5 font-medium">
            Type it again
            <input
              className={control}
              type="password"
              value={again}
              onChange={(e) => setAgain(e.target.value)}
              autoComplete="new-password"
            />
          </label>
          {error ? (
            <p role="alert" className="text-sm font-medium text-danger">
              {error}
            </p>
          ) : null}
          <Button type="submit" loading={busy}>
            Save password
          </Button>
        </form>
      )}
    </div>
  );
}
