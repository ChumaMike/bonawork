"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { POLICY_VERSION } from "@/app/privacy/policy";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { ApiError } from "@/data/errors";
import { setSessionFromServer } from "@/data/session";
import { PolicyLinks } from "./account-screen";
import { accountsApi, type SignUpForm } from "./api";
import { control } from "./form";

type Kind = SignUpForm["kind"];

const KINDS: { kind: Kind; title: string; text: string }[] = [
  {
    kind: "school",
    title: "A school",
    text: "You run the school or its office. You read reports, choose the contractor and confirm the work.",
  },
  {
    kind: "funder",
    title: "A funder",
    text: "A company, trust or person who pays for repairs, straight to the contractor after each check.",
  },
  {
    kind: "contractor",
    title: "A contractor",
    text: "You do the repairs: you send quotes and ask for each check.",
  },
  {
    kind: "reviewer",
    title: "An independent reviewer",
    text: "You visit the school and check the materials and the finished work.",
  },
];

const ORGANISATION_LABEL: Partial<Record<Kind, string>> = {
  funder: "Organisation (leave empty if you fund as yourself)",
  contractor: "Business name (optional)",
  reviewer: "Organisation (optional)",
};

/** `/sign-up`: make an account. It waits until BonaWork has checked who you are. */
export function SignUpScreen() {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const trap = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const [form, setForm] = useState({
    displayName: "",
    email: "",
    password: "",
    emis: "",
    schoolName: "",
    organisationName: "",
    note: "",
  });
  const [adult, setAdult] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (part: Partial<typeof form>) => setForm((now) => ({ ...now, ...part }));

  function choose(next: Kind | null) {
    setKind(next);
    setError(null);
    requestAnimationFrame(() => heading.current?.focus());
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!kind) return;
    if (form.displayName.trim().length < 2) return setError("Type your full name.");
    if (!form.email.includes("@")) return setError("Type your email address.");
    if (form.password.length < 10)
      return setError("Use a password of at least 10 characters.");
    if (kind === "school" && !form.emis.trim())
      return setError("Give the school's EMIS number.");
    if (!adult) return setError("Accounts are for people aged 18 or older.");
    if (!agreed) return setError("Read the privacy notice and terms, then tick the box.");
    setBusy(true);
    setError(null);
    try {
      const session = await accountsApi.signUp({
        kind,
        ...form,
        policyVersion: POLICY_VERSION,
        leave_empty: trap.current?.value ?? "",
      });
      setSessionFromServer(session);
      router.push("/account");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "There is no connection. Nothing was saved. Try again.",
      );
      setBusy(false);
    }
  }

  return (
    <div className="page-wrap flex max-w-[620px] flex-col gap-6 py-10 sm:py-14">
      <header className="flex flex-col gap-3">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-3xl leading-none font-bold tracking-[-0.045em] outline-none sm:text-4xl"
        >
          {kind
            ? `Sign up as ${KINDS.find((k) => k.kind === kind)!.title.toLowerCase()}`
            : "Make a BonaWork account"}
        </h1>
        <p className="text-base leading-relaxed text-muted">
          {kind
            ? "You can sign in straight away. BonaWork checks who you are before you work on a real repair, and may phone or email you first."
            : "Who are you on a repair?"}
        </p>
      </header>

      {!kind ? (
        <>
          <ul className="flex flex-col gap-3">
            {KINDS.map((k) => (
              <li key={k.kind}>
                <button
                  type="button"
                  onClick={() => choose(k.kind)}
                  className="flex min-h-16 w-full flex-col items-start rounded-2xl border border-line-strong bg-surface px-5 py-4 text-left hover:border-ink"
                >
                  <span className="text-lg font-semibold">{k.title}</span>
                  <span className="text-sm text-muted">{k.text}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="rounded-2xl bg-brand-soft p-4">
            A parent, learner or neighbour? You need no account.{" "}
            <Link href="/report" className="font-semibold text-brand-strong underline">
              Report something broken
            </Link>
            .
          </p>
        </>
      ) : (
        <form
          onSubmit={submit}
          noValidate
          className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-6"
        >
          <label className="flex flex-col gap-1.5 font-medium">
            Full name
            <input
              className={control}
              value={form.displayName}
              onChange={(e) => set({ displayName: e.target.value })}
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
              value={form.email}
              onChange={(e) => set({ email: e.target.value })}
              autoComplete="username"
            />
          </label>
          <label className="flex flex-col gap-1.5 font-medium">
            Password
            <input
              className={control}
              type="password"
              value={form.password}
              onChange={(e) => set({ password: e.target.value })}
              autoComplete="new-password"
            />
            <span className="text-sm font-normal text-muted">
              At least 10 characters.
            </span>
          </label>

          {kind === "school" ? (
            <>
              <label className="flex flex-col gap-1.5 font-medium">
                The school&apos;s EMIS number
                <input
                  className={control}
                  inputMode="numeric"
                  value={form.emis}
                  onChange={(e) => set({ emis: e.target.value })}
                />
                <span className="text-sm font-normal text-muted">
                  The number the Department of Basic Education gives the school.
                </span>
              </label>
              <label className="flex flex-col gap-1.5 font-medium">
                School name
                <input
                  className={control}
                  value={form.schoolName}
                  onChange={(e) => set({ schoolName: e.target.value })}
                />
              </label>
            </>
          ) : (
            <label className="flex flex-col gap-1.5 font-medium">
              {ORGANISATION_LABEL[kind]}
              <input
                className={control}
                value={form.organisationName}
                onChange={(e) => set({ organisationName: e.target.value })}
                autoComplete="organization"
              />
              <span className="text-sm font-normal text-muted">
                If it is already on BonaWork, you join its team once approved. If not, you
                run it, and can invite your colleagues.
              </span>
            </label>
          )}

          <label className="flex flex-col gap-1.5 font-medium">
            {kind === "school"
              ? "Your position at the school"
              : "Anything that helps us confirm who you are (optional)"}
            <input
              className={control}
              value={form.note}
              maxLength={500}
              placeholder={
                kind === "school"
                  ? "Principal"
                  : "For example, your company registration number"
              }
              onChange={(e) => set({ note: e.target.value })}
            />
          </label>

          <Tick id="sign-up-adult" checked={adult} onChange={setAdult}>
            I am 18 or older.
          </Tick>
          <Tick id="sign-up-agree" checked={agreed} onChange={setAgreed}>
            I have read and accept the <PolicyLinks />.
          </Tick>

          {/* A trap for scripts. People and screen readers never reach it. */}
          <div
            aria-hidden="true"
            className="absolute -left-[9999px] size-px overflow-hidden"
          >
            <input ref={trap} name="leave_empty" tabIndex={-1} autoComplete="off" />
          </div>

          {error ? (
            <p role="alert" className="text-sm font-medium text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={busy}>
              Make my account
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => choose(null)}>
              Back
            </Button>
          </div>
        </form>
      )}

      <p className="text-sm text-muted">
        Already have an account?{" "}
        <Link href="/sign-in" className="font-semibold text-brand-strong underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}

function Tick({
  id,
  checked,
  onChange,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex items-start gap-3")}>
      <input
        id={id}
        type="checkbox"
        className="mt-1 size-5 shrink-0"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <label htmlFor={id}>{children}</label>
    </div>
  );
}
