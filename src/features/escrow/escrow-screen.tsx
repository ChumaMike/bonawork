"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/page";
import { solanaAddressUrl } from "@/lib/solana-explorer";
import { PollarFund, type PollarFunded } from "@/features/agent/pollar-fund";
import { RepairScout, type ConfirmedBudget } from "@/features/agent/repair-scout";
import {
  EscrowApiError,
  escrowApi,
  formatCents,
  formatWait,
  plainWait,
  randToCents,
  shortKey,
  type FundTerms,
  type RepairBudget,
  type EscrowTranche,
  type EscrowTx,
  type PublicEscrow,
} from "./api";

/**
 * Unix seconds on this device, ticking once a second. Only for countdowns:
 * the chain's clock decides when a release is allowed.
 */
export function useLocalClock() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const STATE_TEXT: Record<EscrowTranche["state"], string> = {
  Pending: "Waiting for the contractor to ask for it",
  Claimed: "Asked for. Waiting for the reviewer",
  Verified: "Signed by the reviewer. Waiting time running",
  Disputed: "The school objected. Frozen until BonaWork decides",
  Released: "Released to the payee (sandbox payout)",
  Refunded: "Refunded to the funder",
};

const STEP_TEXT: Record<EscrowTx["step"], string> = {
  create: "Escrow created",
  cash_in: "Sandbox cash-in",
  fund: "Test rand moved into the vault",
  activate: "Escrow marked funded",
  claim: "Contractor asked for a check",
  verify: "Reviewer signed a check",
  release: "Released (sandbox payout)",
  refund: "Refunded to the funder",
  sweep: "Extra money returned to the funder",
  reassign_reviewer: "Reviewer replaced (admin and school)",
  dispute: "The school objected",
  resolve_refund: "Objection decided: refunded to the funder",
  resolve_recheck: "Objection decided: back to the reviewer",
};

export function SandboxBadge() {
  return (
    <p
      data-testid="sandbox-rand"
      className="inline-flex items-center gap-2 self-start rounded-full border border-line-strong bg-surface px-3 py-1 text-sm font-semibold tracking-wide"
    >
      <Icon name="info" className="size-4" />
      Test rand · Solana devnet · no real money
    </p>
  );
}

function ErrorText({ error }: { error: EscrowApiError | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-danger">
      <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
      <span>
        {error.message}
        {error.programError ? (
          <span className="block font-mono text-xs">Program: {error.programError}</span>
        ) : null}
      </span>
    </p>
  );
}

function TxLink({ url, signature }: { url: string; signature: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-sm text-brand-strong underline underline-offset-2"
    >
      {shortKey(signature)}
      <Icon name="link" className="size-3.5" />
      <span className="sr-only">(opens Solana Explorer)</span>
    </a>
  );
}

// ------------------------------------------------------------------ fund

const WINDOWS = [
  { seconds: 60, label: "60 seconds (test setting)" },
  { seconds: 600, label: "10 minutes" },
  { seconds: 3_600, label: "1 hour" },
  { seconds: 86_400, label: "1 day" },
];

/** Pollar is offered only when its publishable key is set (inlined at build time). */
const POLLAR_ENABLED = Boolean(process.env.NEXT_PUBLIC_POLLAR_API_KEY);

const centsToRand = (cents: number) => (cents / 100).toFixed(2);

type FundMethod = "pollar" | "demo";

export function FundForm({
  issueId,
  onDone,
  existing,
  budget,
}: {
  issueId: string;
  onDone: (escrow: PublicEscrow) => void;
  existing: PublicEscrow | null;
  /** The school's confirmed Repair Scout budget, used to prefill the amounts. */
  budget: RepairBudget | null;
}) {
  const [materials, setMaterials] = useState(
    budget ? centsToRand(budget.materialsCents) : "3000",
  );
  const [completion, setCompletion] = useState(
    budget ? centsToRand(budget.completionCents) : "2000",
  );
  const [window, setWindow] = useState(60);
  const [materialsPayee, setMaterialsPayee] = useState<"contractor" | "demo_supplier">(
    "demo_supplier",
  );
  // An unfunded escrow keeps the funding route it was made with.
  const [method, setMethod] = useState<FundMethod>(
    existing
      ? existing.funder.kind === "wallet"
        ? "pollar"
        : "demo"
      : POLLAR_ENABLED
        ? "pollar"
        : "demo",
  );
  /** Pollar: the escrow made for the funder's wallet, once known. */
  const [walletEscrow, setWalletEscrow] = useState<string | null>(
    existing?.funder.kind === "wallet" ? existing.escrow.address : null,
  );
  const [pollarStarted, setPollarStarted] = useState(Boolean(walletEscrow));
  const preparedFor = useRef<string | null>(
    existing?.funder.kind === "wallet" ? existing.funder.address : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<EscrowApiError | null>(null);

  function terms(): FundTerms | null {
    const tranches = existing?.tranches;
    const a = tranches ? tranches[0].amount : randToCents(materials);
    const b = tranches ? tranches[1].amount : randToCents(completion);
    if (!a || !b) {
      setError(new EscrowApiError("Enter both amounts in rand, for example 3000.", 422));
      return null;
    }
    return {
      materials: a,
      completion: b,
      challengeSeconds: existing?.challengeSeconds ?? window,
      materialsPayee,
    };
  }

  async function submitDemo(event: FormEvent) {
    event.preventDefault();
    const t = terms();
    if (!t) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await escrowApi.fund(issueId, t));
    } catch (e) {
      setError(e as EscrowApiError);
    } finally {
      setBusy(false);
    }
  }

  function startPollar(event: FormEvent) {
    event.preventDefault();
    if (!terms()) return;
    setError(null);
    setPollarStarted(true);
  }

  /** Pollar knows the funder's wallet: make the escrow with it as funder. */
  async function onWallet(wallet: string) {
    if (preparedFor.current === wallet) return;
    if (existing?.funder.kind === "wallet" && existing.funder.address !== wallet) {
      setError(
        new EscrowApiError(
          "This escrow was made for another wallet. Sign in with that one.",
          409,
        ),
      );
      return;
    }
    const t = terms();
    if (!t) return;
    preparedFor.current = wallet;
    setError(null);
    try {
      const plan = await escrowApi.prepareWalletFunding(issueId, {
        ...t,
        funderWallet: wallet,
      });
      setWalletEscrow(plan.escrow);
    } catch (e) {
      preparedFor.current = null;
      setError(e as EscrowApiError);
    }
  }

  /** The server checked the transfer; now it checks again and activates. */
  async function onFunded(funded: PollarFunded) {
    setBusy(true);
    setError(null);
    try {
      onDone(await escrowApi.confirmWalletFunding(issueId, funded.signature));
    } catch (e) {
      setError(e as EscrowApiError);
    } finally {
      setBusy(false);
    }
  }

  const amountCents = (() => {
    if (existing) return Number(existing.total);
    const a = randToCents(materials);
    const b = randToCents(completion);
    return a && b ? Number(a) + Number(b) : 0;
  })();

  return (
    <Card data-testid="fund-escrow" className="flex flex-col gap-4">
      <h2 className="text-xl">Fund this repair</h2>
      <SandboxBadge />
      <p className="text-sm text-muted">
        The money waits in an escrow on Solana devnet. The independent reviewer makes two
        checks. Each check releases its part: materials are paid on verified delivery, the
        rest when the work is done.
      </p>
      <form
        onSubmit={method === "pollar" ? startPollar : submitDemo}
        className="flex flex-col gap-4"
      >
        {existing ? (
          <p className="text-sm">
            The escrow exists but is not funded yet. Total {existing.totalLabel}.
          </p>
        ) : (
          <>
            {budget ? (
              <p className="text-sm" data-testid="fund-from-budget">
                Amounts from the school&apos;s confirmed budget (
                {formatCents(budget.totalCents)}, split 40/60). You can change them.
              </p>
            ) : null}
            <Field id="fund-materials" label="Check 1: Materials on site (test rand)">
              <Input
                id="fund-materials"
                inputMode="decimal"
                value={materials}
                onChange={(e) => setMaterials(e.target.value)}
                disabled={pollarStarted}
                required
              />
            </Field>
            <Field
              id="fund-materials-payee"
              label="Check 1 is released to"
              hint="Set when the escrow is made. The program checks every release against it."
            >
              <Select
                id="fund-materials-payee"
                value={materialsPayee}
                disabled={pollarStarted}
                onChange={(e) =>
                  setMaterialsPayee(e.target.value as "contractor" | "demo_supplier")
                }
              >
                <option value="demo_supplier">The supplier (test key, devnet)</option>
                <option value="contractor">The contractor</option>
              </Select>
            </Field>
            <Field id="fund-completion" label="Check 2: Work done (test rand)">
              <Input
                id="fund-completion"
                inputMode="decimal"
                value={completion}
                onChange={(e) => setCompletion(e.target.value)}
                disabled={pollarStarted}
                required
              />
            </Field>
            {budget?.pilot ? (
              <p className="text-sm" data-testid="fund-pilot-times">
                After the reviewer signs a check, its money waits{" "}
                {plainWait(budget.pilot.challengeSeconds)} before it can be released. In
                that time the school can object. BonaWork sets this time for every repair.
              </p>
            ) : (
              <Field
                id="fund-window"
                label="Waiting time"
                hint="Time after a review in which a release can still be stopped."
              >
                <Select
                  id="fund-window"
                  value={window}
                  disabled={pollarStarted}
                  onChange={(e) => setWindow(Number(e.target.value))}
                >
                  {WINDOWS.map((w) => (
                    <option key={w.seconds} value={w.seconds}>
                      {w.label}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </>
        )}

        {!existing && POLLAR_ENABLED ? (
          <Field id="fund-method" label="Pay with">
            <Select
              id="fund-method"
              value={method}
              disabled={pollarStarted}
              onChange={(e) => setMethod(e.target.value as FundMethod)}
            >
              <option value="pollar">Pollar (your email, a devnet wallet)</option>
              <option value="demo">Funder (test key, devnet)</option>
            </Select>
          </Field>
        ) : null}

        <ErrorText error={error} />

        {method === "demo" ? (
          <>
            <Button type="submit" loading={busy} className="w-full">
              {existing ? "Finish funding" : "Fund with test rand"}
            </Button>
            <p className="text-sm text-muted">
              Funder test key (devnet): a key held by the server signs the transfer. This
              takes up to a minute.
            </p>
          </>
        ) : !pollarStarted ? (
          <Button type="submit" className="w-full">
            Pay with Pollar
          </Button>
        ) : null}
      </form>

      {method === "pollar" && pollarStarted ? (
        <div className="flex flex-col gap-2" data-testid="pollar-fund">
          <PollarFund
            escrow={walletEscrow}
            amountCents={amountCents}
            onWallet={onWallet}
            onFunded={onFunded}
          />
          {busy ? (
            <p className="text-sm">Checking the transfer and activating the escrow…</p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

// ------------------------------------------------------------- school budget

/**
 * The school confirms what the repair needs with Repair Scout. The confirmed
 * budget prefills the funder's amounts; it does not create or fund anything.
 */
export function SchoolBudget({
  issueId,
  issueText,
  budget,
  onSaved,
  bank = false,
}: {
  issueId: string;
  issueText: string;
  budget: RepairBudget | null;
  onSaved: () => void;
  /** The funder pays straight from their bank: nothing is locked. */
  bank?: boolean;
}) {
  const [error, setError] = useState<EscrowApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [check1Days, setCheck1Days] = useState(String(budget?.check1Days ?? 14));
  const [check2Days, setCheck2Days] = useState(String(budget?.check2Days ?? 28));

  async function confirm(confirmed: ConfirmedBudget) {
    setError(null);
    setSaved(false);
    if (confirmed.budget.unpriced > 0) {
      setError(new EscrowApiError("Give every part a price before you confirm.", 422));
      return;
    }
    try {
      await escrowApi.confirmBudget(issueId, {
        lines: confirmed.lines.map((l) => ({
          description: l.description,
          quantity: l.quantity,
          kind: l.kind,
          unitPriceCents: l.unitPriceCents ?? 0,
        })),
        check1Days: Number(check1Days),
        check2Days: Number(check2Days),
      });
      setSaved(true);
      onSaved();
    } catch (e) {
      setError(e as EscrowApiError);
    }
  }

  return (
    <div className="flex flex-col gap-4" data-testid="school-budget">
      {budget ? (
        <Notice icon="info" title="Budget confirmed">
          <p>
            {formatCents(budget.totalCents)}: Check 1 {formatCents(budget.materialsCents)}
            , Check 2 {formatCents(budget.completionCents)}. The funder sees these
            amounts.
          </p>
        </Notice>
      ) : null}
      <fieldset className="flex flex-col gap-3" data-testid="check-deadlines">
        <legend className="font-semibold">How long each check may take</legend>
        <p className="text-sm text-muted">
          {bank
            ? "Counted in days from when the contractor says they are starting. If the contractor misses a deadline, the funder may stop. Set these before you confirm the job."
            : "Counted in days from when the money is locked. A check that is not signed by its deadline goes back to the funder. Set these before you confirm the job."}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="check1-days" label="Check 1 (materials on site), days">
            <Input
              id="check1-days"
              inputMode="numeric"
              value={check1Days}
              onChange={(e) => setCheck1Days(e.target.value)}
            />
          </Field>
          <Field id="check2-days" label="Check 2 (work done), days">
            <Input
              id="check2-days"
              inputMode="numeric"
              value={check2Days}
              onChange={(e) => setCheck2Days(e.target.value)}
            />
          </Field>
        </div>
      </fieldset>
      <RepairScout initialReport={issueText} demo onConfirm={confirm} />
      <ErrorText error={error} />
      {saved ? (
        <p className="text-sm">Saved. The funder&apos;s form now uses this budget.</p>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ claim

function ClaimForm({
  issueId,
  tranche,
  onDone,
}: {
  issueId: string;
  tranche: EscrowTranche;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<EscrowApiError | null>(null);
  const id = `claim-note-${tranche.index}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await escrowApi.claim(issueId, { index: tranche.index, note });
      onDone();
    } catch (e) {
      setError(e as EscrowApiError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" data-testid="claim-form">
      <Field
        id={id}
        label={
          tranche.index === 0
            ? "What was delivered? List it as on the invoice."
            : "What was installed, and is it working?"
        }
      >
        <Textarea
          id={id}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          required
        />
      </Field>
      <ErrorText error={error} />
      <Button type="submit" loading={busy} disabled={!note.trim()}>
        Ask for {tranche.index === 0 ? "Check 1" : "Check 2"}
      </Button>
      <p className="text-sm text-muted">
        Signed with the contractor’s test key (devnet).
      </p>
    </form>
  );
}

// ---------------------------------------------------------------- tranche

export function TrancheCard({
  issueId,
  tranche,
  escrow,
  now,
  role,
  onChanged,
  plain = false,
}: {
  issueId: string;
  tranche: EscrowTranche;
  escrow: PublicEscrow;
  now: number;
  role: string | null;
  onChanged: () => void;
  /** Inside a step that already names the check: no card and no heading. */
  plain?: boolean;
}) {
  const [busy, setBusy] = useState<"release" | "refund" | null>(null);
  const [error, setError] = useState<EscrowApiError | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const Wrap = plain ? "div" : Card;
  const challengeLeft = Number(tranche.challengeUntil) - now;
  const expired =
    (tranche.state === "Pending" || tranche.state === "Claimed") &&
    now >= Number(tranche.verificationDeadline);

  async function act(kind: "release" | "refund") {
    setBusy(kind);
    setError(null);
    try {
      const step =
        kind === "release"
          ? await escrowApi.release(issueId, tranche.index)
          : await escrowApi.refund(issueId, tranche.index);
      setSent(step.explorerUrl);
      onChanged();
    } catch (e) {
      setError(e as EscrowApiError);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Wrap
      className={plain ? "flex flex-col gap-3" : "flex flex-col gap-3"}
      data-testid={`tranche-${tranche.index}`}
      data-state={tranche.state}
    >
      {plain ? null : (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-lg">{tranche.label}</h3>
          <p className="font-mono text-lg font-medium">{tranche.amountLabel}</p>
        </div>
      )}
      <p
        className={plain ? "sr-only" : "font-medium"}
        data-testid={`tranche-${tranche.index}-state`}
      >
        {STATE_TEXT[tranche.state]}
      </p>
      <p className="text-sm text-muted">{tranche.detail}</p>
      <p className="text-sm" data-testid={`tranche-${tranche.index}-payee`}>
        {tranche.state === "Released"
          ? "Released to"
          : tranche.state === "Refunded"
            ? "Was to go to"
            : "Goes to"}
        : the {tranche.payee.role}
        {tranche.payee.demo ? " (test key, devnet)" : ""}{" "}
        <a
          href={solanaAddressUrl(tranche.payee.address)}
          target="_blank"
          rel="noreferrer"
          className="font-mono underline"
        >
          {shortKey(tranche.payee.address)}
        </a>
      </p>

      {tranche.state === "Verified" ? (
        <div className="flex flex-col gap-2">
          <p data-testid={`tranche-${tranche.index}-countdown`} className="text-sm">
            {challengeLeft > 0
              ? `The waiting time ends in about ${formatWait(challengeLeft)}. Solana decides the exact moment.`
              : "The waiting time has ended. Anyone can release this part now."}
          </p>
          <Button
            onClick={() => act("release")}
            loading={busy === "release"}
            variant={challengeLeft > 0 ? "secondary" : "primary"}
          >
            Release now
          </Button>
        </div>
      ) : null}

      {tranche.state === "Pending" && role === "supplier" && escrow.funded ? (
        <ClaimForm issueId={issueId} tranche={tranche} onDone={onChanged} />
      ) : null}

      {tranche.state === "Claimed" && role === "independent_reviewer" ? (
        <ButtonLink href={`/issues/${issueId}/escrow/review?stage=${tranche.index}`}>
          Review this claim
          <Icon name="arrowRight" className="size-5" />
        </ButtonLink>
      ) : null}

      {expired ? (
        <Button
          variant="secondary"
          onClick={() => act("refund")}
          loading={busy === "refund"}
        >
          Refund to the funder
        </Button>
      ) : null}

      <ErrorText error={error} />
      {sent ? (
        <p className="text-sm">
          Sent.{" "}
          <a href={sent} target="_blank" rel="noreferrer" className="underline">
            See it on Solana Explorer
          </a>
        </p>
      ) : null}
    </Wrap>
  );
}

// ------------------------------------------------------------------ sweep

/** Shown when the vault holds more than the open checks are owed. */
export function SweepCard({
  issueId,
  escrow,
  onDone,
}: {
  issueId: string;
  escrow: PublicEscrow;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<EscrowApiError | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  async function sweep() {
    setBusy(true);
    setError(null);
    try {
      const result = await escrowApi.sweep(issueId);
      setSent(result.sent?.explorerUrl ?? null);
      onDone();
    } catch (e) {
      setError(e as EscrowApiError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid="escrow-surplus">
      <p>
        The vault holds {escrow.surplusLabel} more than the checks still need. Anyone can
        send it back. The program only returns it to the funder.
      </p>
      <Button variant="secondary" onClick={sweep} loading={busy}>
        Return extra money to funder
      </Button>
      <ErrorText error={error} />
      {sent ? (
        <p className="text-sm">
          Sent.{" "}
          <a href={sent} target="_blank" rel="noreferrer" className="underline">
            See it on Solana Explorer
          </a>
        </p>
      ) : null}
    </Card>
  );
}

// ----------------------------------------------------------------- screen

/** One plain paragraph for read-aloud: where the money is, check by check. */
export function spokenSummary(escrow: PublicEscrow): string {
  const parts = [
    `This repair has ${escrow.totalLabel} of test rand in escrow on Solana devnet.`,
    `The vault holds ${escrow.vault.label ?? "an unknown amount"} now.`,
  ];
  for (const t of escrow.tranches ?? []) {
    parts.push(
      `${t.label}, ${t.amountLabel}: ${STATE_TEXT[t.state]}. It goes to the ${t.payee.role}.`,
    );
  }
  return parts.join(" ");
}

/** Every Solana transaction sent for this repair, and where it lives on devnet. */
export function ChainRecord({ escrow }: { escrow: PublicEscrow }) {
  return (
    <>
      <Card className="flex flex-col gap-3">
        <h3 className="text-lg">Transactions</h3>
        {escrow.transactions.length === 0 ? (
          <p className="text-muted">None yet.</p>
        ) : (
          <ol
            className="flex flex-col divide-y divide-line"
            data-testid="escrow-transactions"
          >
            {escrow.transactions.map((t) => (
              <li
                key={t.signature}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2"
              >
                <span>
                  {STEP_TEXT[t.step]}
                  {t.index !== undefined ? ` (Check ${t.index + 1})` : ""}
                </span>
                <TxLink url={t.url} signature={t.signature} />
              </li>
            ))}
          </ol>
        )}
      </Card>

      <Card className="flex flex-col gap-2 text-sm">
        <h3 className="text-lg">Addresses</h3>
        <p>
          Escrow{" "}
          <a
            href={escrow.escrow.url}
            target="_blank"
            rel="noreferrer"
            className="font-mono underline"
          >
            {shortKey(escrow.escrow.address)}
          </a>{" "}
          · Vault{" "}
          <a
            href={escrow.vault.url}
            target="_blank"
            rel="noreferrer"
            className="font-mono underline"
          >
            {shortKey(escrow.vault.address)}
          </a>{" "}
          · Program{" "}
          <a
            href={solanaAddressUrl(escrow.programId)}
            target="_blank"
            rel="noreferrer"
            className="font-mono underline"
          >
            {shortKey(escrow.programId)}
          </a>
        </p>
        <p className="text-muted">
          Funder:{" "}
          {escrow.funder.kind === "demo" ? "funder test key" : "funder's own wallet"} ·
          Contractor: contractor test key · Reviewer:{" "}
          {escrow.reviewer.demo
            ? "Reviewer test key (devnet)"
            : shortKey(escrow.reviewer.address)}
        </p>
      </Card>
    </>
  );
}
