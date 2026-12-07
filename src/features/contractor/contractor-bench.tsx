"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { QuotePanel } from "@/features/quotes/quote-panel";
import { CheckLines } from "@/features/repairs/check-lines";
import { WorkBench, type Group } from "@/features/repairs/work-bench";
import type { WorkRepair } from "@/features/repairs/api";

const OVER = ["finished", "refunded", "closed", "ended"];
const beforeFunding = (r: WorkRepair) =>
  r.stage === "needs_prices" || r.stage === "needs_funder";
/** Nothing sent yet, or the school asked for changes. */
const quoteIsMine = (r: WorkRepair) =>
  r.quote?.status === "changes_asked" || (r.stage === "needs_prices" && !r.quote);

const GROUPS: Group[] = [
  { id: "your-move", title: "Waiting for you", has: (r) => r.yourMove },
  {
    id: "quotes",
    title: "Quotes to send",
    has: (r) => beforeFunding(r) && quoteIsMine(r),
  },
  {
    id: "other-repairs",
    title: "Waiting for someone else",
    has: (r) => !OVER.includes(r.stage),
  },
  { id: "done", title: "Over", has: () => true },
];

export function ContractorBench() {
  return (
    <WorkBench
      kind="contractor"
      title="My jobs"
      lead="Repairs a school has named you on. Send your quote, then ask for each check when that part of the work is ready."
      empty="No jobs yet. A repair shows here when a school names you as its contractor."
      groups={GROUPS}
    >
      {(repair, reload) => (
        <>
          {repair.checks ? <CheckLines checks={repair.checks} kind="contractor" /> : null}
          {repair.stage === "closed" ? null : <Quote repair={repair} onChange={reload} />}
        </>
      )}
    </WorkBench>
  );
}

const QUOTE_TEXT = {
  sent: "Waiting for the school to answer.",
  changes_asked: "The school asked for changes.",
  accepted: "The school accepted it.",
  replaced: "Replaced by a newer one.",
} as const;

/** Opened on demand, so a long list costs one request on a weak signal. */
function Quote({
  repair,
  onChange,
}: {
  repair: WorkRepair;
  onChange: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const { quote } = repair;
  if (!quote && !beforeFunding(repair)) return null;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        {quote
          ? `Your quote ${quote.version}: ${QUOTE_TEXT[quote.status]}`
          : "You have not sent a quote for this job."}
        {quote?.status === "changes_asked" && quote.reason ? ` “${quote.reason}”` : ""}
      </p>
      <Button
        size="sm"
        variant="secondary"
        className="self-start"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? "Close the quote" : quote ? "Open the quote" : "Write a quote"}
      </Button>
      {open ? <QuotePanel repairId={repair.id} onChange={onChange} /> : null}
    </div>
  );
}
