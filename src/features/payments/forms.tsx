"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/page";
import {
  EscrowApiError,
  formatCents,
  plainWait,
  randToCents,
} from "@/features/escrow/api";
import type { CaseEvidenceState } from "@/features/evidence/case-evidence";
import {
  paymentsApi,
  type Commitment,
  type Offer,
  type PaymentRequest,
  type PaymentsView,
  type Transfer,
} from "./api";

export type Act = (request: PaymentRequest) => Promise<void>;

/**
 * Sends one step. The request id stays the same until the step is saved, so
 * pressing the button again after a dropped connection cannot act twice.
 */
export function useAct(issueId: string, onDone: (view: PaymentsView) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const act: Act = async (request) => {
    setBusy(true);
    setError(null);
    requestId.current ??= crypto.randomUUID();
    try {
      const view = await paymentsApi.act(issueId, requestId.current, request);
      requestId.current = null;
      onDone(view);
    } catch (caught) {
      setError(
        caught instanceof EscrowApiError
          ? caught.message
          : "That did not go through. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };
  return { act, busy, error, setError };
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="font-medium text-danger">
      {error}
    </p>
  ) : null;
}

function Panel({
  testId,
  title,
  children,
  onSubmit,
}: {
  testId: string;
  title: string;
  children: ReactNode;
  onSubmit: () => void;
}) {
  return (
    <form
      data-testid={testId}
      noValidate
      className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-5"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <h3 className="text-lg font-semibold">{title}</h3>
      {children}
    </form>
  );
}

function Tick({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1">
      <input
        type="checkbox"
        className="mt-1 size-5 shrink-0 accent-brand"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

/** What both the funder and the contractor must know before they go on. */
export function NotHeld() {
  return (
    <Notice icon="alert" tone="warning" title="No money is held for this repair">
      <p>
        The funder keeps the money and promises to pay the contractor straight from their
        bank. The funder could still fail to pay, and BonaWork cannot make them.
      </p>
    </Notice>
  );
}

type FormProps = { issueId: string; onDone: (view: PaymentsView) => void };

/** The funder reads the terms and commits. */
export function CommitForm({ issueId, onDone, offer }: FormProps & { offer: Offer }) {
  const [understood, setUnderstood] = useState(false);
  const { act, busy, error, setError } = useAct(issueId, onDone);
  return (
    <Panel
      testId="commit-form"
      title="Commit to pay for this repair"
      onSubmit={() =>
        understood
          ? void act({ action: "commit", offerHash: offer.offerHash, understood: true })
          : setError("Tick the box to show you have read the terms.")
      }
    >
      <NotHeld />
      <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-3">
        {[
          ["Check 1: materials on site", formatCents(offer.amounts[0])],
          ["Check 2: work done", formatCents(offer.amounts[1])],
          ["Total to the contractor", formatCents(offer.totalCents)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="font-mono font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <ul className="flex list-disc flex-col gap-1.5 pl-5">
        <li>You pay {offer.contractor}. The school named them.</li>
        <li>
          A reviewer visits the school for each check. After they sign, the school has{" "}
          {plainWait(offer.challengeSeconds)} to object.
        </li>
        <li>
          If the school does not object, you pay that check within {offer.payDays} days.
        </li>
        <li>
          You can withdraw until the contractor says they are starting. After that, only
          if they miss a deadline.
        </li>
        {offer.feeCents > 0 ? (
          <li>
            BonaWork&apos;s fee is {formatCents(offer.feeCents)}, invoiced to you
            separately. It does not come off the contractor&apos;s money.
          </li>
        ) : null}
      </ul>
      <Tick checked={understood} onChange={setUnderstood}>
        I will pay {formatCents(offer.totalCents)} on these terms.
      </Tick>
      <ErrorLine error={error} />
      <Button type="submit" loading={busy}>
        Commit to pay
      </Button>
    </Panel>
  );
}

/** The contractor reads the same warning and says they are starting. */
export function StartForm({ issueId, onDone, deal }: FormProps & { deal: Commitment }) {
  const [understood, setUnderstood] = useState(false);
  const { act, busy, error, setError } = useAct(issueId, onDone);
  return (
    <Panel
      testId="start-form"
      title="Before you start"
      onSubmit={() =>
        understood
          ? void act({ action: "start", understood: true })
          : setError("Tick the box to show you have read this.")
      }
    >
      <NotHeld />
      <p>
        Check 1 is {formatCents(deal.checks[0].amountCents)}, for materials on site. Check
        2 is {formatCents(deal.checks[1].amountCents)}, for the finished work. Each is due
        after the reviewer signs and the school has had {plainWait(deal.challengeSeconds)}{" "}
        to object. The funder then has {deal.payDays} days to pay. You buy the materials
        before the first payment.
      </p>
      <Tick checked={understood} onChange={setUnderstood}>
        I understand the funder could fail to pay, and I want to start.
      </Tick>
      <ErrorLine error={error} />
      <Button type="submit" loading={busy}>
        I am starting
      </Button>
    </Panel>
  );
}

type Choice = {
  text: string;
  danger?: boolean;
  request: (note: string) => PaymentRequest;
};

/** A step that needs a reason in the person's own words. */
export function NoteForm({
  issueId,
  onDone,
  testId,
  title,
  lead,
  label,
  choices,
}: FormProps & {
  testId: string;
  title: string;
  lead: string;
  label: string;
  choices: Choice[];
}) {
  const [text, setText] = useState("");
  const id = useId();
  const { act, busy, error, setError } = useAct(issueId, onDone);
  const go = (choice: Choice) =>
    text.trim().length < 10
      ? setError("Write at least a sentence, so the others understand.")
      : void act(choice.request(text.trim()));
  return (
    <Panel testId={testId} title={title} onSubmit={() => go(choices[0])}>
      <p className="text-muted">{lead}</p>
      <Field id={id} label={label}>
        <Textarea
          id={id}
          rows={3}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <ErrorLine error={error} />
      <div className="flex flex-wrap gap-3">
        {choices.map((choice, i) => (
          <Button
            key={choice.text}
            type={i === 0 ? "submit" : "button"}
            variant={choice.danger ? "danger" : i === 0 ? "primary" : "secondary"}
            loading={busy}
            onClick={i === 0 ? undefined : () => go(choice)}
          >
            {choice.text}
          </Button>
        ))}
      </div>
    </Panel>
  );
}

const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });

/** The funder pays from their own bank, then records it here. */
export function SentForm({
  issueId,
  onDone,
  index,
  owedCents,
  reference,
  evidence,
  transfers,
}: FormProps & {
  index: 0 | 1;
  owedCents: number;
  /** The repair's reference, to use on the EFT. */
  reference: string;
  evidence: CaseEvidenceState;
  transfers: Transfer[];
}) {
  const id = useId();
  const own = `${reference} C${index + 1}`;
  const [phoned, setPhoned] = useState(false);
  const [amount, setAmount] = useState((owedCents / 100).toFixed(2));
  const [ref, setRef] = useState(own);
  const [sentOn, setSentOn] = useState(today);
  const [differs, setDiffers] = useState(false);
  const { act, busy, error, setError } = useAct(issueId, onDone);
  const used = new Set(transfers.map((t) => t.evidenceId));
  const proofs = (evidence.evidence?.items ?? []).filter(
    (item) =>
      item.document === "payment_document" &&
      item.milestone === index &&
      item.yours &&
      !used.has(item.id),
  );
  const [chosen, setChosen] = useState("");
  const proof = proofs.find((p) => p.id === chosen) ?? proofs.at(-1);
  const sending = evidence.queue.some((q) => q.state !== "failed");
  const failed = evidence.queue.find((q) => q.state === "failed");
  const cents = Number(randToCents(amount) ?? 0);

  function submit() {
    if (!phoned)
      return setError("Confirm the account by phone first, then tick the box.");
    if (!cents) return setError("Enter the amount in rand, for example 3000.00.");
    if (!proof) return setError("Add your proof of payment first.");
    void act({
      action: "sent",
      index,
      evidenceId: proof.id,
      amountCents: cents,
      reference: ref,
      sentOn,
      accountConfirmed: true,
      amountDiffers: differs,
    });
  }

  return (
    <Panel testId="sent-form" title={`Pay ${formatCents(owedCents)}`} onSubmit={submit}>
      <Notice icon="alert" tone="warning" title="Check the account before you pay">
        <p>
          Use the bank details on the contractor&apos;s own invoice. Phone them on a
          number you already have, not one from the invoice or an email, and read the
          account number back. BonaWork never sends bank details. If a message says the
          account changed, do not pay.
        </p>
      </Notice>
      <Tick checked={phoned} onChange={setPhoned}>
        I phoned the contractor on a number I already had, and they confirmed the account.
      </Tick>
      <p>
        Pay by EFT from your bank with the reference{" "}
        <span className="font-mono font-medium">{own}</span>. Then fill this in.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-amount`} label="Amount you sent (rand)">
          <Input
            id={`${id}-amount`}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field id={`${id}-date`} label="Date you paid">
          <Input
            id={`${id}-date`}
            type="date"
            max={today()}
            value={sentOn}
            onChange={(e) => setSentOn(e.target.value)}
          />
        </Field>
      </div>
      {cents > 0 && cents !== owedCents ? (
        <Tick checked={differs} onChange={setDiffers}>
          {formatCents(owedCents)} is owed. I really sent {formatCents(cents)}.
        </Tick>
      ) : null}
      <Field id={`${id}-ref`} label="Payment reference">
        <Input
          id={`${id}-ref`}
          maxLength={40}
          value={ref}
          onChange={(e) => setRef(e.target.value)}
        />
      </Field>
      <div className="flex flex-col gap-2">
        <Field
          id={`${id}-proof`}
          label="Proof of payment"
          hint="Cover the account numbers first. The school, the contractor and BonaWork can open it."
        >
          <input
            id={`${id}-proof`}
            type="file"
            accept="image/*,application/pdf"
            className="min-h-11 w-full text-sm"
            onChange={(e) => {
              evidence.addFiles(e.target.files, {
                document: "payment_document",
                milestone: index,
              });
              e.target.value = "";
            }}
          />
        </Field>
        {sending ? <p role="status">Sending the file…</p> : null}
        {failed ? (
          <ErrorLine error={failed.error ?? "The file could not be sent."} />
        ) : null}
        {proofs.length > 1 ? (
          <Field id={`${id}-which`} label="Which file is for this payment?">
            <Select
              id={`${id}-which`}
              value={proof?.id}
              onChange={(e) => setChosen(e.target.value)}
            >
              {proofs.map((p) => (
                <option key={p.id} value={p.id}>
                  File {p.version}
                </option>
              ))}
            </Select>
          </Field>
        ) : proof ? (
          <p className="text-sm text-st-verified">File {proof.version} is attached.</p>
        ) : null}
      </div>
      <ErrorLine error={error} />
      <Button type="submit" loading={busy} disabled={sending}>
        I have sent the money
      </Button>
      <p className="text-sm text-muted">
        The contractor then looks in their account and says what arrived.
      </p>
    </Panel>
  );
}

/** The contractor looks in their own account and says what arrived. */
export function ReceivedForm({
  issueId,
  onDone,
  index,
  owedCents,
  transfers,
}: FormProps & { index: 0 | 1; owedCents: number; transfers: Transfer[] }) {
  const id = useId();
  const mine = transfers.filter((t) => t.index === index);
  const open =
    mine.find((t) => t.receivedCents === null) ??
    mine.filter((t) => t.receivedCents === 0).at(-1) ??
    null;
  const [amount, setAmount] = useState(
    ((open?.amountCents ?? owedCents) / 100).toFixed(2),
  );
  const [looked, setLooked] = useState(false);
  const { act, busy, error, setError } = useAct(issueId, onDone);

  function submit() {
    const cents = Number(randToCents(amount) ?? 0);
    if (!cents) return setError("Enter the amount that arrived, for example 3000.00.");
    if (!looked) return setError("Look in your bank account first, then tick the box.");
    void act({
      action: "received",
      index,
      transferId: open?.id ?? null,
      receivedCents: cents,
    });
  }

  return (
    <Panel testId="received-form" title="Has the money arrived?" onSubmit={submit}>
      <p className="text-muted">
        {open
          ? `The funder says they sent ${formatCents(open.amountCents)}${open.sentOn ? ` on ${open.sentOn}` : ""}. `
          : `${formatCents(owedCents)} is owed. `}
        Money from another bank can take up to two working days. A proof of payment can be
        false, so look in your own account.
      </p>
      <Field id={id} label="Amount that arrived (rand)">
        <Input
          id={id}
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      <Tick checked={looked} onChange={setLooked}>
        I looked in my bank account and the money is there.
      </Tick>
      <ErrorLine error={error} />
      <Button type="submit" loading={busy}>
        Confirm what arrived
      </Button>
    </Panel>
  );
}
