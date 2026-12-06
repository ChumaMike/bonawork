"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/data/errors";
import { control } from "@/features/accounts/form";
import {
  DOCUMENT_NAME,
  MAX_BYTES,
  fileUrl,
  formatSize,
  formatWhen,
  loadCaseEvidence,
  preparePhoto,
  removeFile,
  sendEvidence,
  type CaseEvidence as Evidence,
  type CaseEvidenceItem,
  type EvidenceDocument,
  type Milestone,
} from "./upload";

type Choice = { document: EvidenceDocument; milestone: Milestone };

const choiceKey = (c: Choice) => `${c.document}:${c.milestone ?? ""}`;
const choiceName = (c: Choice, withCheck: boolean) =>
  c.milestone === null || !withCheck
    ? DOCUMENT_NAME[c.document]
    : `${DOCUMENT_NAME[c.document]} for Check ${c.milestone + 1}`;

type Queued = {
  key: number;
  file: File;
  choice: Choice;
  replaces: string | null;
  state: "shrinking" | "sending" | "waiting" | "failed";
  attempt: number;
  error: string | null;
};

/**
 * Which files a part of the repair page shows: one check's, or the ones that
 * belong to the whole job (the problem, quotations, payment documents).
 */
export type EvidenceScope = 0 | 1 | "job";

const inScope = (
  scope: EvidenceScope,
  item: { document: EvidenceDocument; milestone: Milestone },
) => (scope === "job" ? item.milestone === null : item.milestone === scope);

/**
 * The private files of one repair, read once for the page, with the queue of
 * files being sent. Hidden for anyone who is not one of the repair's people.
 */
export function useCaseEvidence(repairId: string) {
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [hidden, setHidden] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [queue, setQueue] = useState<Queued[]>([]);
  const nextKey = useRef(0);

  useEffect(() => {
    let live = true;
    loadCaseEvidence(repairId)
      .then((next) => {
        if (live) setEvidence(next);
      })
      .catch((caught: unknown) => {
        if (!live) return;
        // Signed out, or not one of this repair's people: nothing to show.
        if (
          caught instanceof ApiError &&
          (caught.code === "unauthenticated" || caught.code === "forbidden")
        ) {
          setHidden(true);
        } else {
          setLoadError(
            "The repair's files could not be loaded. Reload the page to try again.",
          );
        }
      });
    return () => {
      live = false;
    };
  }, [repairId]);

  const patch = useCallback(
    (key: number, change: Partial<Queued>) =>
      setQueue((all) => all.map((q) => (q.key === key ? { ...q, ...change } : q))),
    [],
  );

  const send = useCallback(
    async (item: Queued) => {
      patch(item.key, { state: "shrinking", error: null });
      try {
        const file = await preparePhoto(item.file);
        if (file.size > MAX_BYTES) {
          throw new Error(
            `This file is ${formatSize(file.size)}. The limit is ${formatSize(MAX_BYTES)}.`,
          );
        }
        const next = await sendEvidence(
          repairId,
          {
            file,
            document: item.choice.document,
            milestone: item.choice.milestone,
            replaces: item.replaces,
          },
          (state, attempt) => patch(item.key, { state, attempt }),
        );
        setEvidence(next);
        setQueue((all) => all.filter((q) => q.key !== item.key));
      } catch (caught) {
        patch(item.key, {
          state: "failed",
          error: caught instanceof Error ? caught.message : "The file could not be sent.",
        });
      }
    },
    [patch, repairId],
  );

  const addFiles = useCallback(
    (files: FileList | null, as: Choice, replaces: string | null = null) => {
      if (!files || files.length === 0) return;
      const items: Queued[] = [...files].map((file) => ({
        key: (nextKey.current += 1),
        file,
        choice: as,
        replaces,
        state: "shrinking",
        attempt: 1,
        error: null,
      }));
      setQueue((all) => [...all, ...items]);
      // One at a time: kinder to a weak connection, and versions stay in order.
      void items.reduce(
        (before, item) => before.then(() => send(item)),
        Promise.resolve(),
      );
    },
    [send],
  );

  const drop = useCallback(
    (key: number) => setQueue((all) => all.filter((q) => q.key !== key)),
    [],
  );

  const remove = useCallback(
    async (id: string, reason: string) => {
      await removeFile(id, reason);
      setEvidence(await loadCaseEvidence(repairId));
    },
    [repairId],
  );

  return { evidence, hidden, loadError, queue, addFiles, send, drop, remove };
}

export type CaseEvidenceState = ReturnType<typeof useCaseEvidence>;

/**
 * One part of the repair's files: what was added for this check (or for the
 * whole job), by whom and when, and a way to add the files that are this
 * person's job here. Renders nothing when there is nothing to show or add.
 */
export function EvidenceFor({
  state,
  scope,
  title,
}: {
  state: CaseEvidenceState;
  scope: EvidenceScope;
  /** Shown above the files, e.g. "Photos for this check". */
  title: string;
}) {
  const { evidence, hidden, loadError, queue, addFiles, send, drop, remove } = state;
  const [choice, setChoice] = useState<string>("");
  const selectId = useId();
  if (hidden || !evidence) {
    return loadError && scope === "job" ? (
      <p role="alert" className="font-medium text-danger">
        {loadError}
      </p>
    ) : null;
  }

  const choices: Choice[] = evidence.canAdd
    .flatMap((c) =>
      c.milestones.map((milestone) => ({ document: c.document, milestone })),
    )
    .filter((c) => inScope(scope, c));
  const picked = choices.find((c) => choiceKey(c) === choice) ?? choices[0] ?? null;
  const items = evidence.items.filter((item) => inScope(scope, item));
  const sending = queue.filter((q) => inScope(scope, q.choice));
  if (items.length === 0 && choices.length === 0 && sending.length === 0) return null;

  return (
    <div
      className="flex flex-col gap-3"
      data-testid={`evidence-${scope === "job" ? "job" : `check-${scope + 1}`}`}
    >
      <h4 className="font-semibold">{title}</h4>
      {items.length === 0 && sending.length === 0 ? (
        <p className="text-sm text-muted">None yet.</p>
      ) : null}
      {items.length > 0 ? (
        <ul className="border-t border-line">
          {items.map((item) => (
            <EvidenceRow
              key={item.id}
              item={item}
              all={evidence.items}
              busy={queue.length > 0}
              onRemove={evidence.canRemove ? remove : null}
              onCorrect={(files) =>
                addFiles(
                  files,
                  { document: item.document, milestone: item.milestone },
                  item.id,
                )
              }
            />
          ))}
        </ul>
      ) : null}

      {sending.length > 0 ? (
        <ul className="flex flex-col gap-2" aria-label="Files being sent">
          {sending.map((item) => (
            <li
              key={item.key}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line px-4 py-3"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{item.file.name}</span>
                <span
                  role={item.state === "failed" ? "alert" : "status"}
                  className={`text-sm ${item.state === "failed" ? "font-medium text-danger" : "text-muted"}`}
                >
                  {item.state === "shrinking"
                    ? "Getting it ready…"
                    : item.state === "sending"
                      ? item.attempt > 1
                        ? `Sending again (try ${item.attempt})…`
                        : "Sending…"
                      : item.state === "waiting"
                        ? "The connection dropped. Trying again shortly…"
                        : item.error}
                </span>
              </span>
              {item.state === "failed" ? (
                <span className="flex gap-2">
                  <Button size="sm" onClick={() => void send(item)}>
                    Try again
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => drop(item.key)}>
                    Remove
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {picked ? (
        <div className="flex flex-col gap-3">
          {choices.length > 1 ? (
            <label htmlFor={selectId} className="flex flex-col gap-1">
              <span className="text-sm font-medium">What are you adding?</span>
              <select
                id={selectId}
                className={control}
                value={choiceKey(picked)}
                onChange={(e) => setChoice(e.target.value)}
              >
                {choices.map((c) => (
                  <option key={choiceKey(c)} value={choiceKey(c)}>
                    {choiceName(c, false)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <FileButton
              label="Take a photo"
              variant="secondary"
              size="sm"
              accept="image/*"
              capture
              onFiles={(files) => addFiles(files, picked)}
            />
            <FileButton
              label={
                choices.length > 1
                  ? "Choose files"
                  : `Add ${choiceName(picked, false).toLowerCase()}`
              }
              variant="secondary"
              size="sm"
              accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
              multiple
              onFiles={(files) => addFiles(files, picked)}
            />
          </div>
          <p className="text-sm text-muted">
            Photos or PDF, up to {formatSize(MAX_BYTES)} each. Location data is taken out
            of photos. Files are kept: to fix a mistake, add a corrected file. If a photo
            shows a child or an ID document, tell BonaWork and an operator will remove it.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function EvidenceRow({
  item,
  all,
  busy,
  onCorrect,
  onRemove,
}: {
  item: CaseEvidenceItem;
  all: CaseEvidenceItem[];
  busy: boolean;
  onCorrect: (files: FileList | null) => void;
  onRemove: CaseEvidenceState["remove"] | null;
}) {
  const showable = ["image/jpeg", "image/png", "image/webp"].includes(item.mediaType);
  const versionOf = (id: string | null) => all.find((i) => i.id === id)?.version;
  if (item.removedAt) {
    return (
      <li className="flex flex-col gap-1 border-b border-line py-4">
        <p className="font-semibold">
          File {item.version}: {DOCUMENT_NAME[item.document]}
        </p>
        <p className="text-sm text-muted">
          BonaWork removed this file on {formatWhen(item.removedAt)}. It was added by{" "}
          {item.yours ? "you" : item.addedBy} on {formatWhen(item.addedAt)}.
        </p>
        <p className="font-mono text-xs break-all text-muted">
          Fingerprint {item.digest.replace(/^0x/, "").slice(0, 16)}…
        </p>
      </li>
    );
  }
  return (
    <li className="flex gap-4 border-b border-line py-4">
      <a
        href={fileUrl(item.id)}
        target="_blank"
        rel="noreferrer"
        className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-sunken text-sm font-semibold text-muted"
        aria-label={`Open file ${item.version}, ${DOCUMENT_NAME[item.document]}`}
      >
        {showable ? (
          // A private file behind sign-in: next/image cannot fetch it.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={fileUrl(item.id)}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : item.mediaType === "application/pdf" ? (
          "PDF"
        ) : (
          "Photo"
        )}
      </a>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-semibold">
          File {item.version}: {DOCUMENT_NAME[item.document]}
        </p>
        <p className="text-sm text-muted">
          Added by {item.yours ? "you" : item.addedBy} on {formatWhen(item.addedAt)}.{" "}
          {formatSize(item.sizeBytes)}.
        </p>
        <p className="font-mono text-xs break-all text-muted">
          Fingerprint {item.digest.replace(/^0x/, "").slice(0, 16)}…
        </p>
        {item.replacesId ? (
          <p className="text-sm">Corrects file {versionOf(item.replacesId)}.</p>
        ) : null}
        {item.correctedById ? (
          <p className="text-sm font-medium">
            Corrected by file {versionOf(item.correctedById)}. This earlier file is kept.
          </p>
        ) : item.yours ? (
          <div>
            <FileButton
              label="Add a corrected file"
              variant="secondary"
              size="sm"
              accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
              disabled={busy}
              onFiles={onCorrect}
            />
          </div>
        ) : null}
        {onRemove ? <RemoveFile id={item.id} onRemove={onRemove} /> : null}
      </div>
    </li>
  );
}

/** For an operator: take a file down for good, with a reason. */
function RemoveFile({
  id,
  onRemove,
}: {
  id: string;
  onRemove: CaseEvidenceState["remove"];
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await onRemove(id, reason);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "The file could not be removed. Try again.",
      );
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Remove this file
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 pt-2">
      <label className="flex flex-col gap-1.5 font-medium">
        Why must it be removed?
        <textarea
          className={control}
          rows={3}
          maxLength={1000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <span className="text-sm font-normal text-muted">
          The file is deleted for good. Its fingerprint and the date stay on the record.
          Do not name a child here.
        </span>
      </label>
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          size="sm"
          variant="danger"
          loading={busy}
          disabled={reason.trim().length < 10}
          onClick={() => void submit()}
        >
          Delete the file
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          Keep it
        </Button>
      </div>
    </div>
  );
}

/** A button that opens the camera or the file picker. */
function FileButton({
  label,
  accept,
  capture = false,
  multiple = false,
  disabled = false,
  variant = "primary",
  size = "md",
  onFiles,
}: {
  label: string;
  accept: string;
  capture?: boolean;
  multiple?: boolean;
  disabled?: boolean;
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
  onFiles: (files: FileList | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        capture={capture ? "environment" : undefined}
        multiple={multiple}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          onFiles(event.target.files);
          // So the same file can be chosen again after a failure.
          event.target.value = "";
        }}
      />
      <Button
        variant={variant}
        size={size}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
    </>
  );
}
