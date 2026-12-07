"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { LoadError, Loading } from "@/components/ui/page";
import { useQuery } from "@/data/use-query";
import { formatDay } from "@/features/accounts/api";
import {
  WORK_TEXT,
  messageOf,
  paymentText,
  rand,
  repairsApi,
  reportHref,
} from "@/features/repairs/api";

/** `/fund/summary`: every repair this funder committed to, to print or download. */
export function FunderSummaryScreen() {
  const query = useQuery("funder-summary", () =>
    repairsApi.summary().then(
      (summary) => ({ summary, refused: null }),
      (error: unknown) => ({ summary: null, refused: messageOf(error) }),
    ),
  );
  if (query.error) return <LoadError onRetry={query.reload} />;
  if (!query.data) return <Loading />;
  const { summary, refused } = query.data;
  if (!summary) {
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
  const { repairs } = summary;
  const total = repairs.reduce((sum, r) => sum + r.totalCents, 0);
  const verified = repairs.filter((r) => r.verified).length;
  return (
    <div className="page-wrap flex max-w-[860px] flex-col gap-8 py-10 print:py-0">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">
          My funding summary
        </h1>
        <p className="text-muted">
          {repairs.length === 0
            ? "You have not committed to a repair yet."
            : `${repairs.length} ${repairs.length === 1 ? "repair" : "repairs"}, ${rand(total)} in all. ${verified} independently verified. Made on ${formatDay(summary.madeAt)}.`}
        </p>
        {repairs.length > 0 ? (
          <div className="no-print flex flex-wrap items-center gap-4">
            <Button onClick={() => window.print()}>Print or save as PDF</Button>
            <a
              href="/api/repairs/summary?format=csv"
              download
              className="inline-flex min-h-11 items-center font-semibold text-brand-strong underline"
            >
              Download as a spreadsheet (CSV)
            </a>
          </div>
        ) : null}
      </header>
      <ul className="border-t border-line empty:border-0">
        {repairs.map((r) => (
          <li
            key={r.id}
            className="flex break-inside-avoid flex-col gap-1 border-b border-line py-4"
          >
            <Link
              href={reportHref(r.id)}
              className="inline-flex min-h-11 items-center self-start font-semibold text-brand-strong underline"
            >
              {r.title}, {r.school}
            </Link>
            <span className="text-sm text-muted">
              {r.reference}.{" "}
              {r.verified ? "Independently verified." : "Not verified yet."}
            </span>
            {r.checks.map((c) => (
              <span key={c.check} className="text-sm">
                Check {c.check}:{" "}
                {c.amountCents === null ? "" : `${rand(c.amountCents)}. `}
                {c.work ? `${WORK_TEXT[c.work]}. ` : ""}
                {paymentText(c)}.
              </span>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
