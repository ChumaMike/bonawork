"use client";

import { useEffect, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { ApiError } from "@/data/errors";
import { repairHref, stageText } from "@/features/repairs/api";
import { accountsApi, type OperatorBoard, type OperatorRepair } from "./api";
import { control } from "./form";

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Try again.";

/**
 * The operator's list of real repairs. The one thing done here is assigning
 * the reviewer, so no reviewer chooses their own work.
 */
export function OperatorRepairs() {
  const [board, setBoard] = useState<OperatorBoard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    accountsApi
      .repairs()
      .then((next) => {
        if (live) setBoard(next);
      })
      .catch((caught: unknown) => {
        if (live) setError(messageOf(caught));
      });
    return () => {
      live = false;
    };
  }, []);

  const waiting = board?.repairs.filter((r) => r.needsReviewer).length ?? 0;
  const objections = board?.repairs.filter((r) => r.stage === "disputed").length ?? 0;

  return (
    <section aria-labelledby="repairs-title" className="flex flex-col gap-4">
      <h2 id="repairs-title" className="text-[1.5rem] font-semibold tracking-[-0.02em]">
        Repairs
      </h2>
      <p className="max-w-[680px] text-muted">
        You assign the reviewer for each repair. A reviewer attached to the repair&apos;s
        school cannot be chosen.
        {waiting > 0
          ? ` ${waiting} ${waiting === 1 ? "repair needs" : "repairs need"} a reviewer.`
          : ""}
        {objections > 0
          ? ` ${objections} ${objections === 1 ? "objection needs" : "objections need"} your decision.`
          : ""}
      </p>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      {board === null ? (
        error ? null : (
          <p role="status" className="text-muted">
            Loading…
          </p>
        )
      ) : board.repairs.length === 0 ? (
        <p className="text-muted">
          No repairs yet. They appear here once a school opens one.
        </p>
      ) : (
        <ul className="border-t border-line" data-testid="operator-repairs">
          {board.repairs.map((repair) => (
            <RepairRow
              key={repair.id}
              repair={repair}
              reviewers={board.reviewers}
              onChange={setBoard}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function RepairRow({
  repair,
  reviewers,
  onChange,
}: {
  repair: OperatorRepair;
  reviewers: OperatorBoard["reviewers"];
  onChange: (next: OperatorBoard) => void;
}) {
  const [choice, setChoice] = useState(repair.reviewerId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectId = `reviewer-${repair.id}`;
  const done =
    repair.stage === "finished" ||
    repair.stage === "refunded" ||
    repair.stage === "closed";

  async function assign() {
    if (!choice) return setError("Choose a reviewer first.");
    setBusy(true);
    setError(null);
    try {
      onChange(await accountsApi.assignReviewer(repair.id, choice));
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
        <p className="text-sm">{stageText(repair, "funder")}</p>
      )}
      <p className="text-sm text-muted">
        Funder: {repair.seats.funder ?? "none yet"}. Contractor:{" "}
        {repair.seats.contractor ?? "not named yet"}. Reviewer:{" "}
        {repair.seats.reviewer ?? "not assigned"}.
      </p>
      {done ? null : reviewers.length === 0 ? (
        <p className="text-sm text-muted">
          There are no reviewer accounts yet. Invite a reviewer below, then assign them
          here.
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
                  {reviewer.displayName}, {reviewer.email}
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
