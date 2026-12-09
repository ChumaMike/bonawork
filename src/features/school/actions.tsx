"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { CopyButton } from "@/components/ui/copy-button";
import { formatDay } from "@/features/accounts/api";
import { control } from "@/features/accounts/form";
import { REPAIR_CATEGORIES, repairsApi } from "@/features/repairs/api";
import { readData } from "@/features/schools/api";
import type { SchoolReport } from "@/server/reports/school-workspace";

type Done = () => void | Promise<void>;

/** Runs a form's send, and holds its busy and error state. */
function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(act: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await act();
      return true;
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Something went wrong. Try again.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

const Problem = ({ children }: { children: ReactNode }) =>
  children ? (
    <p role="alert" className="font-medium text-danger">
      {children}
    </p>
  ) : null;

/** The school says the job is finished. Only then can the reviewer sign Check 2. */
export function ConfirmFinished({
  report,
  onDone,
}: {
  report: SchoolReport;
  onDone: Done;
}) {
  const [note, setNote] = useState("");
  const send = useSend();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!note.trim()) return send.setError("Say in a sentence what was done.");
    if (await send.run(() => repairsApi.confirmFinished(report.id, note))) await onDone();
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-3 rounded-xl border-2 border-brand p-4"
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
        The independent reviewer still checks the repair after this. If the work is not
        right, do not confirm.
      </p>
      <Problem>{send.error}</Problem>
      <Button type="submit" loading={send.busy} className="self-start">
        Confirm the job is finished
      </Button>
    </form>
  );
}

/** The school names the contractor, and can change them until money is locked. */
export function ContractorSeat({
  report,
  onDone,
}: {
  report: SchoolReport;
  onDone: Done;
}) {
  const [email, setEmail] = useState("");
  const [open, setOpen] = useState(false);
  const send = useSend();
  const canChange = report.stage === "needs_prices" || report.stage === "needs_funder";
  const named = report.seats.contractor;
  if (!canChange && !named) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.trim()) return send.setError("Type the contractor's email address.");
    if (await send.run(() => repairsApi.nameContractor(report.id, email))) {
      setEmail("");
      setOpen(false);
      await onDone();
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="flex flex-wrap items-center gap-x-3">
        {named ? `Contractor: ${named}.` : "No contractor named yet."}
        {canChange ? (
          <Button
            variant="quiet"
            size="sm"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {named ? "Change" : "Name the contractor"}
          </Button>
        ) : null}
      </p>
      {open && canChange ? (
        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 font-medium">
            The email on the contractor&apos;s BonaWork account
            <input
              className={control}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="off"
            />
          </label>
          <Problem>{send.error}</Problem>
          <Button type="submit" size="sm" loading={send.busy} className="self-start">
            Save
          </Button>
        </form>
      ) : null}
    </div>
  );
}

export function OpenRepair({ schoolId, onDone }: { schoolId: string; onDone: Done }) {
  const empty = { title: "", category: "", description: "", location: "" };
  const [form, setForm] = useState(empty);
  const [opened, setOpened] = useState<string | null>(null);
  const send = useSend();
  const set = (part: Partial<typeof empty>) => setForm((now) => ({ ...now, ...part }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (form.title.trim().length < 3)
      return send.setError("Say in a few words what is broken.");
    if (!form.category) return send.setError("Choose what kind of problem it is.");
    if (!form.description.trim()) return send.setError("Describe the problem.");
    setOpened(null);
    const ok = await send.run(async () => {
      const made = await repairsApi.open({ schoolId, ...form });
      setOpened(made.reference);
    });
    if (ok) {
      setForm(empty);
      await onDone();
    }
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5"
    >
      <h2 className="text-xl font-semibold tracking-[-0.02em]">Open a repair</h2>
      <p className="text-sm">
        This is for broken things. If someone is being hurt or is in danger,{" "}
        <Link href="/report" className="font-medium underline">
          see who to phone
        </Link>
        .
      </p>
      <label className="flex flex-col gap-1.5 font-medium">
        What is broken
        <input
          className={control}
          value={form.title}
          onChange={(e) => set({ title: e.target.value })}
          placeholder="Leaking toilets in the Grade 3 block"
          maxLength={140}
        />
      </label>
      <label className="flex flex-col gap-1.5 font-medium">
        Kind of problem
        <select
          className={control}
          value={form.category}
          onChange={(e) => set({ category: e.target.value })}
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
          value={form.description}
          onChange={(e) => set({ description: e.target.value })}
          maxLength={5000}
        />
      </label>
      <label className="flex flex-col gap-1.5 font-medium">
        Building or room (optional)
        <input
          className={control}
          value={form.location}
          onChange={(e) => set({ location: e.target.value })}
          placeholder="Block B"
          maxLength={200}
        />
      </label>
      <p className="text-sm text-muted">
        Do not name a child. BonaWork checks the wording before the public can read it.
        Use the same name for a building each time, so its history stays together.
      </p>
      <Problem>{send.error}</Problem>
      {opened ? (
        <p role="status" className="font-medium">
          Repair {opened} is open. Next, confirm the job and its prices.
        </p>
      ) : null}
      <Button type="submit" loading={send.busy} className="self-start">
        Open the repair
      </Button>
    </form>
  );
}

export function InviteContractor({ schoolId }: { schoolId?: string }) {
  const [who, setWho] = useState<"contractor" | "colleague">("contractor");
  const [note, setNote] = useState("");
  const [made, setMade] = useState<{ url: string; expiresAt: string } | null>(null);
  const send = useSend();
  async function submit(event: FormEvent) {
    event.preventDefault();
    setMade(null);
    const ok = await send.run(async () =>
      setMade(
        who === "colleague" && schoolId
          ? await repairsApi.inviteColleague(schoolId, note)
          : await repairsApi.inviteContractor(note),
      ),
    );
    if (ok) setNote("");
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5"
    >
      <h2 className="text-xl font-semibold tracking-[-0.02em]">Invite someone</h2>
      {schoolId ? (
        <fieldset className="m-0 flex flex-wrap gap-x-5 border-0 p-0">
          <legend className="mb-1 font-medium">Who?</legend>
          {(
            [
              ["contractor", "A contractor"],
              ["colleague", "A colleague at this school"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name="invite-who"
                checked={who === value}
                onChange={() => setWho(value)}
                className="size-5 accent-[var(--color-brand)]"
              />
              {label}
            </label>
          ))}
        </fieldset>
      ) : null}
      <p className="text-muted">
        {who === "colleague"
          ? "They can do everything you can for this school, once BonaWork approves their account. Make a link and send it to them yourself."
          : "A contractor needs a BonaWork account before you can name them on a repair. Make a link and send it to them yourself by WhatsApp or email."}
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
      <Problem>{send.error}</Problem>
      <Button
        type="submit"
        variant="secondary"
        loading={send.busy}
        className="self-start"
      >
        Make invite link
      </Button>
      {made ? (
        <div className="flex flex-col gap-2 rounded-xl border-2 border-brand bg-brand-soft p-4">
          <p className="font-semibold">Send this link now. It is not shown again.</p>
          <p className="font-mono text-sm break-all">{made.url}</p>
          <div className="flex flex-wrap items-center gap-3">
            <CopyButton value={made.url} label="invite link" className="bg-surface" />
            <span className="text-sm text-muted">
              Works once. Ends {formatDay(made.expiresAt)}.
            </span>
          </div>
        </div>
      ) : null}
    </form>
  );
}

/** A new report: start the repair, or decline it with a reason. */
export function AnswerReport({
  report,
  onStarted,
  onDone,
}: {
  report: SchoolReport;
  onStarted: () => void;
  onDone: Done;
}) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const send = useSend();
  const call = (step: "assessment" | "decline", body: object) =>
    postStep(report.id, step, body);

  async function start() {
    const ok = await send.run(() =>
      call("assessment", { note: "The school started a repair from this report." }),
    );
    if (ok) onStarted();
  }
  async function decline() {
    if (!reason.trim()) return send.setError("Say why, so the reporter knows.");
    if (await send.run(() => call("decline", { reason: reason.trim() }))) await onDone();
  }
  return (
    <div className="flex flex-col gap-3">
      {declining ? (
        <>
          <label className="flex flex-col gap-1.5 font-medium">
            Why the school will not repair this
            <textarea
              className={cn(control, "min-h-20 py-3")}
              value={reason}
              maxLength={2000}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <p className="text-sm text-muted">
            The report stays on record as declined by the school.
          </p>
        </>
      ) : null}
      <Problem>{send.error}</Problem>
      <div className="flex flex-wrap gap-3">
        {declining ? (
          <>
            <Button loading={send.busy} onClick={decline}>
              Decline the report
            </Button>
            <Button
              variant="quiet"
              disabled={send.busy}
              onClick={() => setDeclining(false)}
            >
              Back
            </Button>
          </>
        ) : (
          <>
            <Button loading={send.busy} onClick={start}>
              Start a repair
            </Button>
            <Button
              variant="secondary"
              disabled={send.busy}
              onClick={() => setDeclining(true)}
            >
              Decline
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

async function postStep(id: string, step: string, body: object): Promise<void> {
  await readData(
    await fetch(`/api/issues/${encodeURIComponent(id)}/${step}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}
