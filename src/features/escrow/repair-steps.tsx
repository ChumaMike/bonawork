"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  Container,
  Notice,
  PageError,
  PageHero,
  PageLoading,
} from "@/components/ui/page";
import { useWorkShell } from "@/components/work-shell";
import { getApi } from "@/data/api";
import { useAudience } from "@/data/audience";
import { useQuery } from "@/data/use-query";
import { ReadAloud } from "@/features/agent/voice";
import { WhereMoney } from "@/features/agent/where-money";
import { EvidenceFor, useCaseEvidence } from "@/features/evidence/case-evidence";
import {
  escrowApi,
  formatCents,
  plainWait,
  type EscrowTranche,
  type PublicEscrow,
  type RepairBudget,
} from "./api";
import {
  ChainRecord,
  FundForm,
  SandboxBadge,
  SchoolBudget,
  SweepCard,
  TrancheCard,
  spokenSummary,
  useLocalClock,
} from "./escrow-screen";
import { ExceptionsFor, useRepairExceptions } from "./exceptions";

/** Where a step stands. `ended` is a check whose money went back to the funder. */
type StepState = "done" | "now" | "later" | "ended";

const STATE_WORD: Record<StepState, string> = {
  done: "Done",
  now: "Now",
  later: "Not yet",
  ended: "Ended",
};

const CHECK_STATE: Record<EscrowTranche["state"], string> = {
  Pending: "Waiting for the contractor to ask for it",
  Claimed: "Asked for. Waiting for the reviewer",
  Verified: "Signed by the reviewer. Waiting time running",
  Disputed: "The school objected. Frozen until BonaWork decides",
  Released: "Released",
  Refunded: "Went back to the funder",
};

function checkStep(
  tranche: EscrowTranche | null,
  funded: boolean,
  before: EscrowTranche | null,
): StepState {
  if (!tranche || !funded) return "later";
  if (tranche.state === "Released") return "done";
  if (tranche.state === "Refunded") return "ended";
  if (before && before.state === "Refunded") return "ended";
  if (before && before.state !== "Released") return "later";
  return "now";
}

/**
 * One step of the repair. The live step is open; the others open on a tap.
 * The dot and the line down the side show how far the repair has come.
 */
function Step({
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

function BudgetSummary({ budget }: { budget: RepairBudget }) {
  return (
    <div className="flex flex-col gap-3">
      <ul className="border-t border-line">
        {budget.lines.map((line, i) => (
          <li
            key={`${line.description}-${i}`}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line py-2"
          >
            <span>
              {line.quantity > 1 ? `${line.quantity} × ` : ""}
              {line.description}
            </span>
            <span className="font-mono tabular-nums">
              {formatCents(line.unitPriceCents * line.quantity)}
            </span>
          </li>
        ))}
      </ul>
      <p>
        Check 1 (materials on site) is {formatCents(budget.materialsCents)}, due within{" "}
        {budget.check1Days} days of the money being locked. Check 2 (work done) is{" "}
        {formatCents(budget.completionCents)}, due within {budget.check2Days} days.
      </p>
    </div>
  );
}

/** The repair's own page: `/issues/:id/escrow`. One repair, step by step. */
export function EscrowScreen() {
  const { issueId } = useParams<{ issueId: string }>();
  const audience = useAudience();
  const role = audience.status === "ready" ? audience.role : null;
  const shell = useWorkShell();
  const now = useLocalClock();
  const issue = useQuery(`issue:${issueId}`, () => getApi().getIssue(issueId));
  const escrow = useQuery(`escrow:${issueId}`, () => escrowApi.get(issueId));
  const budget = useQuery(`budget:${issueId}`, () =>
    escrowApi.budget(issueId).catch(() => null),
  );
  const evidence = useCaseEvidence(issueId);
  const exceptions = useRepairExceptions(
    issueId,
    escrow.data ? escrow.data.transactions.length : -1,
  );

  if (escrow.error) return <PageError onRetry={escrow.reload} />;
  if (escrow.data === undefined || budget.data === undefined) return <PageLoading />;

  const e: PublicEscrow | null = escrow.data;
  const b = budget.data;
  const funded = e?.funded === true;
  const t0 = e?.tranches?.[0] ?? null;
  const t1 = e?.tranches?.[1] ?? null;
  const issueText = issue.data ? `${issue.data.title}. ${issue.data.description}` : "";
  const title = issue.data?.title ?? "Repair";
  const reload = () => {
    escrow.reload();
    budget.reload();
  };

  const jobState: StepState = b ? "done" : "now";
  const moneyState: StepState = funded ? "done" : b ? "now" : "later";
  const check1 = checkStep(t0, funded, null);
  const check2 = checkStep(t1, funded, t0);
  const total = e ? e.totalLabel : b ? formatCents(b.totalCents) : null;

  const steps = (
    <ol className="flex flex-col" data-testid="repair-steps">
      <Step
        testId="step-job"
        title="Job and prices"
        state={jobState}
        summary={
          b
            ? `The school confirmed the job at ${formatCents(b.totalCents)}.`
            : "The school has not confirmed the job and its prices yet."
        }
      >
        {b ? <BudgetSummary budget={b} /> : null}
        {role === "school_admin" && !e ? (
          <SchoolBudget
            issueId={issueId}
            issueText={issueText}
            budget={b}
            onSaved={budget.reload}
          />
        ) : null}
        {e && b ? (
          <p className="text-sm text-muted">
            The money is locked against these prices, so they can no longer change.
          </p>
        ) : null}
      </Step>

      <Step
        testId="step-money"
        title="Money locked"
        state={moneyState}
        summary={
          funded
            ? `${e!.totalLabel} of test rand is locked for this repair.`
            : e
              ? "A funder has started locking the money and has not finished."
              : b
                ? "Waiting for a funder to lock the money."
                : "Comes after the job and prices."
        }
      >
        {!e && role === "buyer" && b ? (
          <FundForm
            key={b.confirmedAt}
            issueId={issueId}
            onDone={escrow.setData}
            existing={null}
            budget={b}
          />
        ) : null}
        {!e && role === null ? (
          <p className="text-sm text-muted">
            Funders{" "}
            <Link href={`/sign-in?next=/issues/${issueId}/escrow`} className="underline">
              sign in
            </Link>{" "}
            to fund it.
          </p>
        ) : null}
        {e && e.funded === false && role === "buyer" ? (
          <FundForm
            issueId={issueId}
            onDone={escrow.setData}
            existing={e}
            budget={null}
          />
        ) : null}
        {e ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <div>
              <dt className="text-sm text-muted">Total</dt>
              <dd className="font-mono font-medium">{e.totalLabel}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted">Held now</dt>
              <dd className="font-mono font-medium">{e.vault.label ?? "unknown"}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted">Waiting time after a sign-off</dt>
              <dd className="font-medium" data-testid="escrow-funded">
                {plainWait(e.challengeSeconds)}
              </dd>
            </div>
          </dl>
        ) : null}
        {e && e.surplus !== null && e.surplus !== "0" ? (
          <SweepCard issueId={issueId} escrow={e} onDone={escrow.reload} />
        ) : null}
        <ExceptionsFor
          state={exceptions}
          scope="job"
          issueId={issueId}
          escrow={e}
          now={now}
          onChanged={reload}
        />
      </Step>

      {([0, 1] as const).map((index) => {
        const tranche = index === 0 ? t0 : t1;
        const state = index === 0 ? check1 : check2;
        return (
          <Step
            key={index}
            testId={`step-check-${index + 1}`}
            title={index === 0 ? "Check 1: materials on site" : "Check 2: work done"}
            state={state}
            last={index === 1}
            summary={
              tranche && funded
                ? `${tranche.amountLabel}. ${
                    state === "later"
                      ? "Comes after Check 1 is released."
                      : state === "ended" && tranche.state !== "Refunded"
                        ? "Check 1 went back to the funder, so the job stopped here."
                        : `${CHECK_STATE[tranche.state]}.`
                  }`
                : index === 0
                  ? "The reviewer checks the delivered materials against the job."
                  : "The reviewer checks the finished work."
            }
          >
            {tranche && e && funded ? (
              <TrancheCard
                plain
                issueId={issueId}
                tranche={tranche}
                escrow={e}
                now={now}
                role={role}
                onChanged={escrow.reload}
              />
            ) : null}
            <ExceptionsFor
              state={exceptions}
              scope={(index + 1) as 1 | 2}
              issueId={issueId}
              escrow={e}
              now={now}
              onChanged={reload}
            />
            <EvidenceFor
              state={evidence}
              scope={index}
              title="Photos and documents for this check"
            />
          </Step>
        );
      })}
    </ol>
  );

  const body = (
    <div className="flex flex-col gap-8">
      {e ? <SandboxBadge /> : null}
      {e?.chainError ? (
        <Notice tone="warning" icon="alert" title="Could not read Solana">
          <p>{e.chainError}</p>
        </Notice>
      ) : null}
      {steps}

      <EvidenceFor
        state={evidence}
        scope="job"
        title="The problem, quotations and payment documents"
      />

      {e ? (
        <details className="group rounded-2xl border border-line bg-surface p-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold [&::-webkit-details-marker]:hidden">
            The record on Solana devnet
            <Icon
              name="chevronDown"
              className="size-5 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
            />
          </summary>
          <div className="mt-5 flex flex-col gap-5">
            {e.tranches ? <ReadAloud text={spokenSummary(e)} /> : null}
            {!e.legacy ? <WhereMoney escrow={e.escrow.address} /> : null}
            <ChainRecord escrow={e} />
            <Button variant="quiet" onClick={escrow.reload} className="self-start">
              <Icon name="clock" className="size-4" />
              Read Solana again
            </Button>
          </div>
        </details>
      ) : null}
    </div>
  );

  if (shell) {
    return (
      <div className="page-wrap flex max-w-[820px] flex-col gap-8 py-10 sm:py-14">
        <header className="flex flex-col gap-2">
          <p className="text-muted">
            {issue.data ? `${issue.data.schoolName}, ${issue.data.reference}` : "Repair"}
          </p>
          <h1 className="text-4xl leading-none font-bold tracking-[-0.045em]">{title}</h1>
          {total ? <p className="text-lg text-muted">{total} of test rand.</p> : null}
        </header>
        {body}
      </div>
    );
  }
  return (
    <>
      <PageHero
        back={{ href: `/issues/${issueId}`, label: title }}
        eyebrow="Solana devnet, test rand"
        title="This repair, step by step"
        intro="Test rand is held for this repair. The reviewer makes two checks; each one releases its part."
      />
      <Container size="narrow">{body}</Container>
    </>
  );
}
