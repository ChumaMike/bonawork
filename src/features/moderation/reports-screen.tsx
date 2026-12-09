"use client";

import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { useQuery } from "@/data/use-query";
import { formatDay } from "@/features/accounts/api";
import { control } from "@/features/accounts/form";
import { OperatorGate, OperatorHeading } from "@/features/accounts/operator-screen";
import { useMessages } from "@/i18n";
import { SafetyCallForm } from "./safety-call";
import {
  REASONS,
  decide,
  loadReports,
  type ModerationDecision,
  type ModerationItem,
  type Reason,
  type View,
} from "./api";

/** `/operator/reports`: decide what the public may read of each report. */
export function OperatorReportsPage() {
  return (
    <OperatorGate>
      <Reports />
    </OperatorGate>
  );
}

function Reports() {
  const [view, setView] = useState<View>("waiting");
  const [page, setPage] = useState(0);
  const query = useQuery(`moderation:${view}:${page}`, () => loadReports(view, page));

  return (
    <div className="page-wrap flex flex-col gap-8 py-10 sm:py-14">
      <OperatorHeading
        title="Reports to check"
        lead="The school reads new reports in full. The public reads only the words you approve. Take out names and anything that points to one child."
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Which reports">
        {(["waiting", "safety", "decided"] as const).map((v) => (
          <Button
            key={v}
            size="sm"
            variant={view === v ? "primary" : "secondary"}
            aria-pressed={view === v}
            onClick={() => {
              setView(v);
              setPage(0);
            }}
          >
            {v === "decided"
              ? "Decided"
              : v === "safety"
                ? `Safety${query.data ? ` (${query.data.safetyOpen})` : ""}`
                : `Waiting${query.data ? ` (${query.data.waiting})` : ""}`}
          </Button>
        ))}
      </div>
      {query.error ? (
        <p role="alert" className="flex flex-wrap items-center gap-3 text-danger">
          The reports did not load.
          <Button size="sm" variant="secondary" onClick={query.reload}>
            Try again
          </Button>
        </p>
      ) : !query.data ? (
        <p role="status" className="text-muted">
          Loading reports…
        </p>
      ) : query.data.items.length === 0 ? (
        <p>
          {view === "waiting"
            ? "No report is waiting on this page. New ones show here as they come in."
            : view === "safety"
              ? "No safety concerns."
              : "No decisions yet."}
        </p>
      ) : (
        <ul className="flex flex-col gap-5">
          {query.data.items.map((item) => (
            <li key={`${item.id}:${item.decision?.decidedAt ?? ""}`}>
              <ReportToCheck item={item} onDone={query.reload} />
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-3">
        {page > 0 ? (
          <Button variant="secondary" onClick={() => setPage(page - 1)}>
            Back
          </Button>
        ) : null}
        {query.data?.more ? (
          <Button variant="secondary" onClick={() => setPage(page + 1)}>
            Next page
          </Button>
        ) : null}
      </div>
      <ButtonLink href="/schools/import" variant="secondary" className="self-start">
        Import schools from a list
      </ButtonLink>
    </div>
  );
}

function ReportToCheck({ item, onDone }: { item: ModerationItem; onDone: () => void }) {
  const m = useMessages();
  const past = item.decision;
  const [open, setOpen] = useState(!past);
  const [title, setTitle] = useState(past?.publicTitle ?? item.title);
  const [description, setDescription] = useState(
    past?.publicDescription ?? item.description,
  );
  const [location, setLocation] = useState(past?.publicLocation ?? item.location);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState<Reason | "">("");
  const [note, setNote] = useState(past?.note ?? "");
  const safety = past?.reason === "safeguarding";
  const [hide, setHide] = useState(safety ? past.hiddenFromSchool : true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const edited =
    title !== item.title ||
    description !== item.description ||
    location !== item.location;

  async function save(decision: ModerationDecision) {
    setBusy(true);
    setError(null);
    try {
      await decide(item.id, decision);
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "It was not saved. Try again.");
    }
    setBusy(false);
  }

  function approve() {
    if (title.trim().length < 3 || !description.trim()) {
      return setError("The title and the description need words.");
    }
    void save({
      decision: "approve",
      title: title.trim(),
      description: description.trim(),
      location: location.trim(),
    });
  }

  function decline() {
    if (!reason) return setError("Choose a reason.");
    void save({
      decision: "decline",
      reason,
      note,
      ...(reason === "safeguarding" ? { hideFromSchool: hide } : {}),
    });
  }

  return (
    <article
      data-testid="report-to-check"
      className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5"
    >
      <header>
        <h2 className="text-lg font-semibold">{item.school}</h2>
        <p className="text-sm text-muted">
          {m.category[item.category]} · {item.reference} · {formatDay(item.createdAt)}
        </p>
      </header>
      {past ? (
        <p className="font-medium">
          {past.state === "approved"
            ? `Public${past.edited ? ", with edited words" : ""}.`
            : safety
              ? `Safety concern. ${past.hiddenFromSchool ? "The school cannot read it." : "The school can read it."}`
              : `Not public. ${REASONS.find(([id]) => id === past.reason)?.[1] ?? ""}.`}
          {past.note ? ` Note: ${past.note}` : ""}
        </p>
      ) : null}
      <div>
        <h3 className="text-sm text-muted">As it was sent (private)</h3>
        <p className="font-semibold break-words">{item.title}</p>
        <p className="break-words whitespace-pre-line">{item.description}</p>
        {item.location ? <p className="break-words">Place: {item.location}</p> : null}
      </div>
      {safety ? <SafetyCallForm item={item} onDone={onDone} /> : null}
      {!open ? (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => setOpen(true)}
        >
          Change the decision
        </Button>
      ) : declining ? (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 font-medium">
            Why it will not be public
            <select
              className={control}
              value={reason}
              onChange={(e) => setReason(e.target.value as Reason | "")}
            >
              <option value="">Choose one</option>
              {REASONS.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {reason === "safeguarding" ? (
            <div className="flex flex-col gap-2 rounded-xl border-2 border-danger p-3">
              <p>
                The app does not pass this to anyone. If it may be a sexual offence
                against a child, the law says you must tell the police now: phone 10111.
                Otherwise phone the police or a social worker today. Then record the call
                under Safety.
              </p>
              <label className="flex min-h-11 items-center gap-3 font-medium">
                <input
                  type="checkbox"
                  checked={hide}
                  onChange={(e) => setHide(e.target.checked)}
                  className="size-5 accent-[var(--color-brand)]"
                />
                Hide it from the school
              </label>
              <p className="text-sm text-muted">
                Keep this ticked if it may be about someone who works there. The school
                may already have read it.
              </p>
            </div>
          ) : null}
          <label className="flex flex-col gap-1.5 font-medium">
            Note for operators (optional)
            <textarea
              className={cn(control, "min-h-20 py-3")}
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-3">
            <Button loading={busy} onClick={decline}>
              Keep it private
            </Button>
            <Button variant="quiet" disabled={busy} onClick={() => setDeclining(false)}>
              Back
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <h3 className="font-semibold">What the public will read</h3>
          <label className="flex flex-col gap-1.5 font-medium">
            Title
            <input
              className={control}
              value={title}
              maxLength={140}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 font-medium">
            Description
            <textarea
              className={cn(control, "min-h-28 py-3 leading-relaxed")}
              value={description}
              maxLength={5000}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 font-medium">
            Place
            <input
              className={control}
              value={location}
              maxLength={200}
              onChange={(e) => setLocation(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-3">
            <Button loading={busy} onClick={approve}>
              {edited ? "Approve the edited words" : "Approve as it is"}
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setDeclining(true)}
            >
              Do not publish
            </Button>
          </div>
        </div>
      )}
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
    </article>
  );
}
