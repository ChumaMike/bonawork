"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/components/ui/cn";
import { ApiError } from "@/data/errors";
import { useSession } from "@/data/session";
import type { SessionRole } from "@/data/types";
import { ROLE_NAME, formatDay, homeFor } from "@/features/accounts/api";
import { control } from "@/features/accounts/form";
import {
  REPAIR_CATEGORIES,
  actionText,
  repairHref,
  repairsApi,
  stageText,
  type BenchKind,
  type MyRepair,
} from "./api";

const ROLE_FOR: Record<BenchKind, SessionRole> = {
  school: "school_admin",
  funder: "buyer",
  contractor: "supplier",
  reviewer: "independent_reviewer",
};

const PAGE: Record<BenchKind, { title: string; lead: string; empty: string }> = {
  school: {
    title: "Our school's repairs",
    lead: "Open a repair, confirm the job and its prices, and name the contractor. You can object to any check before its money is released.",
    empty: "No repairs yet. Open the first one below.",
  },
  funder: {
    title: "Repairs to fund",
    lead: "Repairs you are funding, and priced repairs that still need a funder. Your money is released one check at a time, only after an independent reviewer signs.",
    empty:
      "Nothing to fund right now. A repair shows here once a school has confirmed its prices.",
  },
  contractor: {
    title: "My jobs",
    lead: "Repairs a school has named you on. Ask for each check when that part of the work is ready.",
    empty: "No jobs yet. A repair shows here when a school names you as its contractor.",
  },
  reviewer: {
    title: "My checks",
    lead: "Repairs BonaWork assigned to you for a visit and a sign-off. You never check a repair at a school you are attached to.",
    empty:
      "Nothing to check right now. A repair shows here when BonaWork assigns it to you.",
  },
};

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Try again.";

/** A role's page for a real account: its repairs, where each stands, and the next step. */
export function RealBench({ kind }: { kind: BenchKind }) {
  const { session } = useSession();
  const [repairs, setRepairs] = useState<MyRepair[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rightRole = session?.user.role === ROLE_FOR[kind];

  const load = useCallback(() => repairsApi.mine(), []);
  const reload = useCallback(async () => {
    try {
      setRepairs(await load());
      setError(null);
    } catch (caught) {
      setError(messageOf(caught));
    }
  }, [load]);

  useEffect(() => {
    if (!rightRole) return;
    let live = true;
    load()
      .then((next) => {
        if (live) setRepairs(next);
      })
      .catch((caught: unknown) => {
        if (live) setError(messageOf(caught));
      });
    return () => {
      live = false;
    };
  }, [load, rightRole]);

  if (!session) return null;
  if (!rightRole) {
    return (
      <div className="page-wrap flex max-w-[640px] flex-col gap-4 py-12">
        <h1 className="text-[2rem] leading-tight font-bold tracking-[-0.04em]">
          This page is for {ROLE_NAME[ROLE_FOR[kind]].toLowerCase()}s
        </h1>
        <p className="text-[1.05rem] leading-relaxed text-muted">
          You are signed in as {session.user.displayName}. Your own page has your work.
        </p>
        <ButtonLink href={homeFor(session.user)} className="self-start">
          Go to my page
        </ButtonLink>
      </div>
    );
  }

  const page = PAGE[kind];
  const yourMove = repairs?.filter((r) => r.yourMove) ?? [];
  const rest = repairs?.filter((r) => !r.yourMove) ?? [];

  return (
    <div className="page-wrap flex flex-col gap-10 py-10 sm:py-14">
      <header className="flex max-w-[700px] flex-col gap-3">
        <h1 className="text-[2.25rem] leading-none font-bold tracking-[-0.045em] sm:text-5xl">
          {page.title}
        </h1>
        <p className="text-[1.1rem] leading-relaxed text-muted">{page.lead}</p>
      </header>
      {session?.user.pending ? (
        <div
          role="status"
          data-testid="pending-notice"
          className="flex max-w-[700px] flex-col gap-2 rounded-2xl border-2 border-line-strong bg-surface p-5"
        >
          <p className="font-semibold">BonaWork has not approved your account yet</p>
          <p className="text-muted">
            You can sign in, but you cannot work on a repair until a BonaWork operator
            approves the account. You will get a notification when that happens.
          </p>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      {repairs === null ? (
        error ? null : (
          <p role="status" className="text-muted">
            Loading your repairs…
          </p>
        )
      ) : repairs.length === 0 ? (
        <p className="max-w-[640px] text-[1.05rem] text-muted">{page.empty}</p>
      ) : (
        <>
          {yourMove.length > 0 ? (
            <RepairList
              id="your-move"
              title="Waiting for you"
              repairs={yourMove}
              kind={kind}
              onChange={reload}
            />
          ) : null}
          {rest.length > 0 ? (
            <RepairList
              id="other-repairs"
              title={yourMove.length > 0 ? "Waiting for someone else" : "Your repairs"}
              repairs={rest}
              kind={kind}
              onChange={reload}
            />
          ) : null}
        </>
      )}
      {kind === "school" && session.user.institutionId ? (
        <SchoolTools schoolId={session.user.institutionId} onOpened={reload} />
      ) : null}
      <p className="text-sm text-muted">
        Test rand on Solana devnet. No real money moves yet.
      </p>
    </div>
  );
}

function RepairList({
  id,
  title,
  repairs,
  kind,
  onChange,
}: {
  id: string;
  title: string;
  repairs: MyRepair[];
  kind: BenchKind;
  onChange: () => Promise<void>;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-[1.5rem] font-semibold tracking-[-0.02em]">
        {title}
      </h2>
      <ul className="border-t border-line" data-testid={id}>
        {repairs.map((repair) => (
          <li key={repair.id} className="border-b border-line px-1 py-5">
            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_auto] sm:items-center">
              <span>
                <span className="block text-[1.1rem] font-semibold">{repair.title}</span>
                <span className="text-sm text-muted">
                  {kind === "school" ? "" : `${repair.school} · `}
                  {repair.reference} · opened {formatDay(repair.createdAt)}
                </span>
              </span>
              <span className="leading-snug text-muted">{stageText(repair, kind)}</span>
              <ButtonLink
                href={repairHref(repair)}
                variant={repair.yourMove ? "primary" : "secondary"}
                size="sm"
              >
                {actionText(repair)}
              </ButtonLink>
            </div>
            {kind === "school" && repair.stage === "needs_school" ? (
              <ConfirmFinished repair={repair} onChange={onChange} />
            ) : null}
            {kind === "school" ? (
              <ContractorSeat repair={repair} onChange={onChange} />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The school says the job is finished. Only then can the reviewer sign Check 2. */
function ConfirmFinished({
  repair,
  onChange,
}: {
  repair: MyRepair;
  onChange: () => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!note.trim()) return setError("Say in a sentence what was done.");
    setBusy(true);
    setError(null);
    try {
      await repairsApi.confirmFinished(repair.id, note);
      await onChange();
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="mt-4 flex max-w-[640px] flex-col gap-3 rounded-xl border-2 border-brand p-4"
    >
      <label className="flex flex-col gap-1.5 font-medium">
        What was done, as you see it at the school
        <textarea
          className={cn(control, "min-h-24 py-3 leading-relaxed")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Say what was fixed and whether it works."
          maxLength={5000}
        />
      </label>
      <p className="text-sm text-muted">
        This is your word that the job is finished. It is not proof: the independent
        reviewer still checks it. If the work is not right, do not confirm.
      </p>
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" loading={busy} className="self-start">
        Confirm the job is finished
      </Button>
    </form>
  );
}

/** The school names the contractor; it can change them until money is locked. */
function ContractorSeat({
  repair,
  onChange,
}: {
  repair: MyRepair;
  onChange: () => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canChange = repair.stage === "needs_prices" || repair.stage === "needs_funder";
  const named = repair.seats.contractor;
  if (!canChange && !named) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.trim()) return setError("Type the contractor's email address.");
    setBusy(true);
    setError(null);
    try {
      await repairsApi.nameContractor(repair.id, email);
      setEmail("");
      setOpen(false);
      await onChange();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-2 text-sm">
      <p className={cn(named ? "text-muted" : "font-medium text-ink")}>
        {named ? `Named contractor: ${named}.` : "No contractor named yet."}{" "}
        {canChange ? (
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="font-semibold text-brand-strong underline"
          >
            {named ? "Change" : "Name the contractor"}
          </button>
        ) : null}
      </p>
      {open && canChange ? (
        <form
          onSubmit={submit}
          noValidate
          className="flex max-w-[560px] flex-wrap items-end gap-3"
        >
          <label className="flex min-w-0 flex-[1_1_260px] flex-col gap-1.5 font-medium">
            The email on the contractor&apos;s BonaWork account
            <input
              className={control}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="off"
            />
          </label>
          <Button type="submit" size="sm" loading={busy}>
            Save
          </Button>
          {error ? (
            <p role="alert" className="basis-full font-medium text-danger">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}

function SchoolTools({
  schoolId,
  onOpened,
}: {
  schoolId: string;
  onOpened: () => Promise<void>;
}) {
  return (
    <div className="grid gap-10 lg:grid-cols-2">
      <OpenRepair schoolId={schoolId} onOpened={onOpened} />
      <InviteContractor />
    </div>
  );
}

function OpenRepair({
  schoolId,
  onOpened,
}: {
  schoolId: string;
  onOpened: () => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (title.trim().length < 3) return setError("Say in a few words what is broken.");
    if (!category) return setError("Choose what kind of problem it is.");
    if (!description.trim()) return setError("Describe the problem.");
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await repairsApi.open({ schoolId, category, title, description, location });
      setTitle("");
      setCategory("");
      setDescription("");
      setLocation("");
      setDone(true);
      await onOpened();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="open-repair-title" className="flex flex-col gap-4">
      <h2
        id="open-repair-title"
        className="text-[1.5rem] font-semibold tracking-[-0.02em]"
      >
        Open a repair
      </h2>
      <form
        onSubmit={submit}
        noValidate
        className="flex flex-col gap-4 rounded-[18px] border border-line bg-surface p-6"
      >
        <label className="flex flex-col gap-1.5 font-medium">
          What is broken
          <input
            className={control}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Leaking toilets in the Grade 3 block"
            maxLength={140}
          />
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Kind of problem
          <select
            className={control}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">Choose one</option>
            {REPAIR_CATEGORIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          What is wrong and what it stops
          <textarea
            className={cn(control, "min-h-28 py-3 leading-relaxed")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={5000}
          />
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Where in the school (optional)
          <input
            className={control}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            maxLength={200}
          />
        </label>
        <p className="text-sm text-muted">
          The repair is public once you open it. Add photos from the repair&apos;s page,
          and try not to show children&apos;s faces.
        </p>
        {error ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        ) : null}
        {done ? (
          <p role="status" className="text-sm font-medium">
            Repair opened. It is in your list above.
          </p>
        ) : null}
        <Button type="submit" loading={busy} className="self-start">
          Open the repair
        </Button>
      </form>
    </section>
  );
}

function InviteContractor() {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ url: string; expiresAt: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMade(null);
    try {
      setMade(await repairsApi.inviteContractor(note));
      setNote("");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="invite-contractor-title" className="flex flex-col gap-4">
      <h2
        id="invite-contractor-title"
        className="text-[1.5rem] font-semibold tracking-[-0.02em]"
      >
        Invite a contractor
      </h2>
      <form
        onSubmit={submit}
        noValidate
        className="flex flex-col gap-4 rounded-[18px] border border-line bg-surface p-6"
      >
        <p className="leading-relaxed text-muted">
          A contractor needs a BonaWork account before you can name them on a repair. Make
          a link and send it to them yourself by WhatsApp or email.
        </p>
        <label className="flex flex-col gap-1.5 font-medium">
          Note for yourself (optional)
          <input
            className={control}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Mr Dube, plumber"
            maxLength={200}
          />
        </label>
        {error ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="secondary" loading={busy} className="self-start">
          Make invite link
        </Button>
      </form>
      {made ? (
        <div className="flex flex-col gap-2 rounded-xl border-2 border-brand bg-brand-soft p-4">
          <p className="font-semibold">
            Send this invite link to the contractor now. It is not shown again.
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
    </section>
  );
}
