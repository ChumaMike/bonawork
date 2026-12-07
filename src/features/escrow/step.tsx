"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";

/** Where a step stands. `ended` is a check whose money went back to the funder. */
export type StepState = "done" | "now" | "later" | "ended";

const STATE_WORD: Record<StepState, string> = {
  done: "Done",
  now: "Now",
  later: "Not yet",
  ended: "Ended",
};

/**
 * One step of the repair. The live step is open; the others open on a tap.
 * The dot and the line down the side show how far the repair has come.
 */
export function Step({
  title,
  state,
  summary,
  last = false,
  testId,
  children,
}: {
  title: string;
  state: StepState;
  /** One line that is always visible, open or closed. */
  summary: string;
  last?: boolean;
  testId: string;
  children: ReactNode;
}) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? state === "now";
  return (
    <li
      className="relative grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3"
      data-testid={testId}
      data-state={state}
    >
      {last ? null : (
        <span
          aria-hidden="true"
          className={`absolute top-7 bottom-0 left-[0.8rem] w-0.5 ${state === "done" ? "bg-st-verified" : "bg-line"}`}
        />
      )}
      <span
        aria-hidden="true"
        className={`relative z-[1] mt-1 flex size-7 items-center justify-center rounded-full border-2 ${
          state === "done"
            ? "border-st-verified bg-st-verified text-on-brand"
            : state === "now"
              ? "border-brand bg-brand text-on-brand"
              : state === "ended"
                ? "border-danger bg-surface text-danger"
                : "border-line-strong bg-surface text-muted"
        }`}
      >
        {state === "done" ? (
          <Icon name="check" className="size-4" />
        ) : state === "ended" ? (
          <Icon name="x" className="size-4" />
        ) : null}
      </span>
      <details
        open={open}
        onToggle={(event) => setChosen(event.currentTarget.open)}
        className="group min-w-0 pb-6"
      >
        <summary className="flex cursor-pointer list-none flex-col gap-1 rounded-xl py-1 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="flex items-baseline gap-2">
              <h2 className="text-xl font-semibold tracking-[-0.02em]">{title}</h2>
              <Icon
                name="chevronDown"
                className="size-4 shrink-0 translate-y-0.5 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
              />
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-sm font-semibold ${
                state === "done"
                  ? "bg-st-verified-soft text-st-verified"
                  : state === "now"
                    ? "bg-brand-soft text-brand-strong"
                    : state === "ended"
                      ? "bg-danger-soft text-danger"
                      : "bg-sunken text-muted"
              }`}
            >
              {STATE_WORD[state]}
            </span>
          </span>
          <span className={state === "later" ? "text-muted" : undefined}>{summary}</span>
        </summary>
        <div className="mt-4 flex flex-col gap-5">{children}</div>
      </details>
    </li>
  );
}
