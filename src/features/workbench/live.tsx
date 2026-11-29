"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAudience } from "@/data/audience";
import { signOut } from "@/data/session";
import { BENCH, CAST } from "@/features/demo/cast";
import {
  currentGuided,
  refreshGuided,
  startGuided,
  switchPerson,
  useGuided,
  type GuidedDemo,
} from "@/features/demo/client";
import { useServerClock } from "@/features/demo/demo-screen";
import { personForRole, type DemoPerson, type StepInfo } from "@/features/demo/steps";

/** The guided demo case as this browser has it, with a ticking server clock. */
export function useLive() {
  const guided = useGuided();
  const audience = useAudience();
  const skew = guided.status === "ready" ? guided.clockSkew : 0;
  const now = useServerClock(skew);
  const demo: GuidedDemo | null = guided.status === "ready" ? guided.demo : null;
  const step: StepInfo | null = guided.status === "ready" ? guided.step : null;
  const current = audience.status === "ready" ? personForRole(audience.role) : null;

  // Steps that move on by themselves (the reviewer, the 60 seconds) are read again.
  useEffect(() => {
    if (!step) return;
    if (
      !["release1", "release2", "review1", "review2", "chain_unreadable"].includes(
        step.id,
      )
    )
      return;
    const timer = setInterval(() => void refreshGuided(), 6000);
    return () => clearInterval(timer);
  }, [step]);

  return {
    guided,
    demo,
    step,
    now,
    current,
    loading: guided.status === "loading" || audience.status === "loading",
  };
}

/**
 * Becoming one of the demo people: starts the demo first when this browser
 * has none, then signs in as that person and opens their page.
 */
export function useBecome() {
  const router = useRouter();
  const guided = useGuided();
  const [busy, setBusy] = useState<DemoPerson | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function become(person: DemoPerson, target: string = BENCH[person]) {
    setBusy(person);
    setError(null);
    try {
      // A click can come before the first status read finishes, or after one
      // failed: read it again rather than turning the visitor away.
      let current = guided;
      if (current.status !== "ready") {
        await refreshGuided();
        current = currentGuided();
      }
      if (current.status === "ready") {
        if (!current.demo) await startGuided(false);
        await switchPerson(person);
      } else if (person === "public") {
        await signOut();
      } else {
        throw new Error("Sign in with email to continue.");
      }
      await refreshGuided();
      router.push(target);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return { become, busy, error };
}

/**
 * What this person just finished, read from the step the case is on now. It
 * survives a reload, and needs no record of the click itself.
 */
const DONE: Partial<Record<string, { title: string; line: string }>> = {
  "school:fund": {
    title: "Job and prices confirmed",
    line: "The quote matches what the shops ask. Next, a funder locks the money.",
  },
  "funder:claim1": {
    title: "R5 000 locked on Solana",
    line: "Safer than the tuck-shop tin. Nobody can move it without an independent check.",
  },
  "contractor:review1": {
    title: "Check 1 asked for",
    line: "The materials are on site. Sipho comes next to count the cisterns.",
  },
  "reviewer:release1": {
    title: "Check 1 signed",
    line: "Nothing moves for 60 seconds, so the school can still object.",
  },
  "contractor:school2": {
    title: "Check 2 asked for",
    line: "Now the school has to agree the toilets flush.",
  },
  "school:review2": {
    title: "You said the toilets work",
    line: "Dry floors at last. Sipho checks the work next.",
  },
  "reviewer:release2": {
    title: "Check 2 signed",
    line: "After 60 seconds the plumber's R2 000 can be released.",
  },
};

/** A tick and a short line when this person's part is done. */
export function DoneCard({ step, person }: { step: StepInfo; person: DemoPerson }) {
  const done = DONE[`${person}:${step.id}`];
  if (!done) return null;
  return (
    <div
      role="status"
      data-testid="done-card"
      className="bona-pop flex items-start gap-4 rounded-2xl border border-st-verified/30 bg-st-verified/10 p-5"
    >
      <span
        aria-hidden
        className="grid size-11 shrink-0 place-items-center rounded-full bg-st-verified text-[1.4rem] font-bold text-white"
      >
        ✓
      </span>
      <span className="flex flex-col gap-1">
        <span className="text-[1.2rem] font-semibold">{done.title}</span>
        <span className="text-muted">{done.line}</span>
      </span>
    </div>
  );
}

/** "Nothing for you now", and whose turn it is. Switching account is up to the person. */
export function NotYourTurn({ step, person }: { step: StepInfo; person: DemoPerson }) {
  const next = step.person;
  if (!next) return null;
  return (
    <div className="flex flex-col gap-4" data-testid="not-your-turn">
      <DoneCard step={step} person={person} />
      <h2 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.035em] sm:text-[2.1rem]">
        Nothing for you right now
      </h2>
      <p className="max-w-prose text-[1.05rem] text-muted">
        Next, {next === "public" ? "anyone" : CAST[next].name}: {step.title}.{" "}
        {person === next ? "" : step.why}
      </p>
    </div>
  );
}

const ROLE_LINE: Record<Exclude<DemoPerson, "public">, { role: string; does: string }> = {
  school: {
    role: "School admin",
    does: "You report problems, check the quote and say when the work is finished.",
  },
  funder: {
    role: "Funder",
    does: "You lock money for repairs. It only moves after an independent check.",
  },
  contractor: {
    role: "Contractor",
    does: "You do the work and ask for each check. The materials money goes to the supplier.",
  },
  reviewer: {
    role: "Independent reviewer",
    does: "You visit the site and sign each check. You work for none of the others.",
  },
};

/** Who is signed in on this page, and what their part is. */
export function RoleStrip({ person }: { person: Exclude<DemoPerson, "public"> }) {
  const line = ROLE_LINE[person];
  return (
    <div className="border-b border-line bg-sunken" data-testid="role-strip">
      <p className="page-wrap flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3">
        <span className="font-semibold">
          {CAST[person].name}, {line.role.toLowerCase()}
        </span>
        <span className="text-muted">{line.does}</span>
      </p>
    </div>
  );
}

/** Shown when this browser has no demo case yet. */
export function StartHere({ person }: { person: DemoPerson }) {
  const { become, busy, error } = useBecome();
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.035em]">
        No repair open yet
      </h2>
      <p className="max-w-prose text-muted">
        Open the toilets case at Thandolwethu Primary. You can act as each of the five
        people in turn.
      </p>
      <Button
        size="lg"
        className="w-full sm:w-auto sm:self-start"
        loading={busy !== null}
        onClick={() => void become(person)}
      >
        Open the toilets case
      </Button>
      {error ? (
        <p role="alert" className="text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
