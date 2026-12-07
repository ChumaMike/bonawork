"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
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
import { useSession } from "@/data/session";
import { useQuery, type QueryState } from "@/data/use-query";
import type { ChecklistRequest, ReviewRecord } from "@/features/agent/contracts";
import { escrowApi, formatCents, type RepairBudget } from "@/features/escrow/api";
import { SchoolBudget } from "@/features/escrow/escrow-screen";
import { Step, type StepState } from "@/features/escrow/step";
import {
  EvidenceFor,
  useCaseEvidence,
  type CaseEvidenceState,
} from "@/features/evidence/case-evidence";
import { fileUrl, formatWhen } from "@/features/evidence/upload";
import { repairsApi } from "@/features/repairs/api";
import type { CheckView, Commitment, PaymentsView, Transfer } from "./api";
import { BankChecklist, forgetDraft, readDraft } from "./checklist";
import {
  CommitForm,
  NoteForm,
  NotHeld,
  ReceivedForm,
  SentForm,
  StartForm,
  useAct,
} from "./forms";

/** Where a check stands, in one sentence that also says who acts next. */
export function checkSentence(check: CheckView, index: 0 | 1, started: boolean): string {
  const late = check.late ? " It is late." : "";
  switch (check.state) {
    case "payment_due":
      return `Payment due${check.payBy ? ` by ${formatWhen(check.payBy)}` : ""}. The funder pays next.${late}`;
    case "funder_says_sent":
      return "The funder says they sent the money. The contractor looks in their account next.";
    case "contractor_confirmed":
      return "The contractor confirmed the money arrived.";
    case "problem_reported":
      return `There is a problem with this payment. The funder acts next.${late}`;
  }
  switch (check.work) {
    case "ended":
      return "Stopped. This check will not be paid.";
    case "asked":
      return check.next === "school"
        ? "The contractor says the work is done. The school confirms it next."
        : "The contractor asked for this check. The reviewer visits next.";
    case "fix_needed":
      return "Not approved yet. The contractor puts it right and asks again.";
    case "signed":
      return `Signed by the reviewer. The school can object until ${
        check.objectUntil ? formatWhen(check.objectUntil) : "the waiting time ends"
      }. Then the payment is due.`;
    case "objected":
      return "The school objected. Nothing is due until BonaWork decides.";
    default:
      if (!started) return "Opens when the contractor starts.";
      return check.next === "contractor"
        ? `Waiting for the contractor to ask for it${check.deadline ? `, by ${formatWhen(check.deadline)}` : ""}.`
        : `Opens when the contractor confirms the Check ${index} money arrived.`;
  }
}

const stepOf = (check: CheckView | undefined): StepState => {
  if (!check) return "later";
  if (check.work === "ended") return "ended";
  if (check.state === "contractor_confirmed") return "done";
  return check.next === null && check.work === "waiting" ? "later" : "now";
};

const KIND: Record<string, string> = {
  committed: "The funder committed to pay",
  started: "The contractor is starting",
  ended: "Stopped",
  asked: "The contractor asked for the check",
  rejected: "Not approved yet",
  signed: "The reviewer signed",
  objected: "The school objected",
  decided: "BonaWork decided the objection",
  payment_due: "The payment became due",
  sent: "The funder says they sent the money",
  cannot_pay: "The funder cannot pay yet",
  received: "The contractor said what arrived",
  not_received: "The contractor says the money is not there",
  reminded_late: "Reminder: the payment is late",
  reminded_silent: "Reminder: did the money arrive?",
  reminded_undecided: "Reminder: the objection is undecided",
};

function History({ history }: { history: NonNullable<PaymentsView["history"]> }) {
  return (
    <details className="rounded-2xl border border-line bg-surface p-5">
      <summary className="min-h-11 cursor-pointer content-center font-semibold">
        What happened, step by step
      </summary>
      <div className="mt-4 flex flex-col gap-4">
        {history.intact ? null : (
          <Notice tone="danger" icon="alert" title="This record was changed">
            <p>An entry does not match the ones around it. Tell BonaWork.</p>
          </Notice>
        )}
        <ol className="border-t border-line" data-testid="payment-history">
          {history.entries.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-1 border-b border-line py-3">
              <p className="font-medium">
                {KIND[entry.kind] ?? entry.kind}
                {entry.check ? ` (Check ${entry.check})` : ""}
              </p>
              <p className="text-sm text-muted">
                {entry.by}, {formatWhen(entry.at)}
              </p>
              {entry.text ? <p className="whitespace-pre-line">{entry.text}</p> : null}
            </li>
          ))}
        </ol>
        {history.code ? (
          <p className="text-sm text-muted">
            Record code{" "}
            <span className="font-mono break-all text-ink">
              {history.code.slice(0, 16)}
            </span>
            . Write it down with today&apos;s date. It can later show if this record was
            rewritten.
          </p>
        ) : null}
      </div>
    </details>
  );
}

function Payments({ transfers }: { transfers: Transfer[] }) {
  if (transfers.length === 0) return null;
  return (
    <ul className="border-t border-line" data-testid="transfers">
      {transfers.map((t) => (
        <li key={t.id} className="flex flex-col gap-1 border-b border-line py-3">
          <p>
            {t.evidenceId
              ? `The funder says they sent ${formatCents(t.amountCents)}${t.sentOn ? ` on ${t.sentOn}` : ""}.`
              : "The funder did not record this payment."}{" "}
            {t.receivedCents === null
              ? "The contractor has not answered yet."
              : t.receivedCents === 0
                ? "The contractor says it is not in their account."
                : `The contractor says ${formatCents(t.receivedCents)} arrived.`}
          </p>
          <p className="text-sm text-muted">
            {t.reference ? `Reference ${t.reference}. ` : ""}
            {t.evidenceId ? (
              <a
                className="underline"
                href={fileUrl(t.evidenceId)}
                target="_blank"
                rel="noreferrer"
              >
                Open the proof
              </a>
            ) : null}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** The reviewer's checklist and signature for one check. */
export function BankReview({
  issueId,
  index,
  deal,
  budget,
  issue,
  onDone,
}: {
  issueId: string;
  index: 0 | 1;
  deal: Commitment;
  budget: RepairBudget | null;
  issue: { reference: string; createdAt: string };
  onDone: (view: PaymentsView) => void;
}) {
  const { session } = useSession();
  // One draft per person, check and round: a new round starts a new checklist.
  const draftKey = [
    session?.user.id,
    issueId,
    deal.committedAt,
    index,
    deal.checks[index].claims,
  ].join(":");
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const { act, busy, error } = useAct(issueId, (view) => {
    forgetDraft(draftKey);
    onDone(view);
  });
  const unfinished = draft?.rows.some((i) => i.result === "not_checked") ?? false;
  const failed = draft?.rows.some((i) => i.result === "fail") ?? false;
  const lines = (budget?.lines ?? [])
    .filter((l) => index === 1 || l.kind === "material")
    .map((l, i) => ({
      lineId: `line-${i + 1}`,
      description: l.description,
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents,
    }));
  const files = deal.evidence[index];
  const request: ChecklistRequest = {
    milestone:
      index === 0
        ? "The delivered materials match the job."
        : "The work is finished and working.",
    stage: index === 0 ? "materials" : "completion",
    lines,
    priceFlags: [],
  };
  function sign() {
    if (!draft) return;
    const review: ReviewRecord = {
      version: 1,
      caseRef: issue.reference,
      stage: request.stage,
      milestone: request.milestone,
      items: draft.rows.map(({ id, text, lineId, origin, result, note }) => ({
        id,
        text,
        lineId,
        origin,
        result,
        note,
      })),
      photoWarnings: draft.warnings,
      reviewedAt: new Date().toISOString(),
    };
    void act({ action: "sign", index, review, evidence: files });
  }
  return (
    <div className="flex flex-col gap-4" data-testid="bank-review">
      <h3 className="text-lg font-semibold">
        Check {index + 1}: {index === 0 ? "materials on site" : "work done"}
      </h3>
      <BankChecklist
        draftKey={draftKey}
        draft={draft}
        onChange={setDraft}
        request={request}
        files={files}
        caseRef={issue.reference}
        caseOpenedAt={issue.createdAt}
      />
      <p className="text-sm text-muted">
        Your signature covers the checklist and the {files.length}{" "}
        {files.length === 1 ? "file" : "files"} on this check. The funder pays on the
        strength of it, so sign only what you saw yourself.
      </p>
      {failed ? (
        <p className="font-medium text-danger">
          A check failed, so this cannot be signed. Write below what must be put right.
        </p>
      ) : unfinished ? (
        <p className="font-medium text-danger">Some checks are still not checked.</p>
      ) : null}
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <Button loading={busy} disabled={!draft || failed || unfinished} onClick={sign}>
        Sign Check {index + 1}
      </Button>
    </div>
  );
}

/** Everything one person can do on one check, and nothing that is not theirs. */
function CheckActions({
  issueId,
  index,
  deal,
  budget,
  issue,
  evidence,
  isSchool,
  onDone,
  onReload,
}: {
  issueId: string;
  index: 0 | 1;
  deal: Commitment;
  budget: RepairBudget | null;
  issue: { reference: string; createdAt: string } | null;
  evidence: CaseEvidenceState;
  isSchool: boolean;
  onDone: (view: PaymentsView) => void;
  onReload: () => void;
}) {
  const can = new Set(deal.can.checks[index]);
  const check = deal.checks[index];
  const transfers = (deal.transfers ?? []).filter((t) => t.index === index);
  const owedCents = Math.max(0, check.amountCents - check.receivedCents);
  const extraCents = check.receivedCents - check.amountCents;
  const last = transfers.filter((t) => t.receivedCents !== 0).at(-1);
  const props = { issueId, onDone };
  const name = `Check ${index + 1}`;
  return (
    <>
      <Payments transfers={transfers} />
      {deal.transfers && check.state === "problem_reported" && check.receivedCents > 0 ? (
        <p className="font-medium">{formatCents(owedCents)} is still owed.</p>
      ) : null}
      {deal.transfers && extraCents > 0 ? (
        <p className="font-medium">
          {formatCents(extraCents)} too much arrived. The funder and the contractor settle
          this directly.
        </p>
      ) : null}
      {can.has("ask") ? (
        <NoteForm
          {...props}
          testId="ask-form"
          title={
            check.work === "fix_needed" ? `Ask for ${name} again` : `Ask for ${name}`
          }
          lead="Add photos or documents for this check below first. Then ask."
          label={
            check.work === "fix_needed"
              ? "What did you put right?"
              : index === 0
                ? "What was delivered?"
                : "What was done, and is it working?"
          }
          choices={[
            {
              text: `Ask for ${name}`,
              request: (note) => ({ action: "ask", index, note }),
            },
          ]}
        />
      ) : null}
      {isSchool && check.work === "asked" && check.next === "school" ? (
        <FinishedForm issueId={issueId} onDone={onReload} />
      ) : null}
      {can.has("sign") && issue ? (
        <BankReview
          key={`${check.work}-${deal.evidence[index].length}`}
          {...props}
          index={index}
          deal={deal}
          budget={budget}
          issue={issue}
        />
      ) : null}
      {can.has("reject") ? (
        <NoteForm
          {...props}
          testId="reject-form"
          title="Not right yet?"
          lead="If what you saw does not match the job, do not sign. The contractor puts it right and asks again."
          label="What must be put right?"
          choices={[
            {
              text: "Record: not approved yet",
              request: (note) => ({ action: "reject", index, note }),
            },
          ]}
        />
      ) : null}
      {can.has("sent") ? (
        <SentForm
          key={owedCents}
          {...props}
          index={index}
          owedCents={owedCents}
          reference={issue?.reference ?? ""}
          evidence={evidence}
          transfers={deal.transfers ?? []}
        />
      ) : null}
      {can.has("cannot_pay") ? (
        <NoteForm
          {...props}
          testId="cannot-pay-form"
          title="Cannot pay yet?"
          lead="Say why, for example if you could not confirm the account. The contractor and BonaWork are told. You still owe the money."
          label="Why can you not pay yet?"
          choices={[
            {
              text: "Tell them I cannot pay yet",
              request: (note) => ({ action: "cannot_pay", index, note }),
            },
          ]}
        />
      ) : null}
      {can.has("received") ? (
        <ReceivedForm
          key={`${transfers.length}-${check.state}`}
          {...props}
          index={index}
          owedCents={owedCents}
          transfers={transfers}
        />
      ) : null}
      {can.has("not_received") && last ? (
        <NoteForm
          {...props}
          testId="not-received-form"
          title={
            last.receivedCents === null ? "It is not there?" : "Was the money taken back?"
          }
          lead="The funder and BonaWork are told. If it arrives later, you can still confirm it."
          label="What do you see in your account?"
          choices={[
            {
              text: "The money is not in my account",
              danger: true,
              request: (note) => ({
                action: "not_received",
                index,
                transferId: last.id,
                note,
              }),
            },
          ]}
        />
      ) : null}
      {can.has("object") ? (
        <NoteForm
          {...props}
          testId="object-form"
          title={`Object to ${name}`}
          lead="If the materials or the work are not what was agreed, object now. Nothing is due for this check until BonaWork decides."
          label="What is wrong?"
          choices={[
            {
              text: `Object to ${name}`,
              danger: true,
              request: (note) => ({ action: "object", index, note }),
            },
          ]}
        />
      ) : null}
      {can.has("decide") ? (
        <NoteForm
          {...props}
          testId="decide-form"
          title={`Decide the objection to ${name}`}
          lead="Read the school's words in the history below and look at the files. You cannot make a payment due from here."
          label="The reason for your decision"
          choices={[
            {
              text: "Send back to the reviewer",
              request: (note) => ({ action: "decide", index, outcome: "recheck", note }),
            },
            {
              text: "This check will not be paid",
              danger: true,
              request: (note) => ({ action: "decide", index, outcome: "not_owed", note }),
            },
          ]}
        />
      ) : null}
    </>
  );
}

/** The school says the job is finished. Only then can the reviewer sign Check 2. */
function FinishedForm({ issueId, onDone }: { issueId: string; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    if (!note.trim()) return setError("Say in a sentence what was done.");
    setBusy(true);
    setError(null);
    try {
      await repairsApi.confirmFinished(issueId, note);
      onDone();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "That did not go through. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      data-testid="finished-form"
      noValidate
      className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 sm:p-5"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <h3 className="text-lg font-semibold">Is the job finished?</h3>
      <p className="text-muted">
        This is your word, not proof: the reviewer still checks it. If the work is not
        right, do not confirm.
      </p>
      <label className="flex flex-col gap-1.5 font-medium">
        What was done?
        <textarea
          className="min-h-24 w-full rounded-xl border border-line-strong bg-surface px-4 py-3 font-normal"
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" loading={busy}>
        Confirm the job is finished
      </Button>
    </form>
  );
}

/**
 * The repair's own page when the funder pays straight from their bank: the
 * job, the commitment and the two checks, each with the one thing the person
 * looking can do.
 */
export function BankRepairScreen({
  issueId,
  payments,
}: {
  issueId: string;
  payments: QueryState<PaymentsView>;
}) {
  const audience = useAudience();
  const role = audience.status === "ready" ? audience.role : null;
  const shell = useWorkShell();
  const issue = useQuery(`issue:${issueId}`, () => getApi().getIssue(issueId));
  const budget = useQuery(`budget:${issueId}`, () => escrowApi.budget(issueId));
  const evidence = useCaseEvidence(issueId);
  const steps = useRef<HTMLOListElement>(null);
  const [saved, setSaved] = useState("");
  if (budget.error) return <PageError onRetry={budget.reload} />;
  // The payment reference and the checklist both come from the report.
  if (issue.error) return <PageError onRetry={issue.reload} />;
  if (!payments.data || budget.data === undefined || !issue.data) return <PageLoading />;

  const { offer, commitment: deal, history } = payments.data;
  const b = budget.data;
  const title = issue.data?.title ?? "Repair";
  const done = (view: PaymentsView) => {
    payments.setData(view);
    // The form that was sent is gone: say so, and start again at the steps.
    setSaved("Saved. The steps show who acts next.");
    steps.current?.focus();
  };
  const reload = () => {
    payments.reload();
    issue.reload();
  };

  const body = (
    <div className="flex flex-col gap-8">
      <p role="status" className="sr-only">
        {saved}
      </p>
      <ol
        ref={steps}
        tabIndex={-1}
        aria-label="The steps of this repair"
        className="flex flex-col outline-none"
        data-testid="bank-steps"
      >
        <Step
          testId="step-job"
          title="Job and prices"
          state={b ? "done" : "now"}
          summary={
            b
              ? `The school confirmed the job at ${formatCents(b.totalCents)}.`
              : "The school has not confirmed the job and its prices yet."
          }
        >
          {b ? (
            <ul className="border-t border-line">
              {b.lines.map((line, i) => (
                <li
                  key={`${line.description}-${i}`}
                  className="flex flex-wrap justify-between gap-x-4 border-b border-line py-2"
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
          ) : null}
          {role === "school_admin" && !deal ? (
            <SchoolBudget
              bank
              issueId={issueId}
              issueText={
                issue.data ? `${issue.data.title}. ${issue.data.description}` : ""
              }
              budget={b}
              onSaved={budget.reload}
            />
          ) : null}
          {deal ? (
            <p className="text-sm text-muted">
              A funder committed to these prices, so they can no longer change.
            </p>
          ) : null}
        </Step>

        <Step
          testId="step-commitment"
          title="The funder's commitment"
          state={
            deal
              ? deal.started
                ? "done"
                : "now"
              : payments.data.committed
                ? "done"
                : b
                  ? "now"
                  : "later"
          }
          summary={
            deal
              ? deal.started
                ? `The funder committed to pay ${formatCents(deal.totalCents)}. The contractor has started.`
                : `The funder committed to pay ${formatCents(deal.totalCents)}. The contractor reads the terms next.`
              : payments.data.committed
                ? "A funder has committed to pay. Only the people on this repair see the details."
                : offer
                  ? "Waiting for a funder to commit."
                  : b
                    ? "Waiting for the school to name a contractor and a funder to commit."
                    : "Comes after the job and prices."
          }
        >
          {offer ? (
            <CommitForm
              key={offer.offerHash}
              issueId={issueId}
              onDone={done}
              offer={offer}
            />
          ) : null}
          {role === null ? (
            <p className="text-sm text-muted">
              <Link
                href={`/sign-in?next=/issues/${issueId}/escrow`}
                className="underline"
              >
                Sign in
              </Link>{" "}
              if you work on this repair or want to fund it.
            </p>
          ) : null}
          {deal?.can.start ? (
            <StartForm issueId={issueId} onDone={done} deal={deal} />
          ) : deal ? (
            <NotHeld />
          ) : null}
          {deal?.can.end ? (
            <NoteForm
              issueId={issueId}
              onDone={done}
              testId="end-form"
              title={deal.can.end === "withdraw" ? "Withdraw" : "Stop this repair"}
              lead={
                deal.can.end === "withdraw"
                  ? "Work has not started, so this commitment can end now. The repair can then be funded again."
                  : "This stops the checks that are not due yet. A payment that is already due must still be paid."
              }
              label="Why?"
              choices={[
                {
                  text:
                    deal.can.end === "withdraw"
                      ? "End the commitment"
                      : "Stop the repair",
                  danger: true,
                  request: (note) => ({ action: "end", note }),
                },
              ]}
            />
          ) : null}
        </Step>

        {([0, 1] as const).map((index) => {
          const check = deal?.checks[index];
          return (
            <Step
              key={index}
              testId={`step-check-${index + 1}`}
              title={index === 0 ? "Check 1: materials on site" : "Check 2: work done"}
              state={deal && !deal.started && !deal.ended ? "later" : stepOf(check)}
              last={index === 1}
              summary={
                check
                  ? `${formatCents(check.amountCents)}. ${checkSentence(check, index, deal!.started)}`
                  : index === 0
                    ? "The reviewer checks the delivered materials against the job."
                    : "The reviewer checks the finished work."
              }
            >
              {deal ? (
                <CheckActions
                  issueId={issueId}
                  index={index}
                  deal={deal}
                  budget={b}
                  issue={issue.data ?? null}
                  evidence={evidence}
                  isSchool={role === "school_admin"}
                  onDone={done}
                  onReload={reload}
                />
              ) : null}
              <EvidenceFor
                state={evidence}
                scope={index}
                title="Photos and documents for this check"
              />
            </Step>
          );
        })}
      </ol>
      <EvidenceFor
        state={evidence}
        scope="job"
        title="The problem, quotations and other documents"
      />
      {history ? <History history={history} /> : null}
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
        </header>
        {body}
      </div>
    );
  }
  return (
    <>
      <PageHero
        back={{ href: `/issues/${issueId}`, label: title }}
        title="This repair, step by step"
        intro="The funder pays the contractor straight from their bank. A reviewer makes two checks first."
      />
      <Container size="narrow">{body}</Container>
    </>
  );
}
