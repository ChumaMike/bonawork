"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { useSession } from "@/data/session";
import { formatDay } from "@/features/accounts/api";
import { control } from "@/features/accounts/form";
import { messageOf, privacyApi, type DataRequest, type DataRequestKind } from "../api";

const KIND: Record<DataRequestKind, string> = {
  see: "See their information",
  correct: "Correct their information",
  delete: "Delete their information",
};

/** `/privacy/requests`: an operator answers requests about personal information. */
export function RequestsScreen() {
  const { status, session } = useSession();
  const operator = session?.user.operator ?? false;
  const [requests, setRequests] = useState<DataRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!operator) return;
    let live = true;
    privacyApi
      .requests()
      .then((next) => live && setRequests(next))
      .catch((caught: unknown) => live && setError(messageOf(caught)));
    return () => {
      live = false;
    };
  }, [operator]);

  if (status === "ready" && !operator) {
    return (
      <div className="page-wrap flex max-w-[620px] flex-col gap-4 py-10">
        <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">
          This page is for operators
        </h1>
        <p className="text-muted">
          To ask about your own information, go to your account page.
        </p>
        <ButtonLink href="/account" variant="secondary" className="self-start">
          Go to your account
        </ButtonLink>
      </div>
    );
  }
  const open = requests?.filter((r) => r.status === "open") ?? [];
  const closed = requests?.filter((r) => r.status !== "open") ?? [];
  return (
    <div className="page-wrap flex max-w-[760px] flex-col gap-10 py-10 sm:py-14">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">
          Requests about personal information
        </h1>
        <p className="text-muted">
          Make sure the person is who they say they are before you send or delete
          anything. Answer within 30 days.
        </p>
      </header>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : !requests ? (
        <p role="status" className="text-muted">
          Loading…
        </p>
      ) : (
        <>
          <section className="flex flex-col gap-3">
            <h2 className="text-xl font-semibold">Waiting for you</h2>
            {open.length === 0 ? (
              <p className="text-muted">
                Nothing is waiting. A request appears here when someone asks on their
                account page or you log one below.
              </p>
            ) : (
              <ul className="border-t border-line">
                {open.map((r) => (
                  <OpenRequest key={r.id} request={r} onChange={setRequests} />
                ))}
              </ul>
            )}
          </section>
          <LogRequest onChange={setRequests} />
          {closed.length > 0 ? (
            <section className="flex flex-col gap-3">
              <h2 className="text-xl font-semibold">Closed</h2>
              <ul className="border-t border-line">
                {closed.map((r) => (
                  <li key={r.id} className="border-b border-line py-4">
                    <p className="font-semibold">
                      {KIND[r.kind]}: {r.status}
                    </p>
                    <p className="text-sm text-muted">
                      {r.closedAt ? `${formatDay(r.closedAt)}. ` : ""}
                      {r.outcome}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

type OnChange = (requests: DataRequest[]) => void;

function OpenRequest({
  request,
  onChange,
}: {
  request: DataRequest;
  onChange: OnChange;
}) {
  const [outcome, setOutcome] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }
  const download = () =>
    run(async () => {
      const data = await privacyApi.exportRequest(request.id);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "bonawork-personal-information.json";
      a.click();
      URL.revokeObjectURL(url);
    });
  const close = (status: "done" | "refused") =>
    run(async () => onChange(await privacyApi.close(request.id, status, outcome)));
  const noOutcome = outcome.trim().length < 5;

  return (
    <li className="flex flex-col gap-3 border-b border-line py-5">
      <div>
        <p className="font-semibold">{KIND[request.kind]}</p>
        <p className="text-sm break-words text-muted">
          {request.account
            ? `${request.account.name}, ${request.account.email}`
            : `No account. Reach them at: ${request.contact ?? "not given"}`}
          . Asked on {formatDay(request.createdAt)}.
        </p>
        {request.details ? <p className="mt-1 break-words">{request.details}</p> : null}
      </div>
      {request.account ? (
        <div className="flex flex-wrap gap-3">
          <Button size="sm" variant="secondary" disabled={busy} onClick={download}>
            Download their information
          </Button>
          {request.kind === "delete" && !sure ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => setSure(true)}
            >
              Delete this account
            </Button>
          ) : null}
        </div>
      ) : null}
      {sure ? (
        <div className="flex flex-col gap-3 rounded-2xl border-2 border-line-strong p-4">
          <p>
            This deletes their name, email address and messages for good. Repairs keep
            their history under the person&apos;s label.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              size="sm"
              variant="danger"
              loading={busy}
              onClick={() =>
                run(async () => onChange(await privacyApi.erase(request.id)))
              }
            >
              Delete for good
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setSure(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : null}
      <label className="flex flex-col gap-1.5 font-medium">
        What was done, or why it was refused
        <textarea
          className={control}
          rows={2}
          maxLength={2000}
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
        />
      </label>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button size="sm" disabled={busy || noOutcome} onClick={() => close("done")}>
          Close as done
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || noOutcome}
          onClick={() => close("refused")}
        >
          Close as refused
        </Button>
      </div>
    </li>
  );
}

/** A request that came by phone, email or letter. */
function LogRequest({ onChange }: { onChange: OnChange }) {
  const [kind, setKind] = useState<DataRequestKind>("see");
  const [person, setPerson] = useState("");
  const [hasAccount, setHasAccount] = useState(true);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await privacyApi.ask({
        kind,
        details,
        about: hasAccount ? { email: person } : { contact: person },
      });
      onChange(await privacyApi.requests());
      setPerson("");
      setDetails("");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5"
    >
      <h2 className="text-xl font-semibold">Log a request</h2>
      <p className="text-muted">For one that came by phone, email or letter.</p>
      <label className="flex flex-col gap-1.5 font-medium">
        What do they want?
        <select
          className={control}
          value={kind}
          onChange={(e) => setKind(e.target.value as DataRequestKind)}
        >
          {Object.entries(KIND).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-h-11 items-center gap-3 font-medium">
        <input
          type="checkbox"
          className="size-5"
          checked={hasAccount}
          onChange={(e) => setHasAccount(e.target.checked)}
        />
        They have a BonaWork account
      </label>
      <label className="flex flex-col gap-1.5 font-medium">
        {hasAccount ? "Their account's email address" : "How to reach them"}
        <input
          className={control}
          type={hasAccount ? "email" : "text"}
          required
          maxLength={200}
          value={person}
          onChange={(e) => setPerson(e.target.value)}
          autoComplete="off"
        />
      </label>
      <label className="flex flex-col gap-1.5 font-medium">
        Details (optional)
        <textarea
          className={control}
          rows={2}
          maxLength={2000}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
      </label>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" loading={busy} className="self-start">
        Log the request
      </Button>
    </form>
  );
}
