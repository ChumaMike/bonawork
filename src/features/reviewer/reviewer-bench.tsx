"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/features/accounts/api";
import { control } from "@/features/accounts/form";
import { messageOf, repairsApi, type WorkRepair } from "@/features/repairs/api";
import { CheckLines } from "@/features/repairs/check-lines";
import { WorkBench, type Group } from "@/features/repairs/work-bench";

const OVER = ["finished", "refunded", "closed", "ended"];

const GROUPS: Group[] = [
  { id: "your-move", title: "Visits to make", has: (r) => r.yourMove },
  { id: "other-repairs", title: "Not ready yet", has: (r) => !OVER.includes(r.stage) },
  { id: "done", title: "History", has: () => true },
];

export function ReviewerBench() {
  return (
    <WorkBench
      kind="reviewer"
      title="My checks"
      lead="Repairs BonaWork assigned to you. Go to the school, work through the checklist, take your own photos, then sign or say what must be put right. A repair counts as verified only after Check 2 is signed and the school's 48 hours pass with no objection."
      empty="Nothing to check right now. A repair shows here when BonaWork assigns it to you."
      groups={GROUPS}
    >
      {(repair, reload) => (
        <>
          {repair.checks ? <CheckLines checks={repair.checks} kind="reviewer" /> : null}
          <Visits repair={repair} />
          {OVER.includes(repair.stage) ? null : (
            <StepDown repair={repair} onDone={reload} />
          )}
        </>
      )}
    </WorkBench>
  );
}

/** Visits that ended "not approved", so a repeat visit starts from the last one. */
function Visits({ repair }: { repair: WorkRepair }) {
  const visits = repair.checks?.flatMap((c) =>
    c.visits.map((v) => ({ ...v, check: c.check })),
  );
  if (!visits?.length) return null;
  return (
    <details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">
        Earlier visits ({visits.length})
      </summary>
      <ul className="flex flex-col gap-2">
        {visits.map((v) => (
          <li key={`${v.check}-${v.at}`} className="break-words">
            <span className="font-semibold">
              Check {v.check}, {formatDay(v.at)}, {v.by}:
            </span>{" "}
            not approved. {v.text}
          </li>
        ))}
      </ul>
    </details>
  );
}

function StepDown({
  repair,
  onDone,
}: {
  repair: WorkRepair;
  onDone: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [knows, setKnows] = useState<"school" | "contractor" | "funder" | "other">(
    "school",
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await repairsApi.stepDown(repair.id, { knows, note });
      await onDone();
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
        variant="quiet"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        I know someone on this repair
      </Button>
    );
  }
  return (
    <div className="flex max-w-[560px] flex-col gap-3 rounded-xl border-2 border-line-strong p-4">
      <p className="text-sm">
        If you know the school, the contractor or the funder, someone else must do the
        check. The repair leaves your list now and you cannot be assigned to it again.
      </p>
      <label htmlFor={`${id}-knows`} className="flex flex-col gap-1.5 font-medium">
        Who do you know?
        <select
          id={`${id}-knows`}
          className={control}
          value={knows}
          onChange={(e) => setKnows(e.target.value as typeof knows)}
        >
          <option value="school">Someone at the school</option>
          <option value="contractor">The contractor</option>
          <option value="funder">The funder</option>
          <option value="other">Another reason I should not check it</option>
        </select>
      </label>
      <label htmlFor={`${id}-note`} className="flex flex-col gap-1.5 font-medium">
        Anything BonaWork should know (optional)
        <textarea
          id={`${id}-note`}
          className={`${control} min-h-20 py-3`}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          onClick={() => void submit()}
        >
          Give this repair back
        </Button>
        <Button size="sm" variant="quiet" disabled={busy} onClick={() => setOpen(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}
