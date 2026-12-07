"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { control } from "@/features/accounts/form";
import { SAFETY_SERVICE_NAME } from "@/features/school/status";
import type { SafetyService } from "../../../database/schema";
import { recordCall, type ModerationItem } from "./api";

/** Now, as a `datetime-local` field wants it. */
const localNow = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
};
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" });

/** The calls made about a safety concern. It stays open until there is one. */
export function SafetyCallForm({
  item,
  onDone,
}: {
  item: ModerationItem;
  onDone: () => void;
}) {
  const [service, setService] = useState<SafetyService | "">("");
  const [phonedAt, setPhonedAt] = useState(localNow);
  const [caseNumber, setCaseNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!service || !phonedAt || !caseNumber.trim()) {
      return setError("Fill in who you phoned, when, and the case number.");
    }
    setBusy(true);
    setError(null);
    try {
      await recordCall({
        reportId: item.id,
        service,
        phonedAt: new Date(phonedAt).toISOString(),
        caseNumber: caseNumber.trim(),
      });
      setCaseNumber("");
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "It was not saved. Try again.");
    }
    setBusy(false);
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      data-testid="safety-call"
      className="flex flex-col gap-3 rounded-xl border-2 border-danger p-4"
    >
      {item.calls.length === 0 ? (
        <p className="font-semibold">
          Open since {when(item.decision!.decidedAt)}. Phone the police or a social worker
          today.
        </p>
      ) : (
        <ul>
          {item.calls.map((call) => (
            <li key={call.id} className="break-words">
              Phoned {SAFETY_SERVICE_NAME[call.service]}, {when(call.phonedAt)}. Case
              number {call.caseNumber}.
            </li>
          ))}
        </ul>
      )}
      <label className="flex flex-col gap-1.5 font-medium">
        Who you phoned
        <select
          className={control}
          value={service}
          onChange={(e) => setService(e.target.value as SafetyService | "")}
        >
          <option value="">Choose one</option>
          {Object.entries(SAFETY_SERVICE_NAME).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 font-medium">
        When
        <input
          type="datetime-local"
          className={control}
          value={phonedAt}
          onChange={(e) => setPhonedAt(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1.5 font-medium">
        Case or reference number
        <input
          className={control}
          value={caseNumber}
          maxLength={100}
          onChange={(e) => setCaseNumber(e.target.value)}
        />
      </label>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" loading={busy} className="self-start">
        Record the call
      </Button>
    </form>
  );
}
