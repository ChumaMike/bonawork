"use client";

import { useEffect, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { rememberReference } from "@/features/track/recent";
import { Thumb } from "./photo-picker";
import { sendPhoto, type Sent } from "./send";

/** What happens after a report, by whether its wording is public yet. */
export const nextSteps = (publication: Sent["publication"]): string[] => {
  if (publication === "declined") {
    return [
      "BonaWork did not publish the words of this report.",
      "If someone is being hurt or is in danger, phone the police on 10111 or Childline on 116.",
    ];
  }
  return [
    "The school can read your report now. It decides what to do next.",
    publication === "waiting"
      ? "BonaWork checks the wording before the public can read it. Until then people see only the school, the kind of problem, the date and your number."
      : "Your report is public.",
    "A repair counts as done only after an independent reviewer has checked it.",
  ];
};

/** The report arrived: its number, the photos still going, and what happens next. */
export function SentPanel({
  sent,
  photos,
  anonymous,
  onPhotoSent,
  onNew,
}: {
  sent: Sent;
  /** The photos not sent yet. */
  photos: File[];
  anonymous: boolean;
  onPhotoSent: (photo: File) => void;
  onNew: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const busy = useRef(false);
  const [hadPhotos] = useState(photos.length > 0);
  const [failed, setFailed] = useState<ReadonlyMap<File, string>>(new Map());

  useEffect(() => {
    heading.current?.focus();
    rememberReference({
      reference: sent.reference,
      issueId: sent.issueId,
      title: sent.title,
    });
  }, [sent]);

  const next = photos.find((photo) => !failed.has(photo));
  useEffect(() => {
    if (!next || busy.current) return;
    busy.current = true;
    // An earlier try may have arrived before the signal dropped or the page
    // reloaded, so "already attached" always counts as sent here.
    sendPhoto(sent, next, { anonymous, again: true })
      .then(
        () => onPhotoSent(next),
        (error: unknown) =>
          setFailed((map) =>
            new Map(map).set(
              next,
              error instanceof TypeError
                ? "The connection dropped."
                : error instanceof Error
                  ? error.message
                  : "It was not sent.",
            ),
          ),
      )
      .finally(() => {
        busy.current = false;
      });
  }, [next, sent, anonymous, onPhotoSent]);

  function retry(photo: File) {
    setFailed((map) => {
      const left = new Map(map);
      left.delete(photo);
      return left;
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-3xl font-semibold tracking-[-0.035em] outline-none"
      >
        Your report was received
      </h1>
      <div className="rounded-2xl border-2 border-brand bg-surface p-5">
        <p className="text-sm text-muted">Your report number</p>
        <div className="flex flex-wrap items-center gap-2">
          <p
            data-testid="receipt-reference"
            className="font-mono text-[clamp(1.5rem,7.5vw,2.25rem)] font-medium whitespace-nowrap"
          >
            {sent.reference}
          </p>
          <CopyButton value={sent.reference} label="report number" />
        </div>
        <p className="mt-2">
          {sent.schoolName}. Take a screenshot or write the number down. You need no
          account to follow the report.
        </p>
      </div>
      <p
        role="status"
        className={hadPhotos && photos.length === 0 ? "font-medium" : "sr-only"}
      >
        {hadPhotos && photos.length === 0 ? "All your photos were sent." : ""}
      </p>
      {photos.length > 0 ? (
        <section aria-label="Photos still to send" className="flex flex-col gap-3">
          <ul className="flex flex-col gap-3">
            {photos.map((photo, i) => (
              <li key={`${photo.name}-${i}`} className="flex items-center gap-3">
                <Thumb file={photo} />
                {failed.has(photo) ? (
                  <div role="alert" className="flex flex-col items-start gap-2">
                    <span className="font-medium text-danger">
                      This photo was not sent. {failed.get(photo)}
                    </span>
                    <Button size="sm" variant="secondary" onClick={() => retry(photo)}>
                      Try again
                    </Button>
                  </div>
                ) : (
                  <span role="status">Sending this photo. Keep the page open.</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="after-title">
        <h2 id="after-title" className="text-xl font-semibold">
          What happens next
        </h2>
        <ol className="mt-2 flex list-decimal flex-col gap-2 pl-5">
          {nextSteps(sent.publication).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </section>
      <div className="flex flex-wrap gap-3">
        <ButtonLink href="/track">Follow my report</ButtonLink>
        <Button variant="secondary" onClick={onNew}>
          Report something else
        </Button>
      </div>
    </div>
  );
}
