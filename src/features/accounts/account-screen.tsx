"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { ApiError } from "@/data/errors";
import { setSessionFromServer, signOut, useSession } from "@/data/session";
import {
  ORGANISATION_KIND_NAME,
  ROLE_DOES,
  ROLE_NAME,
  accountsApi,
  formatDay,
  type MadeLink,
  type MyOrganisation,
} from "./api";
import { control } from "./form";

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Try again.";

/**
 * `/account`: who you are on BonaWork, your organisation if you have one, and
 * signing out of every device. An organisation's administrator also sees
 * their people and invites colleagues here.
 */
export function AccountScreen() {
  const { status, session } = useSession();
  const [organisation, setOrganisation] = useState<MyOrganisation | null | undefined>(
    undefined,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = Boolean(session);
  const router = useRouter();

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    accountsApi
      .myOrganisation()
      .then((next) => {
        if (live) setOrganisation(next);
      })
      .catch(() => {
        if (live) setOrganisation(null);
      });
    return () => {
      live = false;
    };
  }, [signedIn]);

  if (status === "loading") {
    return (
      <div className="page-wrap py-10">
        <p role="status" className="text-muted">
          Loading…
        </p>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="page-wrap flex max-w-[620px] flex-col gap-4 py-10 sm:py-14">
        <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">
          Sign in to see your account
        </h1>
        <ButtonLink href="/sign-in" variant="secondary" className="self-start">
          Go to sign in
        </ButtonLink>
      </div>
    );
  }
  const { user } = session;

  async function signOutEverywhere() {
    setBusy(true);
    setError(null);
    try {
      await accountsApi.signOutEverywhere();
      // This browser is signed out too: forget the session and go to sign in.
      setSessionFromServer(null);
      router.push("/sign-in");
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(false);
    }
  }

  return (
    <div className="page-wrap flex max-w-[760px] flex-col gap-10 py-10 sm:py-14">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl leading-none font-bold tracking-[-0.045em]">
          Your account
        </h1>
        <p className="text-lg text-muted">
          {user.displayName},{" "}
          {user.operator ? "operator" : ROLE_NAME[user.role].toLowerCase()}
          {organisation ? ` at ${organisation.name}` : ""}.
        </p>
        <p className="text-muted">{ROLE_DOES[user.role]}</p>
      </header>

      {user.pending ? (
        <div
          role="status"
          data-testid="pending-notice"
          className="flex flex-col gap-2 rounded-2xl border-2 border-line-strong bg-surface p-5"
        >
          <p className="font-semibold">BonaWork has not approved your account yet</p>
          <p className="text-muted">
            You were invited by a school or by your organisation, so a BonaWork operator
            checks the account first. You can sign in, but you cannot work on a repair
            until then. You will get a notification here when it is approved.
          </p>
        </div>
      ) : null}

      {organisation ? (
        <Organisation organisation={organisation} role={user.role} />
      ) : null}

      <section aria-labelledby="devices-title" className="flex flex-col gap-3">
        <h2 id="devices-title" className="text-xl font-semibold tracking-[-0.02em]">
          Signing out
        </h2>
        <p className="max-w-[640px] text-muted">
          If you lost a phone or used someone else&apos;s computer, sign out everywhere.
          Every device, this one included, will need your password again.
        </p>
        {error ? (
          <p role="alert" className="font-medium text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void signOut().then(() => router.push("/sign-in"))}
          >
            Sign out of this device
          </Button>
          <Button
            variant="secondary"
            loading={busy}
            onClick={() => void signOutEverywhere()}
          >
            Sign out everywhere
          </Button>
        </div>
        <p className="text-sm text-muted">
          Forgot your password? Ask BonaWork for a reset link. It also signs you out
          everywhere.
        </p>
      </section>
    </div>
  );
}

function Organisation({
  organisation,
  role,
}: {
  organisation: MyOrganisation;
  role: keyof typeof ROLE_NAME;
}) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<MadeLink | null>(null);

  async function invite() {
    setBusy(true);
    setError(null);
    setMade(null);
    try {
      setMade(
        await accountsApi.createInvite({
          role,
          institutionId: null,
          email,
          note: "",
          operator: false,
          organisationId: organisation.id,
        }),
      );
      setEmail("");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="organisation-title" className="flex flex-col gap-4">
      <h2 id="organisation-title" className="text-xl font-semibold tracking-[-0.02em]">
        {organisation.name}
      </h2>
      <p className="max-w-[640px] text-muted">
        {ORGANISATION_KIND_NAME[organisation.kind]}.{" "}
        {organisation.admin
          ? "You administer it: you see its people and invite colleagues. Each person still only sees the repairs they are seated on."
          : "Its administrator invites colleagues. You only see the repairs you are seated on."}
      </p>
      <ul className="border-t border-line" data-testid="organisation-members">
        {organisation.members.map((member) => (
          <li
            key={member.id}
            className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1 border-b border-line px-1 py-3"
          >
            <span>
              <span className="font-semibold">
                {member.displayName}
                {member.you ? " (you)" : ""}
              </span>
              {member.email ? (
                <span className="block text-sm break-all text-muted">{member.email}</span>
              ) : null}
            </span>
            <span className="text-sm text-muted">
              {member.admin ? "Administrator" : "Member"}
              {member.pending ? ". Waiting for BonaWork's approval" : ""}
              {member.suspended ? ". Suspended" : ""}
            </span>
          </li>
        ))}
      </ul>
      {organisation.admin ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-5">
          <h3 className="text-lg font-semibold">Invite a colleague</h3>
          <p className="text-muted">
            They get the same role as you. BonaWork approves the account before they can
            work on a repair.
          </p>
          <label className="flex max-w-[420px] flex-col gap-1.5 font-medium">
            Their email (optional)
            <input
              className={control}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.co.za"
              autoComplete="off"
            />
            <span className="text-sm font-normal text-muted">
              If you fill this in, only that address can use the link.
            </span>
          </label>
          {error ? (
            <p role="alert" className="font-medium text-danger">
              {error}
            </p>
          ) : null}
          <div>
            <Button loading={busy} onClick={() => void invite()}>
              Make invite link
            </Button>
          </div>
          {made ? (
            <div
              className="flex flex-col gap-2 rounded-xl border-2 border-brand bg-brand-soft p-4"
              data-testid="one-time-link"
            >
              <p className="font-semibold">
                Send this invite link to the person now. It is not shown again.
              </p>
              <p className="font-mono text-sm break-all">{made.url}</p>
              <div className="flex flex-wrap items-center gap-3">
                <CopyButton value={made.url} label="invite link" className="bg-surface" />
                <span className="text-sm text-muted">
                  Works once. Ends {formatDay(made.expiresAt)}.
                </span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
