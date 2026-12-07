"use client";

import { useCallback, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { LoadError } from "@/components/ui/page";
import { useQuery } from "@/data/use-query";
import { messageOf, read, repairHref, stageText } from "@/features/repairs/api";
import type { RepairPage, Show } from "@/server/operator/repairs";
import type { OperatorBoard, OperatorRepair } from "./api";
import { control } from "./form";
import { Pager, Search, usePaged } from "./operator-paging";

type Board = RepairPage & {
  reviewers: (OperatorBoard["reviewers"][number] & { open: number })[];
};

const SHOW: [Show, string][] = [
  ["needs", "Needs you"],
  ["objections", "Objections"],
  ["all", "All"],
];

const WAITING: Record<string, string> = {
  funder: "the funder",
  contractor: "the contractor",
  reviewer: "the reviewer",
  school: "the school",
  operator: "you",
  anyone: "anyone to release it",
};

function waitingText(repair: OperatorRepair): string | null {
  const who =
    repair.needsReviewer && repair.waitingFor === "reviewer"
      ? "you to assign a reviewer"
      : repair.waitingFor && WAITING[repair.waitingFor];
  if (!who) return null;
  const days = Math.floor((Date.now() - Date.parse(repair.since)) / 86_400_000);
  const time = days < 1 ? "less than a day" : days === 1 ? "1 day" : `${days} days`;
  return `Waiting for ${who}, ${time}.`;
}

/**
 * The operator's list of real repairs, 25 at a time. The one thing done here
 * is assigning the reviewer, so no reviewer chooses their own work.
 */
export function OperatorRepairs() {
  const [at, setAt] = useState<{ show: Show; q: string; offset: number }>({
    show: "needs",
    q: "",
    offset: 0,
  });
  const path = `/api/operator/repairs?${new URLSearchParams({ ...at, offset: String(at.offset) })}`;
  const {
    data: board,
    error,
    reload,
    setData,
  } = useQuery(path, () =>
    fetch(path, { credentials: "same-origin" }).then((r) => read<Board>(r)),
  );
  const search = useCallback(
    (q: string) => setAt((now) => ({ ...now, show: q ? "all" : now.show, q, offset: 0 })),
    [],
  );

  async function assign(repairId: string, reviewerId: string) {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repairId, reviewerId }),
    });
    setData(await read<Board>(response));
  }

  return (
    <section aria-label="Repairs" className="flex flex-col gap-4">
      <Search label="Find a repair by school, title or reference" onSearch={search} />
      <div
        className="flex flex-wrap gap-x-6 border-b border-line"
        role="group"
        aria-label="Which repairs"
      >
        {SHOW.map(([show, name]) => (
          <button
            key={show}
            type="button"
            aria-pressed={at.show === show}
            className={`min-h-11 border-b-2 px-1 font-semibold ${at.show === show ? "border-ink text-ink" : "border-transparent text-muted"}`}
            onClick={() => setAt({ ...at, show, offset: 0 })}
          >
            {name} ({board?.counts[show] ?? "…"})
          </button>
        ))}
      </div>
      {error ? (
        <LoadError onRetry={reload} />
      ) : !board ? (
        <p role="status" className="text-muted">
          Loading…
        </p>
      ) : (
        <>
          {board.repairs.length === 0 ? (
            <p className="text-muted">
              {at.q
                ? "No repair matches that."
                : at.show === "all"
                  ? "No repairs yet. They appear here once a school opens one."
                  : at.show === "objections"
                    ? "No objection is waiting for a decision."
                    : "Nothing is waiting for you. Every priced repair has a reviewer and no objection is open."}
            </p>
          ) : (
            <ul className="border-t border-line" data-testid="operator-repairs">
              {board.repairs.map((repair) => (
                <RepairRow
                  key={repair.id}
                  repair={repair}
                  reviewers={board.reviewers}
                  onAssign={assign}
                />
              ))}
            </ul>
          )}
          <Pager
            offset={at.offset}
            total={board.total}
            onMove={(offset) => setAt({ ...at, offset })}
          />
          <ReviewerLoad reviewers={board.reviewers} />
        </>
      )}
    </section>
  );
}

function ReviewerLoad({ reviewers }: { reviewers: Board["reviewers"] }) {
  const { shown, pager } = usePaged(reviewers);
  if (reviewers.length === 0) return null;
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">
        Reviewers and their open repairs ({reviewers.length})
      </summary>
      <ul className="border-t border-line">
        {shown.map((r) => (
          <li
            key={r.id}
            className="flex flex-wrap justify-between gap-x-5 border-b border-line py-3"
          >
            <span>{r.displayName}</span>
            <span className="text-muted">{r.open} open</span>
          </li>
        ))}
      </ul>
      {pager}
    </details>
  );
}

function RepairRow({
  repair,
  reviewers,
  onAssign,
}: {
  repair: OperatorRepair;
  reviewers: Board["reviewers"];
  onAssign: (repairId: string, reviewerId: string) => Promise<void>;
}) {
  const [choice, setChoice] = useState(repair.reviewerId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectId = `reviewer-${repair.id}`;
  const done = ["finished", "refunded", "closed", "ended"].includes(repair.stage);
  const waiting = waitingText(repair);

  async function assign() {
    if (!choice) return setError("Choose a reviewer first.");
    setBusy(true);
    setError(null);
    try {
      await onAssign(repair.id, choice);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex flex-col gap-3 border-b border-line px-1 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
        <span className="min-w-0">
          <span className="block font-semibold">{repair.title}</span>
          <span className="text-sm text-muted">
            {repair.school}, {repair.reference}
          </span>
        </span>
        <ButtonLink href={repairHref(repair)} variant="secondary" size="sm">
          Open repair
        </ButtonLink>
      </div>
      {repair.stage === "disputed" ? (
        <p className="text-sm font-semibold text-danger">
          The school objected to Check {repair.check}. Open the repair to read both sides
          and decide.
        </p>
      ) : (
        <p className="text-sm">{stageText(repair, "operator")}</p>
      )}
      {waiting ? <p className="text-sm font-semibold">{waiting}</p> : null}
      <p className="text-sm text-muted">
        Funder: {repair.seats.funder ?? "none yet"}. Contractor:{" "}
        {repair.seats.contractor ?? "not named yet"}. Reviewer:{" "}
        {repair.seats.reviewer ?? "not assigned"}.
      </p>
      {done ? null : reviewers.length === 0 ? (
        <p className="text-sm text-muted">
          There are no reviewer accounts yet. Invite a reviewer on the People page, then
          assign them here.
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <label
            htmlFor={selectId}
            className="flex min-w-[240px] flex-1 flex-col gap-1 sm:max-w-[360px]"
          >
            <span className="text-sm font-medium">
              {repair.reviewerId ? "Change the reviewer" : "Assign a reviewer"}
            </span>
            <select
              id={selectId}
              className={control}
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
            >
              <option value="">Choose a reviewer</option>
              {reviewers.map((reviewer) => (
                <option key={reviewer.id} value={reviewer.id}>
                  {reviewer.displayName}, {reviewer.email}, {reviewer.open} open
                  {reviewer.school ? ` (attached to ${reviewer.school})` : ""}
                </option>
              ))}
            </select>
          </label>
          <Button
            size="sm"
            disabled={busy || !choice || choice === repair.reviewerId}
            onClick={() => void assign()}
          >
            {busy ? "Saving…" : repair.reviewerId ? "Change reviewer" : "Assign reviewer"}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </li>
  );
}
