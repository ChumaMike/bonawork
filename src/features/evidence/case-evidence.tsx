"use client";

import { useEffect, useId, useRef, useState } from "react";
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
  sendEvidence,
  shrinkPhoto,
  type CaseEvidence as Evidence,
  type CaseEvidenceItem,
  type EvidenceDocument,
  type Milestone,
} from "./upload";

type Choice = { document: EvidenceDocument; milestone: Milestone };

const choiceKey = (c: Choice) => `${c.document}:${c.milestone ?? ""}`;
const choiceName = (c: Choice) =>
  c.milestone === null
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

const GROUPS: { title: string; match: (item: CaseEvidenceItem) => boolean }[] = [
  {
    title: "The problem and the quotation",
    match: (i) => i.document === "problem" || i.document === "quotation",
  },
  {
    title: "Check 1: materials on site",
    match: (i) => i.milestone === 0 && i.document !== "payment_document",
  },
  {
    title: "Check 2: work done",
    match: (i) => i.milestone === 1 && i.document !== "payment_document",
  },
  { title: "Payment documents", match: (i) => i.document === "payment_document" },
];

/**
 * The private files of one repair, for the people working on it: what was
 * added, by whom and when, and a way to add the files that are this person's
 * job. Renders nothing for anyone else.
 */
export function CaseEvidence({ repairId }: { repairId: string }) {
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [hidden, setHidden] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [choice, setChoice] = useState<string>("");
  const nextKey = useRef(0);
  const titleId = useId();
  const selectId = useId();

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

  if (hidden) return null;

  const choices: Choice[] =
    evidence?.canAdd.flatMap((c) =>
      c.milestones.map((milestone) => ({ document: c.document, milestone })),
    ) ?? [];
  const picked = choices.find((c) => choiceKey(c) === choice) ?? choices[0] ?? null;

  const patch = (key: number, change: Partial<Queued>) =>
    setQueue((all) => all.map((q) => (q.key === key ? { ...q, ...change } : q)));

  async function send(item: Queued) {
    patch(item.key, { state: "shrinking", error: null });
    try {
      const file = await shrinkPhoto(item.file);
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
  }

  function addFiles(files: FileList | null, as: Choice, replaces: string | null = null) {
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
    void items.reduce((before, item) => before.then(() => send(item)), Promise.resolve());
  }

  return (
    <section aria-labelledby={titleId} className="mt-10 flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 id={titleId} className="text-[1.5rem] font-semibold tracking-[-0.02em]">
          Photos and documents
        </h2>
        <p className="max-w-[640px] text-muted">
          Private to this repair&apos;s school and the people working on it. A file is
          never replaced or removed: a correction is added next to the earlier one.
        </p>
      </div>

      {loadError ? (
        <p role="alert" className="font-medium text-danger">
          {loadError}
        </p>
      ) : null}
      {evidence === null && !loadError ? (
        <p role="status" className="text-muted">
          Loading…
        </p>
      ) : null}

      {evidence && picked ? (
        <div className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <label htmlFor={selectId} className="flex flex-col gap-1">
            <span className="font-medium">What are you adding?</span>
            <select
              id={selectId}
              className={control}
              value={choiceKey(picked)}
              onChange={(e) => setChoice(e.target.value)}
            >
              {choices.map((c) => (
                <option key={choiceKey(c)} value={choiceKey(c)}>
                  {choiceName(c)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-3">
            <FileButton
              label="Take a photo"
              accept="image/*"
              capture
              onFiles={(files) => addFiles(files, picked)}
            />
            <FileButton
              label="Choose files"
              variant="secondary"
              accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
              multiple
              onFiles={(files) => addFiles(files, picked)}
            />
          </div>
          <p className="text-sm text-muted">
            Photos or PDF, up to {formatSize(MAX_BYTES)} each. Large photos are made
            smaller before they are sent. The time recorded is the server&apos;s, not your
            phone&apos;s.
          </p>
        </div>
      ) : null}

      {queue.length > 0 ? (
        <ul className="flex flex-col gap-2" aria-label="Files being sent">
          {queue.map((item) => (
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
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setQueue((all) => all.filter((q) => q.key !== item.key))
                    }
                  >
                    Remove
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {evidence && evidence.items.length === 0 ? (
        <p className="text-muted">No photos or documents on this repair yet.</p>
      ) : null}

      {evidence
        ? GROUPS.map((group) => {
            const items = evidence.items.filter(group.match);
            if (items.length === 0) return null;
            return (
              <div key={group.title} className="flex flex-col gap-3">
                <h3 className="text-[1.125rem] font-semibold">{group.title}</h3>
                <ul className="border-t border-line">
                  {items.map((item) => (
                    <EvidenceRow
                      key={item.id}
                      item={item}
                      all={evidence.items}
                      busy={queue.length > 0}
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
              </div>
            );
          })
        : null}
    </section>
  );
}

function EvidenceRow({
  item,
  all,
  busy,
  onCorrect,
}: {
  item: CaseEvidenceItem;
  all: CaseEvidenceItem[];
  busy: boolean;
  onCorrect: (files: FileList | null) => void;
}) {
  const showable = ["image/jpeg", "image/png", "image/webp"].includes(item.mediaType);
  const versionOf = (id: string | null) => all.find((i) => i.id === id)?.version;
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
      </div>
    </li>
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
