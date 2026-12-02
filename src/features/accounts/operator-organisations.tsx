"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/data/errors";
import {
  ORGANISATION_KIND_NAME,
  accountsApi,
  type AuditEntry,
  type OrganisationKind,
  type OrganisationSummary,
} from "./api";
import { control } from "./form";

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Try again.";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-ZA", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * Funder, contractor and reviewer organisations. The operator adds one, then
 * invites its administrator from the invite form below.
 */
export function OperatorOrganisations({
  organisations,
  onChange,
}: {
  organisations: OrganisationSummary[] | null;
  onChange: (next: OrganisationSummary[]) => void;
}) {
  const [kind, setKind] = useState<OrganisationKind>("funder");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) return setError("Type the organisation's name.");
    setBusy(true);
    setError(null);
    try {
      onChange(await accountsApi.addOrganisation({ kind, name }));
      setName("");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="organisations-title" className="flex flex-col gap-4">
      <h2
        id="organisations-title"
        className="text-[1.5rem] font-semibold tracking-[-0.02em]"
      >
        Organisations
      </h2>
      <p className="max-w-[680px] text-muted">
        A funder, a contracting firm or a reviewing body with more than one person. Add it
        here, then invite its administrator below. The administrator invites their own
        colleagues, and you approve each one. Belonging to an organisation never opens a
        repair: a person works on a repair only when they are seated on it.
      </p>
      <form
        onSubmit={submit}
        noValidate
        className="grid max-w-[760px] gap-4 rounded-[18px] border border-line bg-surface p-6 sm:grid-cols-[minmax(0,200px)_minmax(0,1fr)_auto] sm:items-end"
      >
        <label className="flex flex-col gap-1.5 font-medium">
          Kind
          <select
            className={control}
            value={kind}
            onChange={(e) => setKind(e.target.value as OrganisationKind)}
          >
            {(Object.keys(ORGANISATION_KIND_NAME) as OrganisationKind[]).map((k) => (
              <option key={k} value={k}>
                {ORGANISATION_KIND_NAME[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Name
          <input
            className={control}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            autoComplete="off"
          />
        </label>
        <Button type="submit" loading={busy}>
          Add organisation
        </Button>
        {error ? (
          <p role="alert" className="text-sm font-medium text-danger sm:col-span-3">
            {error}
          </p>
        ) : null}
      </form>
      {organisations === null ? (
        <p role="status" className="text-muted">
          Loading…
        </p>
      ) : organisations.length === 0 ? (
        <p className="text-muted">No organisations yet.</p>
      ) : (
        <ul className="border-t border-line" data-testid="organisation-list">
          {organisations.map((org) => (
            <li
              key={org.id}
              className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1 border-b border-line px-1 py-3"
            >
              <span className="font-semibold">{org.name}</span>
              <span className="text-sm text-muted">
                {ORGANISATION_KIND_NAME[org.kind]}.{" "}
                {org.members === 0
                  ? "Nobody yet"
                  : `${org.members} ${org.members === 1 ? "person" : "people"}`}
                {org.members > 0 && org.admins === 0 ? ", no administrator" : ""}.
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const ACTION_NAME: Record<string, string> = {
  invite_made: "Invite made",
  invite_cancelled: "Invite cancelled",
  account_approved: "Account approved",
  account_suspended: "Account suspended",
  account_restored: "Account restored",
  reset_link_made: "Reset link made",
  sessions_revoked: "Signed out everywhere",
  school_added: "School added",
  organisation_added: "Organisation added",
  reviewer_assigned: "Reviewer assigned",
  objection_decided: "Objection decided",
  funding_cancelled: "Funding cancelled",
};

/** What operators and administrators did, newest first. It cannot be edited. */
export function OperatorActivity({ version }: { version: number }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let live = true;
    accountsApi
      .audit()
      .then((next) => {
        if (live) setEntries(next);
      })
      .catch((caught: unknown) => {
        if (live) setError(messageOf(caught));
      });
    return () => {
      live = false;
    };
  }, [version]);

  const shown = entries ? (all ? entries : entries.slice(0, 15)) : null;

  return (
    <section aria-labelledby="activity-title" className="flex flex-col gap-4">
      <h2 id="activity-title" className="text-[1.5rem] font-semibold tracking-[-0.02em]">
        Activity
      </h2>
      <p className="max-w-[680px] text-muted">
        What operators and administrators did, newest first. This record cannot be
        changed. It never holds a password or a link.
      </p>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      {shown === null && !error ? (
        <p role="status" className="text-muted">
          Loading…
        </p>
      ) : null}
      {shown && shown.length > 0 ? (
        <ul className="border-t border-line" data-testid="activity-list">
          {shown.map((entry) => (
            <li
              key={entry.id}
              className="grid gap-x-5 gap-y-1 border-b border-line px-1 py-3 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)_auto]"
            >
              <span className="font-semibold">
                {ACTION_NAME[entry.action] ?? entry.action}
              </span>
              <span>
                {entry.summary} <span className="text-sm text-muted">By {entry.by}.</span>
              </span>
              <span className="text-sm text-muted">{when(entry.at)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {entries && entries.length > 15 && !all ? (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => setAll(true)}
        >
          Show all {entries.length}
        </Button>
      ) : null}
    </section>
  );
}
