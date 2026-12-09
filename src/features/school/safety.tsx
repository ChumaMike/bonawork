"use client";

import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { formatDay } from "@/features/accounts/api";
import { SafetyNumbers } from "@/features/report/safety-notice";
import { readData } from "@/features/schools/api";
import type { SchoolSafetyConcern } from "@/server/reports/school-workspace";
import { Photos } from "./photos";
import { SAFETY_SERVICE_NAME } from "./status";

const phonedText = ({ phoned }: SchoolSafetyConcern) =>
  phoned
    ? `BonaWork phoned ${SAFETY_SERVICE_NAME[phoned.service]} on ${formatDay(phoned.phonedAt)}.`
    : "BonaWork has not recorded a call yet.";

/** Reports about a person, apart from the repairs. The list never shows their words. */
export function SafetyList({ concerns }: { concerns: SchoolSafetyConcern[] }) {
  if (concerns.length === 0) return null;
  return (
    <section
      aria-labelledby="safety-title"
      data-testid="safety-concerns"
      className="rounded-2xl border-2 border-danger bg-surface p-5"
    >
      <h2 id="safety-title" className="text-xl font-semibold tracking-[-0.02em]">
        Safety concerns
      </h2>
      <p className="text-muted">These reports are about a person, not a repair.</p>
      <ul>
        {concerns.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 pt-4">
            <span className="min-w-0 flex-1 basis-60">
              <span className="block font-semibold">
                {c.reference} · {formatDay(c.createdAt)}
              </span>
              <span className="text-sm text-muted">{phonedText(c)}</span>
            </span>
            <ButtonLink href={`/school/reports/${c.id}`} size="sm">
              See what to do
            </ButtonLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SafetyDetails({ concern }: { concern: SchoolSafetyConcern }) {
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-[-0.04em]">Safety concern</h1>
        <p className="text-muted">
          {concern.reference} · {formatDay(concern.createdAt)}
        </p>
      </header>
      <section className="flex flex-col gap-3 rounded-2xl border-2 border-danger bg-surface p-5">
        <h2 className="text-xl font-semibold">What to do now</h2>
        <ol className="flex list-decimal flex-col gap-2 pl-5">
          <li>If someone is in danger now, phone the police on 10111.</li>
          <li>
            If it may be a sexual offence against a child, tell the police now: the law
            requires it. Otherwise phone the police or a social worker today, even if you
            are not sure. Do not wait for BonaWork.
          </li>
          <li>Do not question the child or the person named. Leave that to them.</li>
          <li>Show this report only to the police or the social worker.</li>
        </ol>
        <SafetyNumbers />
        <p className="font-medium">{phonedText(concern)}</p>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">What the report says</h2>
        <p className="font-semibold break-words">{concern.title}</p>
        <p className="break-words whitespace-pre-line">{concern.description}</p>
        {concern.location ? (
          <p className="break-words">Place: {concern.location}</p>
        ) : null}
      </section>
      <Photos photos={concern.photos} />
      <p className="text-sm text-muted">
        The public, funders and contractors cannot read this report. If it is about
        something broken after all, ask your BonaWork operator to put it back.
      </p>
    </>
  );
}

/** Moves a report out of the repairs. Asks once more, because only an operator can undo it. */
export function MarkSafety({
  reportId,
  onDone,
}: {
  reportId: string;
  onDone: () => void;
}) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function mark() {
    setBusy(true);
    setError(null);
    try {
      await fetch("/api/schools/workspace/safety", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reportId }),
      }).then((r) => readData<unknown>(r));
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "It was not saved. Try again.");
    }
    setBusy(false);
  }

  if (!sure) {
    return (
      <Button variant="secondary" className="self-start" onClick={() => setSure(true)}>
        This is about a person&apos;s safety
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-xl border-2 border-danger p-4">
      <p>
        Use this when someone is being hurt or is in danger. The report leaves your
        repairs and the public pages, and BonaWork is told. Only BonaWork can put it back.
      </p>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button loading={busy} onClick={mark}>
          Move it to safety concerns
        </Button>
        <Button variant="quiet" disabled={busy} onClick={() => setSure(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
