"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  messageOf,
  privacyApi,
  type DataRequestKind,
  type TwoStepState,
} from "@/app/privacy/api";
import { Button, ButtonLink } from "@/components/ui/button";
import { PageError } from "@/components/ui/page";
import { CopyButton } from "@/components/ui/copy-button";
import { VerifyQr } from "@/components/verify-qr";
import { setSessionFromServer, signOut, useSession } from "@/data/session";
import type { Session } from "@/data/types";
import {
  ORGANISATION_KIND_NAME,
  ROLE_DOES,
  ROLE_NAME,
  accountsApi,
  formatDay,
  homeFor,
  type MadeLink,
  type MyOrganisation,
} from "./api";
import { control } from "./form";

/** Moves a screen reader to a heading that replaces the form the person just sent. */
const focusOnShow = (element: HTMLElement | null) => element?.focus();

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
  const [twoStep, setTwoStep] = useState<TwoStepState | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const router = useRouter();

  // An operator who gave only a password is not signed in yet, so ask either way.
  useEffect(() => {
    let live = true;
    privacyApi
      .twoStep()
      .then((next) => live && setTwoStep(next))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [signedIn, attempt]);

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

  if (failed) {
    return (
      <PageError
        onRetry={() => {
          setFailed(false);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (status === "loading" || !twoStep) {
    return (
      <div className="page-wrap py-10">
        <p role="status" className="text-muted">
          Loading…
        </p>
      </div>
    );
  }
  if (twoStep.need) {
    return (
      <div className="page-wrap flex max-w-[620px] flex-col gap-6 py-10 sm:py-14">
        <TwoStep setUp={twoStep.need === "setup"} />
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

      {user.operator ? (
        <nav aria-label="More operator pages" className="flex flex-wrap gap-3 lg:hidden">
          <ButtonLink href="/notifications" variant="secondary" size="sm">
            Notifications
          </ButtonLink>
          <ButtonLink href="/operator/activity" variant="secondary" size="sm">
            Activity
          </ButtonLink>
          <ButtonLink href="/operator/health" variant="secondary" size="sm">
            Email and system
          </ButtonLink>
        </nav>
      ) : null}

      {user.test ? null : <Policies />}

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

      {user.operator ? <OperatorLogin on={twoStep.on} /> : null}
      {user.test ? null : <MyInformation operator={user.operator ?? false} />}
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

/**
 * The second half of an operator's sign-in: a code from their authenticator
 * app, after setting the app up the first time.
 */
function TwoStep({ setUp }: { setUp: boolean }) {
  const router = useRouter();
  const [app, setApp] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<{ codes: string[]; session: Session } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(messageOf(caught));
    }
    setBusy(false);
  }
  const start = () => run(async () => setApp(await privacyApi.startTwoStep()));
  const check = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const done = await privacyApi.checkTwoStep(code);
      if (done.recoveryCodes) {
        return setRecovery({ codes: done.recoveryCodes, session: done.session });
      }
      setSessionFromServer(done.session);
      router.push(homeFor(done.session.user));
    });
  };

  if (recovery) {
    return (
      <>
        <h1
          ref={focusOnShow}
          tabIndex={-1}
          className="text-3xl leading-tight font-bold tracking-[-0.04em] outline-none"
        >
          Save your recovery codes
        </h1>
        <p className="text-muted">
          If you lose your phone, each of these signs you in once. Keep them somewhere
          safe that is not your phone. They are not shown again.
        </p>
        <ul
          className="grid gap-2 rounded-2xl border-2 border-brand bg-brand-soft p-5 font-mono text-sm sm:grid-cols-2"
          data-testid="recovery-codes"
        >
          {recovery.codes.map((value) => (
            <li key={value}>{value}</li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-3">
          <CopyButton value={recovery.codes.join("\n")} label="recovery codes" />
          <Button
            onClick={() => {
              setSessionFromServer(recovery.session);
              router.push(homeFor(recovery.session.user));
            }}
          >
            I have saved them
          </Button>
        </div>
      </>
    );
  }

  const problem = error ? (
    <p role="alert" className="font-medium text-danger">
      {error}
    </p>
  ) : null;

  if (setUp && !app) {
    return (
      <>
        <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">
          Set up two-step login
        </h1>
        <p className="text-muted">
          Operators sign in with a password and a code from their phone. You need an
          authenticator app, such as Google Authenticator or Microsoft Authenticator.
        </p>
        {problem}
        <Button className="self-start" loading={busy} onClick={() => void start()}>
          Start
        </Button>
      </>
    );
  }
  return (
    <form onSubmit={check} noValidate className="flex flex-col gap-5">
      <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">
        {app ? "Add BonaWork to your app" : "Enter your code"}
      </h1>
      {app ? (
        <>
          <p className="text-muted">Scan this with your authenticator app.</p>
          <VerifyQr
            href={app.uri}
            size={200}
            label="Square code that adds BonaWork to your authenticator app"
          />
          <p className="text-sm text-muted">
            On this phone already? Type this key into the app instead:{" "}
            <span className="font-mono break-all text-ink">{app.secret}</span>
          </p>
        </>
      ) : (
        <p className="text-muted">
          Open your authenticator app and type the code it shows for BonaWork. No phone?
          Use one of your recovery codes.
        </p>
      )}
      <label className="flex flex-col gap-1.5 font-medium">
        Code
        <input
          className={control}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
        />
      </label>
      {problem}
      <Button
        type="submit"
        className="self-start"
        loading={busy}
        disabled={code.trim().length < 6}
      >
        {app ? "Switch it on" : "Finish signing in"}
      </Button>
    </form>
  );
}

/** Asks for the current privacy notice and terms, once per version. */
function Policies() {
  const [accepted, setAccepted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    privacyApi
      .policies()
      .then((next) => live && setAccepted(next.accepted))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (accepted) return null;
  async function accept() {
    setBusy(true);
    setError(null);
    try {
      setAccepted((await privacyApi.acceptPolicies()).accepted);
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(false);
    }
  }
  return (
    <div
      className="flex flex-col gap-3 rounded-2xl border-2 border-line-strong bg-surface p-5"
      data-testid="policies"
    >
      <p className="font-semibold">Read the privacy notice and the terms</p>
      <p className="text-muted">
        They say what BonaWork keeps about you and how it may be used: <PolicyLinks />.
      </p>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <Button className="self-start" loading={busy} onClick={() => void accept()}>
        I accept both
      </Button>
    </div>
  );
}

const policyLink =
  "inline-flex min-h-11 items-center font-semibold text-brand-strong underline";

export function PolicyLinks() {
  return (
    <>
      <Link href="/privacy" target="_blank" className={policyLink}>
        privacy notice
      </Link>{" "}
      and{" "}
      <Link href="/terms" target="_blank" className={policyLink}>
        terms of use
      </Link>
    </>
  );
}

/** An operator's own two-step login, and helping another operator who lost a phone. */
function OperatorLogin({ on }: { on: boolean }) {
  const [settingUp, setSettingUp] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function reset(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      await privacyApi.resetTwoStep(email);
      setResult({
        ok: true,
        text: "Done. They are signed out, and set it up again when they next sign in.",
      });
      setEmail("");
    } catch (caught) {
      setResult({ ok: false, text: messageOf(caught) });
    }
    setBusy(false);
  }

  if (settingUp) return <TwoStep setUp />;
  return (
    <section aria-labelledby="two-step-title" className="flex flex-col gap-4">
      <h2 id="two-step-title" className="text-xl font-semibold tracking-[-0.02em]">
        Two-step login
      </h2>
      <p className="text-muted">
        {on
          ? "On. You sign in with your password and a code from your phone."
          : "Off on this server."}
      </p>
      {on ? null : (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => setSettingUp(true)}
        >
          Switch it on
        </Button>
      )}
      <form onSubmit={reset} className="flex max-w-[420px] flex-col gap-3">
        <label className="flex flex-col gap-1.5 font-medium">
          Another operator lost their phone
          <input
            className={control}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Their email address"
            autoComplete="off"
          />
          <span className="text-sm font-normal text-muted">
            Speak to them first. This clears their two-step login.
          </span>
        </label>
        {result ? (
          <p
            role={result.ok ? "status" : "alert"}
            className={result.ok ? "font-medium" : "font-medium text-danger"}
          >
            {result.text}
          </p>
        ) : null}
        <Button type="submit" variant="secondary" loading={busy} className="self-start">
          Reset their two-step login
        </Button>
      </form>
    </section>
  );
}

const ASK: { kind: DataRequestKind; label: string }[] = [
  { kind: "see", label: "Send me what you hold about me" },
  { kind: "correct", label: "Correct something about me" },
  { kind: "delete", label: "Delete my information" },
];

/** A person asks to see, correct or delete what BonaWork holds about them. */
function MyInformation({ operator }: { operator: boolean }) {
  const [kind, setKind] = useState<DataRequestKind>("see");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await privacyApi.ask({ kind, details });
      setSent(true);
    } catch (caught) {
      setError(messageOf(caught));
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="information-title" className="flex flex-col gap-4">
      <h2 id="information-title" className="text-xl font-semibold tracking-[-0.02em]">
        Your information
      </h2>
      <p className="text-muted">
        Read the <PolicyLinks />.
      </p>
      {operator ? (
        <ButtonLink href="/privacy/requests" variant="secondary" className="self-start">
          Requests from other people
        </ButtonLink>
      ) : null}
      {sent ? (
        <p role="status" className="font-medium">
          BonaWork has your request. An operator will contact you within 30 days.
        </p>
      ) : (
        <form onSubmit={submit} className="flex max-w-[520px] flex-col gap-4">
          <label className="flex flex-col gap-1.5 font-medium">
            What would you like?
            <select
              className={control}
              value={kind}
              onChange={(e) => setKind(e.target.value as DataRequestKind)}
            >
              {ASK.map((option) => (
                <option key={option.kind} value={option.kind}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 font-medium">
            Details (optional)
            <textarea
              className={control}
              rows={2}
              maxLength={2000}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
          </label>
          {error ? (
            <p role="alert" className="font-medium text-danger">
              {error}
            </p>
          ) : null}
          <Button type="submit" variant="secondary" loading={busy} className="self-start">
            Send request
          </Button>
        </form>
      )}
    </section>
  );
}
