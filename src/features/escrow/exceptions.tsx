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
 * What went off plan on a repair, and the actions for it: the reviewer says a
 * check is not approved, the contractor asks again after a fix, the school
 * objects to a signed check, an operator decides the objection, and funding
 * that was never completed is cancelled. Shown only to the repair's people;
 * each sees only the action that is theirs. The server checks every action.
 */
export function RepairExceptions({
  issueId,
  escrow,
  now,
  onChanged,
}: {
  issueId: string;
  escrow: PublicEscrow | null;
  /** Unix seconds, for the countdowns. */
  now: number;
  onChanged: () => void;
}) {
  const [data, setData] = useState<Exceptions | null>(null);
  const [hidden, setHidden] = useState(false);
  const titleId = useId();
  // Read again whenever the escrow has moved on.
  const version = escrow ? escrow.transactions.length : -1;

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

  if (hidden || !data) return null;
  const { can, entries } = data;
  const anything =
    entries.length > 0 ||
    can.reject ||
    can.object ||
    can.decide ||
    can.resubmit ||
    can.cancelFunding;
  if (!anything) return null;

  const done = () => {
    onChanged();
    void escrowApi
      .exceptions(issueId)
      .then(setData)
      .catch(() => {});
  };
  const tranche = (check: 1 | 2) => escrow?.tranches?.[check - 1] ?? null;
  const fundingLeft = escrow?.fundingDeadline
    ? Number(escrow.fundingDeadline) - now
    : null;

  return (
    <section
      aria-labelledby={titleId}
      className="mt-10 flex flex-col gap-6"
      data-testid="repair-exceptions"
    >
      <h2 id={titleId} className="text-[1.5rem] font-semibold tracking-[-0.02em]">
        When something is not right
      </h2>

      {can.reject ? (
        <ActionForm
          testId="reject-form"
          title={`Check ${can.reject} is not right yet`}
          lead="If what you saw on site does not match the job, do not sign. Write what must be put right. The contractor fixes it and asks for the check again."
          label="What must be put right?"
          buttons={[{ text: "Record: not approved yet", value: "reject" }]}
          onSubmit={(text) =>
            escrowApi.reject(issueId, {
              index: (can.reject! - 1) as 0 | 1,
              reasons: text,
            })
          }
          onDone={done}
        />
      ) : null}

      {can.resubmit ? (
        <ActionForm
          testId="resubmit-form"
          title={`Ask for Check ${can.resubmit} again`}
          lead="The reviewer did not approve it yet. Read what they wrote below, put it right, add new photos if they help, then ask again. It must be signed before this check's deadline."
          label="What did you put right?"
          buttons={[{ text: `Ask for Check ${can.resubmit} again`, value: "claim" }]}
          onSubmit={(text) =>
            escrowApi.claim(issueId, { index: (can.resubmit! - 1) as 0 | 1, note: text })
          }
          onDone={done}
        />
      ) : null}

      {can.object ? (
        <ActionForm
          testId="object-form"
          title={`Object to Check ${can.object}`}
          lead={objectLead(
            Number(tranche(can.object)?.challengeUntil ?? 0) - now,
            escrow?.disputeSeconds ?? null,
          )}
          label="What is wrong?"
          buttons={[
            { text: `Object to Check ${can.object}`, value: "object", danger: true },
          ]}
          onSubmit={(text) =>
            escrowApi.dispute(issueId, {
              index: (can.object! - 1) as 0 | 1,
              reason: text,
            })
          }
          onDone={done}
        />
      ) : null}

      {can.decide ? (
        <ActionForm
          testId="decide-form"
          title={`Decide the objection to Check ${can.decide}`}
          lead={decideLead(
            Number(tranche(can.decide)?.disputedAt ?? 0),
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
              index: (can.decide! - 1) as 0 | 1,
              outcome: value as "refund" | "recheck",
              decision: text,
            })
          }
          onDone={done}
        />
      ) : null}

      {can.cancelFunding ? (
        <CancelFunding
          left={fundingLeft}
          onCancel={() => escrowApi.cancelFunding(issueId)}
          onDone={done}
        />
      ) : null}

      {entries.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-[1.125rem] font-semibold">What has happened</h3>
          <p className="text-sm text-muted">
            These words are private to this repair&apos;s school and the people working on
            it. The public record only says that each step happened.
          </p>
          <ul className="border-t border-line" data-testid="exception-history">
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-col gap-1 border-b border-line py-4"
              >
                {entry.kind === "rejection" ? (
                  <>
                    <p className="font-semibold">
                      Check {entry.check} was not approved yet
                    </p>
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
                      <p className="whitespace-pre-line text-sm">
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
    </section>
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
      <h3 className="text-[1.125rem] font-semibold">{title}</h3>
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
      <h3 className="text-[1.125rem] font-semibold">The money has not arrived</h3>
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
