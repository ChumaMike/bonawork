"use client";

import { useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { LoadError, Loading } from "@/components/ui/page";
import { useQuery } from "@/data/use-query";
import { formatDay } from "@/features/accounts/api";
import { fileUrl, formatWhen } from "@/features/evidence/upload";
import {
  WORK_TEXT,
  messageOf,
  paymentText,
  rand,
  repairsApi,
  type RepairReport,
} from "./api";

const STATUS: Record<RepairReport["status"], string> = {
  submitted: "Reported",
  acknowledged: "The school has taken it on",
  in_progress: "Work is under way",
  repair_claimed: "The school says it is finished. Not independently verified yet",
  verified: "Independently verified",
  rejected: "Declined by the school",
  disputed: "The reviewer did not verify it",
};
const ROLE = {
  funder: "Funder",
  contractor: "Contractor",
  reviewer: "Reviewer",
} as const;

const heading = "text-xl font-semibold tracking-[-0.02em]";

/** `/fund/report/:id`: one repair on paper, for the people on it. */
export function RepairReportScreen() {
  const { id } = useParams<{ id: string }>();
  // A refusal is an answer to show, not a failed load.
  const query = useQuery(`report:${id}`, () =>
    repairsApi.report(id).then(
      (report) => ({ report, refused: null }),
      (error: unknown) => ({ report: null, refused: messageOf(error) }),
    ),
  );
  if (query.error) return <LoadError onRetry={query.reload} />;
  if (!query.data) return <Loading />;
  const { report, refused } = query.data;
  if (!report) {
    return (
      <div className="page-wrap flex flex-col items-start gap-4 py-12">
        <p role="alert" className="font-medium text-danger">
          {refused}
        </p>
        <Button variant="secondary" onClick={query.reload}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <article className="page-wrap flex max-w-[860px] flex-col gap-8 py-10 print:py-0">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">
          {report.title}
        </h1>
        <p className="text-muted">
          {report.school}, {report.town}. {report.reference}. Reported{" "}
          {formatDay(report.reportedAt)}.
        </p>
        <p className="font-semibold">{STATUS[report.status]}.</p>
        {report.description ? <p>{report.description}</p> : null}
        <Button className="no-print self-start" onClick={() => window.print()}>
          Print or save as PDF
        </Button>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className={heading}>Price</h2>
        {report.price ? (
          <>
            <p>
              {rand(report.price.totalCents)},{" "}
              {report.price.quoteVersion
                ? `from the contractor's quote ${report.price.quoteVersion}, accepted`
                : "confirmed"}{" "}
              by the school on {formatDay(report.price.confirmedAt)}.
            </p>
            <ul className="border-t border-line text-sm">
              {report.price.lines.map((line, i) => (
                <li
                  key={i}
                  className="flex justify-between gap-4 border-b border-line py-2"
                >
                  <span className="min-w-0 break-words">
                    {line.quantity} x {line.description}
                  </span>
                  <span className="tabular-nums">
                    {rand(line.quantity * line.unitPriceCents)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-muted">No price confirmed yet.</p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={heading}>Checks</h2>
        <ul className="border-t border-line">
          {report.checks.map((c) => (
            <li key={c.check} className="border-b border-line py-3">
              <span className="font-semibold">Check {c.check}</span>
              {c.amountCents === null ? "" : `, ${rand(c.amountCents)}`}.{" "}
              {c.work ? `${WORK_TEXT[c.work]}.` : "Not started."}{" "}
              {c.payment || c.settled ? `${paymentText(c)}.` : ""}
            </li>
          ))}
        </ul>
        <p className="text-sm">
          {report.people.length === 0
            ? "Nobody is on this repair yet."
            : `${report.people.map((p) => `${ROLE[p.role]}: ${p.label}`).join(". ")}.`}{" "}
          {report.objections === 0
            ? "The school has not objected."
            : `The school objected ${report.objections === 1 ? "once" : `${report.objections} times`}.`}
        </p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={heading}>What happened</h2>
        {report.steps.length === 0 ? (
          <p className="text-muted">No steps recorded yet.</p>
        ) : (
          <ol className="border-t border-line text-sm">
            {report.steps.map((s, i) => (
              <li
                key={i}
                className="grid gap-x-4 border-b border-line py-2 sm:grid-cols-[180px_minmax(0,1fr)]"
              >
                <span className="text-muted">{formatWhen(s.at)}</span>
                <span>
                  {s.check ? `Check ${s.check}: ` : ""}
                  {s.text}
                  {s.by ? ` (${s.by})` : ""}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {report.photos.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className={heading}>Photos</h2>
          <p className="no-print text-sm text-muted">
            These photos are private to the people on this repair. Think before you share
            a copy.
          </p>
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {report.photos.map((p) => (
              <li key={p.id} className="flex break-inside-avoid flex-col gap-1 text-sm">
                {/* eslint-disable-next-line @next/next/no-img-element -- private, checked on each read */}
                <img
                  src={fileUrl(p.id)}
                  alt={`Check ${p.check}, ${p.kind}`}
                  className="aspect-[4/3] w-full rounded-xl border border-line object-cover"
                />
                Check {p.check}, {p.kind}, {formatDay(p.addedAt)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-2 text-sm">
        <h2 className={heading}>How to check this report</h2>
        <p>
          Open BonaWork&apos;s verify page and search for {report.reference}. The
          fingerprint there must match this one.
        </p>
        <p className="font-mono text-xs break-all">{report.verify.fingerprint}</p>
        {report.verify.escrowAddress ? (
          <p className="font-mono text-xs break-all">
            Test money record: {report.verify.escrowAddress}
          </p>
        ) : null}
        <p className="text-muted">Made on {formatWhen(report.madeAt)}.</p>
      </section>
    </article>
  );
}
