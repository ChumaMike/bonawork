"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/features/accounts/api";
import { control } from "@/features/accounts/form";
import { EvidenceFor, useCaseEvidence } from "@/features/evidence/case-evidence";
import { fileUrl } from "@/features/evidence/upload";
import {
  messageOf,
  rand,
  repairsApi,
  type QuoteView,
  type RepairQuotes,
} from "@/features/repairs/api";

/**
 * A repair's contractor quotes. The named contractor writes and sends one; the
 * school accepts it or asks for changes; everyone else on the repair reads
 * what the server lets them.
 */
export function QuotePanel({
  repairId,
  onChange,
}: {
  repairId: string;
  onChange?: () => Promise<void> | void;
}) {
  const [data, setData] = useState<RepairQuotes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    repairsApi
      .quotes(repairId)
      .then((next) => {
        if (!live) return;
        setData(next);
        setError(null);
      })
      .catch((caught: unknown) => {
        if (live) setError(messageOf(caught));
      });
    return () => {
      live = false;
    };
  }, [repairId, attempt]);

  async function changed(next: RepairQuotes) {
    setData(next);
    await onChange?.();
  }

  if (!data) {
    return error ? (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="font-medium text-danger">{error}</p>
        <Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    ) : (
      <p role="status" className="text-muted">
        Loading the quotes…
      </p>
    );
  }
  const [latest, ...older] = data.quotes;
  return (
    <section
      aria-label="Contractor quotes"
      className="flex flex-col gap-4"
      data-testid="quotes"
    >
      {latest ? (
        <Quote quote={latest} />
      ) : data.can.send ? null : (
        <p className="text-muted">No quote to show yet.</p>
      )}
      {latest?.status === "sent" && data.can.decide ? (
        <Decide key={latest.id} repairId={repairId} quote={latest} onDone={changed} />
      ) : null}
      {data.can.send ? (
        <SendQuote
          key={latest?.id ?? "first"}
          repairId={repairId}
          latest={latest ?? null}
          onDone={changed}
        />
      ) : null}
      {data.closed ? (
        <p className="text-sm text-muted">
          A funder has committed to this repair, so its price cannot change.
        </p>
      ) : null}
      {older.length > 0 ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">
            Earlier quotes ({older.length})
          </summary>
          <div className="flex flex-col gap-4">
            {older.map((q) => (
              <Quote key={q.id} quote={q} />
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}

const STATUS: Record<QuoteView["status"], string> = {
  sent: "Waiting for the school to answer",
  changes_asked: "The school asked for changes",
  accepted: "Accepted by the school",
  replaced: "Replaced by a newer quote",
};

function Quote({ quote }: { quote: QuoteView }) {
  return (
    <article className="flex flex-col gap-3 rounded-xl border border-line p-4">
      <div>
        <p className="font-semibold">
          Quote {quote.version}: {rand(quote.totalCents)}
        </p>
        <p className="text-sm text-muted">
          {quote.by}, sent {formatDay(quote.sentAt)}. {STATUS[quote.status]}.
        </p>
      </div>
      {quote.reason ? (
        <p className="rounded-xl bg-sunken p-3 text-sm break-words">
          <span className="font-semibold">What must change: </span>
          {quote.reason}
        </p>
      ) : null}
      <ul className="border-t border-line text-sm">
        {quote.lines.map((line, i) => (
          <li key={i} className="flex justify-between gap-4 border-b border-line py-2">
            <span className="min-w-0 break-words">
              {line.quantity} x {line.description}
              <span className="text-muted">
                {" "}
                ({line.kind === "material" ? "materials" : "labour"})
              </span>
            </span>
            <span className="shrink-0 tabular-nums">
              {rand(line.quantity * line.unitPriceCents)}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm">
        Check 1 pays {rand(quote.checks[0])}. Check 2 pays {rand(quote.checks[1])}.
      </p>
      {quote.note ? <p className="text-sm break-words">{quote.note}</p> : null}
      {quote.evidenceId ? (
        <a
          href={fileUrl(quote.evidenceId)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-brand-strong underline"
        >
          Open the attached quotation
        </a>
      ) : null}
    </article>
  );
}

type Done = (next: RepairQuotes) => Promise<void>;

function Decide({
  repairId,
  quote,
  onDone,
}: {
  repairId: string;
  quote: QuoteView;
  onDone: Done;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState(["14", "28"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: Parameters<typeof repairsApi.decideQuote>[1]) {
    setBusy(true);
    setError(null);
    try {
      await onDone(await repairsApi.decideQuote(repairId, decision));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex max-w-[560px] flex-col gap-3">
      {asking ? (
        <label className="flex flex-col gap-1.5 font-medium">
          What must change?
          <textarea
            className={`${control} min-h-24 py-3`}
            maxLength={2000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      ) : (
        <>
          <p className="text-sm">
            Accepting makes this the repair&apos;s price, which funders will see. It can
            change only until a funder commits.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {["Days until Check 1 must pass", "Days until Check 2 must pass"].map(
              (label, i) => (
                <label key={label} className="flex flex-col gap-1.5 text-sm font-medium">
                  {label}
                  <input
                    className={control}
                    inputMode="numeric"
                    value={days[i]}
                    onChange={(e) =>
                      setDays(days.map((d, j) => (j === i ? e.target.value : d)))
                    }
                  />
                </label>
              ),
            )}
          </div>
        </>
      )}
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {asking ? (
          <Button
            loading={busy}
            disabled={reason.trim().length < 10}
            onClick={() =>
              void decide({ action: "ask_changes", quoteId: quote.id, reason })
            }
          >
            Send it back
          </Button>
        ) : (
          <Button
            loading={busy}
            onClick={() =>
              void decide({
                action: "accept",
                quoteId: quote.id,
                check1Days: Number(days[0]),
                check2Days: Number(days[1]),
              })
            }
          >
            Accept {rand(quote.totalCents)}
          </Button>
        )}
        <Button variant="secondary" disabled={busy} onClick={() => setAsking((v) => !v)}>
          {asking ? "Back" : "Ask for changes"}
        </Button>
      </div>
    </div>
  );
}

type Line = {
  description: string;
  quantity: string;
  price: string;
  kind: "material" | "service";
};
type Draft = { lines: Line[]; note: string };

const emptyLine = (kind: Line["kind"]): Line => ({
  description: "",
  quantity: "1",
  price: "",
  kind,
});
const draftKey = (repairId: string) => `bona:quote:${repairId}`;

/** A half-written quote survives a closed tab; the last one sent is the start of the next. */
function firstDraft(repairId: string, latest: QuoteView | null): Draft {
  try {
    const raw = window.localStorage.getItem(draftKey(repairId));
    if (raw) return JSON.parse(raw) as Draft;
  } catch {
    // Start again from the last quote.
  }
  if (!latest) return { lines: [emptyLine("material"), emptyLine("service")], note: "" };
  return {
    note: latest.note,
    lines: latest.lines.map((l) => ({
      description: l.description,
      quantity: String(l.quantity),
      price: String(l.unitPriceCents / 100),
      kind: l.kind === "material" ? "material" : "service",
    })),
  };
}

/** "1 250,50" and "1250.50" both mean R1 250.50. */
const cents = (text: string) =>
  Math.round(Number(text.replace(/[\sR]/g, "").replace(",", ".")) * 100);

const MAX_LINES = 12;

function SendQuote({
  repairId,
  latest,
  onDone,
}: {
  repairId: string;
  latest: QuoteView | null;
  onDone: Done;
}) {
  const [open, setOpen] = useState(latest === null || latest.status === "changes_asked");
  const [draft, setDraft] = useState(() => firstDraft(repairId, latest));
  const [evidenceId, setEvidenceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const files = useCaseEvidence(repairId);
  const quotations = (files.evidence?.items ?? []).filter(
    (f) => f.yours && f.document === "quotation",
  );

  function change(next: Draft) {
    setDraft(next);
    try {
      window.localStorage.setItem(draftKey(repairId), JSON.stringify(next));
    } catch {
      // The form still works; it just forgets on reload.
    }
  }
  const setLine = (index: number, part: Partial<Line>) =>
    change({
      ...draft,
      lines: draft.lines.map((l, i) => (i === index ? { ...l, ...part } : l)),
    });

  const total = draft.lines.reduce(
    (sum, l) => sum + (cents(l.price) || 0) * (Number(l.quantity) || 0),
    0,
  );

  async function submit() {
    const lines = draft.lines
      .filter((l) => l.description.trim() || l.price.trim())
      .map((l) => ({
        description: l.description.trim(),
        quantity: Number(l.quantity),
        unitPriceCents: cents(l.price),
        kind: l.kind,
      }));
    if (lines.length === 0) return setError("Add at least one line.");
    if (
      lines.some(
        (l) =>
          !l.description ||
          !Number.isInteger(l.quantity) ||
          l.quantity < 1 ||
          !(l.unitPriceCents > 0),
      )
    )
      return setError("Each line needs a description, a whole number and a price.");
    setBusy(true);
    setError(null);
    try {
      const next = await repairsApi.sendQuote(repairId, {
        lines,
        note: draft.note,
        evidenceId: evidenceId || null,
      });
      try {
        window.localStorage.removeItem(draftKey(repairId));
      } catch {
        // Nothing to clear.
      }
      await onDone(next);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button
        size="sm"
        variant="secondary"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        Send a new version
      </Button>
    );
  }
  return (
    <div className="flex max-w-[640px] flex-col gap-4">
      <ul className="flex flex-col gap-4">
        {draft.lines.map((line, i) => (
          <li
            key={i}
            className="grid grid-cols-2 gap-3 rounded-xl border border-line p-4 sm:grid-cols-4"
          >
            <label className="col-span-full flex flex-col gap-1.5 text-sm font-medium">
              What is it for?
              <input
                className={control}
                maxLength={120}
                value={line.description}
                onChange={(e) => setLine(i, { description: e.target.value })}
              />
            </label>
            <label className="col-span-full flex flex-col gap-1.5 text-sm font-medium sm:col-span-2">
              Kind
              <select
                className={control}
                value={line.kind}
                onChange={(e) => setLine(i, { kind: e.target.value as Line["kind"] })}
              >
                <option value="material">Materials</option>
                <option value="service">Labour</option>
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              How many
              <input
                className={control}
                inputMode="numeric"
                value={line.quantity}
                onChange={(e) => setLine(i, { quantity: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Rand each
              <input
                className={control}
                inputMode="decimal"
                value={line.price}
                onChange={(e) => setLine(i, { price: e.target.value })}
              />
            </label>
            {draft.lines.length > 1 ? (
              <Button
                size="sm"
                variant="quiet"
                className="col-span-full justify-self-start"
                onClick={() =>
                  change({ ...draft, lines: draft.lines.filter((_, j) => j !== i) })
                }
              >
                Remove this line
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {draft.lines.length < MAX_LINES ? (
        <Button
          size="sm"
          variant="secondary"
          className="self-start"
          onClick={() =>
            change({ ...draft, lines: [...draft.lines, emptyLine("material")] })
          }
        >
          Add a line
        </Button>
      ) : null}
      <label className="flex flex-col gap-1.5 font-medium">
        Note to the school (optional)
        <textarea
          className={`${control} min-h-20 py-3`}
          maxLength={2000}
          value={draft.note}
          onChange={(e) => change({ ...draft, note: e.target.value })}
        />
      </label>
      <EvidenceFor
        state={files}
        scope="job"
        title="Your quotation as a file (optional)"
      />
      {quotations.length > 0 ? (
        <label className="flex flex-col gap-1.5 font-medium">
          Attach to this quote
          <select
            className={control}
            value={evidenceId}
            onChange={(e) => setEvidenceId(e.target.value)}
          >
            <option value="">No file</option>
            {quotations.map((f) => (
              <option key={f.id} value={f.id}>
                File {f.version}, added {formatDay(f.addedAt)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <Button className="self-start" loading={busy} onClick={() => void submit()}>
        Send quote for {rand(total)}
      </Button>
      <p className="text-sm text-muted">
        The school accepts it or asks for changes. Do not buy anything until a funder has
        committed.
      </p>
    </div>
  );
}
