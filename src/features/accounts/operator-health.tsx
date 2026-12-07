"use client";

import Link from "next/link";
import { useState } from "react";
import { LoadError, Loading } from "@/components/ui/page";
import { useQuery } from "@/data/use-query";
import { formatWhen } from "@/features/evidence/upload";
import { read } from "@/features/repairs/api";
import type { EmailLog } from "@/server/operator/email";
import { Pager } from "./operator-paging";
import { OperatorGate, OperatorHeading } from "./operator-screen";

/** What `/api/health` answers. Tab 1's parts are missing until its branch joins. */
type Health = {
  status: string;
  database?: string;
  evidencePermanent?: boolean;
  email?: string;
  jobs?: Record<string, "ok" | "late" | "never_run">;
  attention?: string[];
};

const EMAIL: Record<string, string> = {
  incomplete: "Not set up fully, so emails do not go out",
  off: "Off",
};
const JOB = { ok: "Running on time", late: "Late", never_run: "Has never run" } as const;
const SENT: Record<string, string> = {
  pending: "Waiting to go out",
  sending: "Going out",
  sent: "Handed to the email service",
  recorded: "Recorded only, not sent",
  failed: "Did not go out",
  uncertain: "May not have arrived",
  cancelled: "Cancelled",
};
const KIND: Record<string, string> = {
  turn: "Your turn",
  invite: "Invite",
  reset: "Password reset",
};

/** `/operator/health`: what is working, and whether emails went out. */
export function OperatorHealthPage() {
  return (
    <OperatorGate>
      <div className="page-wrap flex flex-col gap-12 py-10 sm:py-14">
        <OperatorHeading
          title="Email and system"
          lead="Whether the parts BonaWork depends on are working, and what happened to each email."
        />
        <System />
        <Emails />
        <Link
          href="/privacy/requests"
          className="inline-flex min-h-11 items-center self-start font-semibold text-brand-strong underline"
        >
          Privacy requests
        </Link>
      </div>
    </OperatorGate>
  );
}

function System() {
  const query = useQuery("health", () =>
    // A 503 still says what is wrong.
    fetch("/api/health").then((r) => r.json() as Promise<Health>),
  );
  if (query.error) return <LoadError onRetry={query.reload} />;
  if (!query.data) return <Loading />;
  const h = query.data;
  const rows: [string, string][] = [
    [
      "Site and database",
      h.status === "ok" ? "Working" : "The database is not answering",
    ],
  ];
  if (h.evidencePermanent !== undefined)
    rows.push([
      "Photos and files",
      h.evidencePermanent ? "Kept" : "Not in permanent storage, so files can be lost",
    ]);
  if (h.email) rows.push(["Email", EMAIL[h.email] ?? h.email]);
  for (const [name, state] of Object.entries(h.jobs ?? {}))
    rows.push([`Background job: ${name}`, JOB[state] ?? state]);
  return (
    <section aria-labelledby="system-title" className="flex flex-col gap-3">
      <h2 id="system-title" className="text-xl font-semibold tracking-[-0.02em]">
        System
      </h2>
      {h.attention?.length ? (
        <p role="alert" className="font-semibold text-danger">
          Needs someone to look: {h.attention.join(", ")}.
        </p>
      ) : null}
      <dl className="border-t border-line">
        {rows.map(([name, value]) => (
          <div
            key={name}
            className="flex flex-wrap justify-between gap-x-5 gap-y-1 border-b border-line py-3"
          >
            <dt className="font-semibold">{name}</dt>
            <dd className="text-muted">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Emails() {
  const [offset, setOffset] = useState(0);
  const query = useQuery(`emails:${offset}`, () =>
    fetch(`/api/operator/health?offset=${offset}`, { credentials: "same-origin" }).then(
      (r) => read<{ email: EmailLog | null }>(r),
    ),
  );
  const log = query.data?.email;
  return (
    <section aria-labelledby="email-title" className="flex flex-col gap-3">
      <h2 id="email-title" className="text-xl font-semibold tracking-[-0.02em]">
        Emails
      </h2>
      {query.error ? (
        <LoadError onRetry={query.reload} />
      ) : !query.data ? (
        <Loading />
      ) : !log ? (
        <p className="text-muted">Email is not part of this version yet.</p>
      ) : log.total === 0 ? (
        <p className="text-muted">No emails yet.</p>
      ) : (
        <>
          <p className="text-muted">
            {log.undelivered === 0
              ? "No email has failed."
              : `${log.undelivered} did not go out or may not have arrived. Tell those people another way.`}
          </p>
          <ul className="border-t border-line">
            {log.entries.map((e) => (
              <li
                key={e.id}
                className="flex flex-wrap justify-between gap-x-5 gap-y-1 border-b border-line py-3 text-sm"
              >
                <span className="min-w-0 break-all">
                  <span className="font-semibold">{KIND[e.kind] ?? e.kind}</span> to{" "}
                  {e.to}
                </span>
                <span className="text-muted">
                  {SENT[e.status] ?? e.status}
                  {e.error ? ` (${e.error})` : ""}, {formatWhen(e.at)}
                </span>
              </li>
            ))}
          </ul>
          <Pager offset={offset} total={log.total} onMove={setOffset} />
        </>
      )}
    </section>
  );
}
