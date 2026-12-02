"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  EscrowApiError,
  escrowApi,
  formatWait,
  plainWait,
  type PublicEscrow,
  type RepairExceptions as Exceptions,
} from "./api";

const field =
  "min-h-28 w-full rounded-xl border border-line-strong bg-surface px-3.5 py-3 font-normal text-ink";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const DISPUTE_STATUS = {
  open: "Waiting for BonaWork to decide.",
  refunded: "Decided: this check's money went back to the funder.",
  recheck: "Decided: sent back to the reviewer for a fresh look.",
  timed_out: "Nobody decided in time, so this check's money went back to the funder.",
} as const;

/**
 * What went off plan on a repair, read once for the page: a check not
 * approved, an objection and its decision, cancelled funding, and what the
 * person may do about each. Hidden for anyone who is not one of the repair's
 * people. `version` changes when the escrow has moved on, so it reads again.
 */
export function useRepairExceptions(issueId: string, version: number) {
  const [data, setData] = useState<Exceptions | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let live = true;
    escrowApi
      .exceptions(issueId)
      .then((next) => {
        if (live) setData(next);
      })
      .catch((caught: unknown) => {
        // Signed out, or not one of this repair's people: nothing to show.
        if (
          live &&
          caught instanceof EscrowApiError &&
          [401, 403].includes(caught.status)
        ) {
          setHidden(true);
        }
      });
    return () => {
      live = false;
    };
  }, [issueId, version]);

  const refresh = () =>
    void escrowApi
      .exceptions(issueId)
      .then(setData)
      .catch(() => {});
  return { data: hidden ? null : data, refresh };
}

export type RepairExceptionsState = ReturnType<typeof useRepairExceptions>;

/**
 * The part of that for one check (1 or 2), or for the job as a whole
 * (`"job"`: funding that was started and never completed). Each person sees
 * only the action that is theirs; the server checks every action again.
 */
export function ExceptionsFor({
  state,
  scope,
  issueId,
  escrow,
  now,
  onChanged,
}: {
  state: RepairExceptionsState;
  scope: 1 | 2 | "job";
  issueId: string;
  escrow: PublicEscrow | null;
  /** Unix seconds, for the countdowns. */
  now: number;
  onChanged: () => void;
}) {
  const { data, refresh } = state;
  if (!data) return null;
  const { can } = data;
  const mine = (check: 1 | 2 | null) =>
    scope !== "job" && check === scope ? check : null;
  const reject = mine(can.reject);
  const resubmit = mine(can.resubmit);
  const object = mine(can.object);
  const decide = mine(can.decide);
  const cancelFunding = scope === "job" && can.cancelFunding;
  const entries = data.entries.filter((entry) =>
    scope === "job"
      ? entry.kind === "cancelled_funding"
      : "check" in entry && entry.check === scope,
  );
  if (
    !reject &&
    !resubmit &&
    !object &&
    !decide &&
    !cancelFunding &&
    entries.length === 0
  ) {
    return null;
  }

  const done = () => {
    onChanged();
    refresh();
  };
  const tranche = scope === "job" ? null : (escrow?.tranches?.[scope - 1] ?? null);
  const index = (scope === "job" ? 0 : scope - 1) as 0 | 1;
  const fundingLeft = escrow?.fundingDeadline
    ? Number(escrow.fundingDeadline) - now
    : null;

  return (
    <div
      className="flex flex-col gap-4"
      data-testid={`exceptions-${scope === "job" ? "job" : `check-${scope}`}`}
    >
      {reject ? (
        <ActionForm
          testId="reject-form"
          title="Not right yet?"
          lead="If what you saw on site does not match the job, do not sign. Write what must be put right. The contractor fixes it and asks for the check again."
          label="What must be put right?"
          buttons={[{ text: "Record: not approved yet", value: "reject" }]}
          onSubmit={(text) => escrowApi.reject(issueId, { index, reasons: text })}
          onDone={done}
        />
      ) : null}

      {resubmit ? (
        <ActionForm
          testId="resubmit-form"
          title={`Ask for Check ${resubmit} again`}
          lead="The reviewer did not approve it yet. Read what they wrote below, put it right, add new photos if they help, then ask again. It must be signed before this check's deadline."
          label="What did you put right?"
          buttons={[{ text: `Ask for Check ${resubmit} again`, value: "claim" }]}
          onSubmit={(text) => escrowApi.claim(issueId, { index, note: text })}
          onDone={done}
        />
      ) : null}

      {object ? (
        <ActionForm
          testId="object-form"
          title={`Object to Check ${object}`}
          lead={objectLead(
            Number(tranche?.challengeUntil ?? 0) - now,
            escrow?.disputeSeconds ?? null,
          )}
          label="What is wrong?"
          buttons={[{ text: `Object to Check ${object}`, value: "object", danger: true }]}
          onSubmit={(text) => escrowApi.dispute(issueId, { index, reason: text })}
          onDone={done}
        />
      ) : null}

      {decide ? (
        <ActionForm
          testId="decide-form"
          title={`Decide the objection to Check ${decide}`}
          lead={decideLead(
            Number(tranche?.disputedAt ?? 0),
            escrow?.disputeSeconds ?? null,
            now,
          )}
          label="The reason for your decision"
          buttons={[
            { text: "Send back to the reviewer", value: "recheck" },
            { text: "Refund this check to the funder", value: "refund", danger: true },
          ]}
          onSubmit={(text, value) =>
            escrowApi.decide(issueId, {
              index,
              outcome: value as "refund" | "recheck",
              decision: text,
            })
          }
          onDone={done}
        />
      ) : null}

      {cancelFunding ? (
        <CancelFunding
          left={fundingLeft}
          onCancel={() => escrowApi.cancelFunding(issueId)}
          onDone={done}
        />
      ) : null}

      {entries.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h4 className="font-semibold">
            {scope === "job" ? "Earlier funding" : "What was said about this check"}
          </h4>
          {scope === "job" ? null : (
            <p className="text-sm text-muted">
              Private to this repair&apos;s school and the people working on it. The
              public record only says that each step happened.
            </p>
          )}
          <ul className="border-t border-line" data-testid="exception-history">
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-col gap-1 border-b border-line py-4"
              >
                {entry.kind === "rejection" ? (
                  <>
                    <p className="font-semibold">Not approved yet</p>
                    <p className="text-sm text-muted">
                      {entry.by} on {when(entry.at)}
                    </p>
                    <p className="whitespace-pre-line">{entry.text}</p>
                    <p className="text-sm">
                      {entry.answered
                        ? "The contractor has asked for the check again since."
                        : "Waiting for the contractor to put it right and ask again."}
                    </p>
                  </>
                ) : entry.kind === "dispute" ? (
                  <>
                    <p className="font-semibold">
                      The school objected to Check {entry.check}
                    </p>
                    <p className="text-sm text-muted">
                      {entry.by} on {when(entry.at)}
                    </p>
                    <p className="whitespace-pre-line">{entry.text}</p>
                    <p className="text-sm font-medium">{DISPUTE_STATUS[entry.status]}</p>
                    {entry.decision ? (
                      <p className="text-sm whitespace-pre-line">
                        BonaWork&apos;s reason
                        {entry.decidedAt ? `, ${when(entry.decidedAt)}` : ""}:{" "}
                        {entry.decision}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <>
                    <p className="font-semibold">Funding was started and not completed</p>
                    <p className="text-sm text-muted">Cancelled on {when(entry.at)}</p>
                    <p className="text-sm">The repair could be funded again from then.</p>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function objectLead(left: number, disputeSeconds: number | null): string {
  const time =
    left > 0
      ? `You have about ${formatWait(left)} left to object.`
      : "The waiting time may have ended; Solana decides the exact moment.";
  const after = disputeSeconds
    ? ` If BonaWork does not decide within ${plainWait(disputeSeconds)}, this check's money goes back to the funder.`
    : "";
  return `The reviewer signed this check. If the work or the materials are not what was agreed, object now. ${time} The money for this check is then frozen until BonaWork decides.${after}`;
}

function decideLead(
  disputedAt: number,
  disputeSeconds: number | null,
  now: number,
): string {
  const left = disputedAt && disputeSeconds ? disputedAt + disputeSeconds - now : null;
  const time =
    left === null
      ? ""
      : left > 0
        ? ` You have about ${formatWait(left)} left. After that this check's money goes back to the funder by itself.`
        : " The time to decide may have ended; the money may already be going back to the funder.";
  return `Read the school's objection and the photos below. You can send the check back to the reviewer for a fresh look, or return its money to the funder. You cannot release money from here.${time}`;
}

/** A reason in the person's own words, and the button or buttons that act on it. */
function ActionForm({
  testId,
  title,
  lead,
  label,
  buttons,
  onSubmit,
  onDone,
}: {
  testId: string;
  title: string;
  lead: string;
  label: string;
  buttons: { text: string; value: string; danger?: boolean }[];
  onSubmit: (text: string, value: string) => Promise<unknown>;
  onDone: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  async function act(value: string) {
    if (text.trim().length < 10) {
      setError("Write at least a sentence, so the others understand.");
      return;
    }
    setBusy(value);
    setError(null);
    try {
      await onSubmit(text.trim(), value);
      setText("");
      onDone();
    } catch (caught) {
      setError(
        caught instanceof EscrowApiError
          ? caught.message
          : "That did not go through. Try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <form
      data-testid={testId}
      className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 sm:p-5"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void act(buttons[0].value);
      }}
    >
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="max-w-[640px] text-muted">{lead}</p>
      <label htmlFor={id} className="flex flex-col gap-1">
        <span className="font-medium">{label}</span>
        <textarea
          id={id}
          className={field}
          value={text}
          maxLength={2000}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {buttons.map((button, i) => (
          <Button
            key={button.value}
            type={i === 0 ? "submit" : "button"}
            variant={button.danger ? "danger" : i === 0 ? "primary" : "secondary"}
            loading={busy === button.value}
            disabled={busy !== null}
            onClick={i === 0 ? undefined : () => void act(button.value)}
          >
            {button.text}
          </Button>
        ))}
      </div>
    </form>
  );
}

function CancelFunding({
  left,
  onCancel,
  onDone,
}: {
  left: number | null;
  onCancel: () => Promise<unknown>;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = left !== null && left > 0;

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      await onCancel();
      onDone();
    } catch (caught) {
      setError(
        caught instanceof EscrowApiError
          ? caught.message
          : "That did not go through. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-testid="cancel-funding"
      className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 sm:p-5"
    >
      <h3 className="text-lg font-semibold">The money has not arrived</h3>
      <p className="max-w-[640px] text-muted">
        A funder started locking the money and has not finished.{" "}
        {open
          ? `They have about ${formatWait(left!)} left. After that the funding can be cancelled so another funder can step in.`
          : "The time to finish has passed. Cancel this funding so the repair can be funded again. Anything that did arrive goes back to the funder who sent it."}
      </p>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button
          variant="secondary"
          loading={busy}
          disabled={open}
          onClick={() => void cancel()}
        >
          Cancel this funding
        </Button>
      </div>
    </div>
  );
}
