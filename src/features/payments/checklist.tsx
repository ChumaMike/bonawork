"use client";

/**
 * The reviewer's checklist for a bank payment. Every change is kept on this
 * phone, so a lost signal or a closed tab at the school loses nothing. The
 * parent always gets the record as it stands now, never an earlier version.
 */
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/page";
import { AgentRequestError, postJson } from "@/features/agent/client";
import type {
  ChecklistDraft,
  ChecklistItem,
  ChecklistRequest,
  PhotoWarning,
} from "@/features/agent/contracts";
import { fingerprintFile } from "@/features/agent/fingerprint";

type Result = "pass" | "fail" | "not_checked";
export type Draft = {
  rows: (ChecklistItem & { result: Result; note: string })[];
  warnings: string[];
  /** The files on the check when the reviewer started. */
  files: string[];
  savedAt: number;
};

const PREFIX = "bona:bank-check:";
const KEEP_MS = 30 * 86_400_000;
const RESULTS = [
  ["pass", "Looks right"],
  ["fail", "Problem"],
  ["not_checked", "Not checked"],
] as const;

export function readDraft(key: string): Draft | null {
  try {
    const draft = JSON.parse(
      localStorage.getItem(PREFIX + key) ?? "null",
    ) as Draft | null;
    return draft && Array.isArray(draft.rows) && Date.now() - draft.savedAt < KEEP_MS
      ? draft
      : null;
  } catch {
    return null;
  }
}

/** False when the phone would not keep it. */
function writeDraft(key: string, draft: Draft): boolean {
  try {
    localStorage.setItem(
      PREFIX + key,
      JSON.stringify({ ...draft, savedAt: Date.now() }),
    );
    return true;
  } catch {
    return false;
  }
}

export function forgetDraft(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // Nothing was kept.
  }
}

export function BankChecklist({
  draftKey,
  draft,
  onChange,
  request,
  files,
  caseRef,
  caseOpenedAt,
}: {
  draftKey: string;
  draft: Draft | null;
  onChange: (draft: Draft) => void;
  request: ChecklistRequest;
  files: string[];
  caseRef: string;
  caseOpenedAt: string;
}) {
  const id = useId();
  const [busy, setBusy] = useState<"list" | "photos" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [own, setOwn] = useState("");
  const [kept, setKept] = useState(true);

  function save(next: Draft) {
    setKept(writeDraft(draftKey, next));
    onChange(next);
  }

  async function run(kind: "list" | "photos", work: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(
        caught instanceof AgentRequestError
          ? caught.message
          : "Could not reach BonaWork. Check your connection and try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  const problem = error ? (
    <p role="alert" className="font-medium text-danger">
      {error}
    </p>
  ) : null;

  if (!draft) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-muted">
          Open the checklist while you have signal. After that it stays on this phone, and
          you need signal again only to sign.
        </p>
        {problem}
        <Button
          loading={busy === "list"}
          onClick={() =>
            void run("list", async () => {
              const { items } = await postJson<ChecklistDraft>(
                "/api/agent/checklist",
                request,
              );
              save({
                rows: items.map((item) => ({ ...item, result: "not_checked", note: "" })),
                warnings: [],
                files,
                savedAt: 0,
              });
            })
          }
        >
          Open the checklist
        </Button>
      </div>
    );
  }

  const { rows } = draft;
  const open = rows.filter((r) => r.result === "not_checked").length;
  const set = (rowId: string, patch: Partial<Draft["rows"][number]>) =>
    save({ ...draft, rows: rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)) });

  function add() {
    const text = own.trim();
    if (!draft || text.length < 3) return;
    const n = rows.filter((r) => r.origin === "reviewer").length + 1;
    save({
      ...draft,
      rows: [
        ...rows,
        {
          id: `r-${n}`,
          text,
          lineId: null,
          origin: "reviewer",
          result: "not_checked",
          note: "",
        },
      ],
    });
    setOwn("");
  }

  return (
    <div className="flex flex-col gap-4">
      {[...draft.files].sort().join() !== [...files].sort().join() ? (
        <Notice icon="alert" tone="warning" title="The files changed since you started">
          <p>Look at the files on this check again before you sign.</p>
        </Notice>
      ) : null}
      <p className="text-sm text-muted">
        {open > 0
          ? `${open} of ${rows.length} still to check.`
          : "Everything is checked."}{" "}
        {kept
          ? "Your answers are kept on this phone."
          : "This phone cannot keep your answers, so do not close this page."}
      </p>
      <ol className="flex flex-col gap-3">
        {rows.map((row, i) => (
          <li key={row.id} className="rounded-xl border border-line p-3">
            <p>
              <span className="text-muted">{i + 1}. </span>
              {row.text}
            </p>
            {row.origin === "ai" ? (
              <p className="text-sm text-muted">Suggested by Bona AI</p>
            ) : null}
            <fieldset className="mt-2 flex flex-wrap gap-x-4">
              <legend className="sr-only">Result for check {i + 1}</legend>
              {RESULTS.map(([value, label]) => (
                <label key={value} className="inline-flex min-h-11 items-center gap-2">
                  <input
                    type="radio"
                    name={`${id}-${row.id}`}
                    className="size-5 accent-brand"
                    checked={row.result === value}
                    onChange={() => set(row.id, { result: value })}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <Input
              aria-label={`Note for check ${i + 1}`}
              placeholder="Note (optional)"
              maxLength={500}
              className="mt-2"
              value={row.note}
              onChange={(e) => set(row.id, { note: e.target.value })}
            />
          </li>
        ))}
      </ol>
      {rows.length < 40 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field id={`${id}-own`} label="Add your own check">
            <Input
              id={`${id}-own`}
              maxLength={240}
              value={own}
              onChange={(e) => setOwn(e.target.value)}
            />
          </Field>
          <Button variant="secondary" disabled={own.trim().length < 3} onClick={add}>
            Add
          </Button>
        </div>
      ) : null}
      <Field
        id={`${id}-photos`}
        label="Compare your photos with other repairs (optional)"
        hint="This looks for photos used before and reads the date in each file. The photos stay on this phone."
      >
        <input
          id={`${id}-photos`}
          type="file"
          accept="image/*"
          multiple
          disabled={busy === "photos"}
          className="min-h-11 w-full text-sm"
          onChange={(e) => {
            const chosen = [...(e.target.files ?? [])].slice(0, 20);
            if (chosen.length === 0) return;
            void run("photos", async () => {
              const photos = await Promise.all(chosen.map(fingerprintFile));
              const found = await postJson<{ warnings: PhotoWarning[] }>(
                "/api/agent/photos",
                { caseRef, caseOpenedAt, photos },
              );
              // Read again: the reviewer may have ticked something meanwhile.
              save({
                ...(readDraft(draftKey) ?? draft),
                warnings: found.warnings.map((w) => w.text.slice(0, 300)).slice(0, 20),
              });
            });
          }}
        />
      </Field>
      {busy === "photos" ? <p role="status">Comparing the photos…</p> : null}
      {draft.warnings.length > 0 ? (
        <Notice icon="alert" tone="warning" title="Look at these photos">
          <ul className="list-disc pl-5">
            {draft.warnings.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {problem}
    </div>
  );
}
