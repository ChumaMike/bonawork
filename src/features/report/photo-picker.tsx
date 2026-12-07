"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { readyPhoto } from "./send";

export const MAX_PHOTOS = 5;

export function Thumb({ file }: { file: File }) {
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  // A picture on this phone; the image optimiser does not apply.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" className="size-20 shrink-0 rounded-xl object-cover" />;
}

/** Take or choose up to five photos. Each is made smaller on the phone first. */
export function PhotoPicker({
  photos,
  onChange,
}: {
  photos: File[];
  onChange: (photos: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const full = photos.length >= MAX_PHOTOS;

  function open(camera: boolean) {
    const element = input.current;
    if (!element) return;
    if (camera) element.setAttribute("capture", "environment");
    else element.removeAttribute("capture");
    element.multiple = !camera;
    element.click();
  }

  async function add(files: File[]) {
    if (files.length === 0) return;
    setBusy(true);
    const room = files.slice(0, MAX_PHOTOS - photos.length);
    const ready: File[] = [];
    // One at a time: a cheap phone cannot hold five large photos at once.
    for (const file of room) ready.push(await readyPhoto(file));
    onChange([...photos, ...ready]);
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        ref={input}
        type="file"
        accept="image/*"
        aria-label="Choose photos"
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          void add([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <Button size="lg" disabled={full} loading={busy} onClick={() => open(true)}>
          <Icon name="camera" />
          Take a photo
        </Button>
        <Button
          size="lg"
          variant="secondary"
          disabled={full || busy}
          onClick={() => open(false)}
        >
          <Icon name="image" />
          Choose from phone
        </Button>
      </div>
      <p className="text-sm text-muted">
        Up to {MAX_PHOTOS} photos. Do not show children&apos;s faces. The photos are not
        public.
      </p>
      <ul className="flex flex-col gap-2" aria-live="polite">
        {photos.map((file, i) => (
          <li key={`${file.name}-${file.size}-${i}`} className="flex items-center gap-3">
            <Thumb file={file} />
            <span className="flex-1 font-medium">Photo {i + 1}</span>
            <Button
              variant="quiet"
              size="sm"
              aria-label={`Remove photo ${i + 1}`}
              onClick={() => onChange(photos.filter((_, n) => n !== i))}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
