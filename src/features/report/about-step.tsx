"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SafetyNumbers } from "./safety-notice";

const choice =
  "flex min-h-16 w-full flex-col items-start justify-center rounded-2xl border-2 bg-surface px-5 py-3 text-left";

/** Before the form: something broken, or a person in danger. Only the first opens the form. */
export function AboutStep({
  onBroken,
  onDanger,
}: {
  onBroken: () => void;
  onDanger: () => void;
}) {
  const [danger, setDanger] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone, so a screen reader starts at the new heading.
  function show(next: boolean) {
    setDanger(next);
    requestAnimationFrame(() => heading.current?.focus());
  }
  if (danger) {
    return (
      <section data-testid="danger-help" className="flex flex-col gap-4">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-3xl font-semibold tracking-[-0.035em] outline-none"
        >
          Phone someone who can help now
        </h1>
        <p>
          BonaWork is for broken things at school, so please do not send this here. These
          people can help. Childline is for children, and for adults worried about a
          child.
        </p>
        <div className="rounded-2xl border-2 border-danger bg-surface p-4">
          <SafetyNumbers />
        </div>
        <p className="text-sm text-muted">BonaWork did not save or send anything.</p>
        <Button variant="secondary" className="self-start" onClick={() => show(false)}>
          Back
        </Button>
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-4">
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-3xl font-semibold tracking-[-0.035em] outline-none"
      >
        What is this about?
      </h1>
      <button
        type="button"
        className={`${choice} border-line-strong hover:border-ink`}
        onClick={onBroken}
      >
        <span className="text-lg font-semibold">Something is broken</span>
        <span className="text-sm text-muted">Toilets, water, lights, roofs, fences</span>
      </button>
      <button
        type="button"
        className={`${choice} border-danger`}
        onClick={() => {
          onDanger();
          show(true);
        }}
      >
        <span className="text-lg font-semibold">Someone is being hurt or in danger</span>
        <span className="text-sm text-muted">See who to phone</span>
      </button>
    </section>
  );
}
