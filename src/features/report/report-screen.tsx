"use client";

import { DemoBadge } from "@/components/demo-badge";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { PageLoading } from "@/components/ui/page";
import { getApi } from "@/data/api";
import { useAudience } from "@/data/audience";
import { ApiError } from "@/data/errors";
import { useSession } from "@/data/session";
import { ISSUE_CATEGORIES, type LearnerImpact } from "@/data/types";
import { control } from "@/features/accounts/form";
import { SpeakToReport } from "@/features/agent/voice";
import {
  findSchools,
  usePages,
  useSettled,
  type ListedSchool,
} from "@/features/schools/api";
import { MoreButton } from "@/features/schools/more-button";
import { ReportBench } from "@/features/workbench/report";
import { useMessages } from "@/i18n";
import { clearDraft, emptyDraft, readDraft, saveDraft, type Draft } from "./draft-store";
import { PhotoPicker, Thumb } from "./photo-picker";
import { clearPhotos, loadPhotos, savePhotos } from "./photo-store";
import { AboutStep } from "./about-step";
import { SafetyNotice } from "./safety-notice";
import { sendReport } from "./send";
import { SentPanel } from "./sent-panel";

/** `/report`. Everyone is first asked whether someone is in danger. */
export function ReportScreen() {
  const audience = useAudience();
  if (audience.status === "loading") return <PageLoading />;
  if (audience.role && !audience.community) return <StaffReport />;
  return <CommunityReport />;
}

/** Staff get the same first question. The walk-through's people go straight to their task. */
function StaffReport() {
  const { session } = useSession();
  const [broken, setBroken] = useState(false);
  if (broken || session?.user.test) return <ReportBench />;
  return (
    <div className="page-wrap flex max-w-[680px] flex-col gap-6 py-6 sm:py-10">
      <AboutStep onBroken={() => setBroken(true)} onDanger={() => {}} />
    </div>
  );
}

function cleanImpact(impact: LearnerImpact): LearnerImpact | undefined {
  const out: LearnerImpact = {};
  if (impact.learners && impact.learners > 0) out.learners = Math.round(impact.learners);
  if (impact.since?.trim()) out.since = impact.since.trim();
  return Object.keys(out).length ? out : undefined;
}

const STEPS = ["Which school?", "What is broken?", "Add a photo", "Check your report"];

function CommunityReport() {
  const params = useSearchParams();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [kept, setKept] = useState(false);

  useEffect(() => {
    let live = true;
    async function start() {
      const stored = readDraft();
      const files = stored ? await loadPhotos() : [];
      const next = stored ?? emptyDraft();
      const preset = params.get("school");
      if (preset && !next.sent && next.school?.id !== preset) {
        const school = await getApi()
          .getSchool(preset)
          .catch(() => null);
        if (school) {
          next.school = school;
          next.step = 0;
        }
      }
      if (!live) return;
      setPhotos(files);
      setKept(Boolean(stored && !stored.sent && stored.text));
      setDraft(next);
    }
    void start();
    return () => {
      live = false;
    };
    // The draft is read once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = useCallback((part: Partial<Draft>) => {
    setDraft((now) => {
      if (!now) return now;
      const next = { ...now, ...part };
      saveDraft(next);
      return next;
    });
  }, []);
  const changePhotos = useCallback((next: File[]) => {
    setPhotos(next);
    void savePhotos(next);
  }, []);
  const photoSent = useCallback((photo: File) => {
    setPhotos((now) => {
      const left = now.filter((p) => p !== photo);
      void savePhotos(left);
      return left;
    });
  }, []);

  function startAgain() {
    clearDraft();
    void clearPhotos();
    setPhotos([]);
    setKept(false);
    setDraft(emptyDraft());
  }

  // Everything arrived: nothing about the report stays in the draft.
  const finished = Boolean(draft?.sent) && photos.length === 0;
  useEffect(() => {
    if (!finished) return;
    clearDraft();
    void clearPhotos();
  }, [finished]);

  if (!draft) return <PageLoading />;
  return (
    <div className="page-wrap flex max-w-[680px] flex-col gap-6 py-6 sm:py-10">
      {draft.sent ? (
        <SentPanel
          sent={draft.sent}
          photos={photos}
          anonymous={draft.anonymous}
          onPhotoSent={photoSent}
          onNew={startAgain}
        />
      ) : !draft.broken ? (
        <AboutStep
          onBroken={() => change({ broken: true })}
          // Nothing about this choice, or a report begun before it, stays on the phone.
          onDanger={startAgain}
        />
      ) : (
        <>
          {kept ? (
            <p className="flex flex-wrap items-center gap-x-3 rounded-xl bg-brand-soft px-4 py-2">
              We kept the report you started on this phone.
              <Button variant="quiet" size="sm" onClick={startAgain}>
                Start again
              </Button>
            </p>
          ) : null}
          <Steps
            draft={draft}
            photos={photos}
            change={change}
            changePhotos={changePhotos}
          />
        </>
      )}
    </div>
  );
}

function Steps({
  draft,
  photos,
  change,
  changePhotos,
}: {
  draft: Draft;
  photos: File[];
  change: (part: Partial<Draft>) => void;
  changePhotos: (photos: File[]) => void;
}) {
  const m = useMessages();
  const { session } = useSession();
  const heading = useRef<HTMLHeadingElement>(null);
  const trap = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { step, school } = draft;

  function go(next: number) {
    setError(null);
    change({ step: next });
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0 });
      heading.current?.focus();
    });
  }

  function forward() {
    if (step === 0 && !school) return setError("Choose the school.");
    if (step === 0 && school?.acceptsReports === false)
      return setError("Choose a school that takes part in BonaWork.");
    if (step === 1 && !draft.category)
      return setError("Choose what kind of problem it is.");
    if (step === 1 && draft.text.trim().length < 3)
      return setError("Say what is broken in a sentence.");
    go(step + 1);
  }

  async function send() {
    if (!school || !draft.category || busy) return;
    setBusy(true);
    setError(null);
    try {
      const sent = await sendReport({
        submissionKey: draft.key,
        schoolId: school.id,
        category: draft.category,
        text: draft.text,
        location: draft.location,
        anonymous: draft.anonymous,
        impact: cleanImpact(draft.impact),
        trap: trap.current?.value ?? "",
      });
      change({ sent });
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "There is no connection. Your report is kept on this phone. Press Send again when you have signal. It will not be sent twice.",
      );
      setBusy(false);
    }
  }

  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="text-sm font-medium text-muted">
          Step {step + 1} of {STEPS.length}. No account needed.
        </p>
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-3xl font-semibold tracking-[-0.035em] outline-none"
        >
          {STEPS[step]}
        </h1>
      </header>

      {step === 0 ? (
        <SchoolStep school={school} onChoose={(next) => change({ school: next })} />
      ) : null}

      {step === 1 ? (
        <>
          <SafetyNotice />
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="mb-2 font-semibold">Kind of problem</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {ISSUE_CATEGORIES.map((c) => (
                <label
                  key={c}
                  className={cn(
                    "flex min-h-12 items-center gap-3 rounded-xl px-3.5",
                    draft.category === c
                      ? "border-2 border-brand bg-brand-soft font-semibold"
                      : "border border-line-strong bg-surface",
                  )}
                >
                  <input
                    type="radio"
                    name="category"
                    checked={draft.category === c}
                    onChange={() => change({ category: c })}
                    className="size-5 accent-[var(--color-brand)]"
                  />
                  {m.category[c]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1.5 font-semibold">
            Say what is broken
            <textarea
              rows={4}
              maxLength={5000}
              value={draft.text}
              placeholder="Two of the four girls' toilets leak and cannot be flushed."
              onChange={(e) => change({ text: e.target.value })}
              className={cn(control, "py-3 leading-relaxed")}
            />
          </label>
          {session ? (
            <SpeakToReport
              onText={(heard) => change({ text: `${draft.text} ${heard}`.trim() })}
            />
          ) : null}
          <label className="flex flex-col gap-1.5 font-semibold">
            Where at the school? (optional)
            <input
              value={draft.location}
              maxLength={200}
              placeholder="Block B, next to the hall"
              onChange={(e) => change({ location: e.target.value })}
              className={control}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 font-semibold">
              Learners who cannot use it (optional)
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={draft.impact.learners ?? ""}
                onChange={(e) =>
                  change({
                    impact: {
                      ...draft.impact,
                      learners: e.target.value ? Number(e.target.value) : undefined,
                    },
                  })
                }
                className={control}
              />
            </label>
            <label className="flex flex-col gap-1.5 font-semibold">
              Since when? (optional)
              <input
                value={draft.impact.since ?? ""}
                maxLength={80}
                placeholder="About 3 weeks"
                onChange={(e) =>
                  change({ impact: { ...draft.impact, since: e.target.value } })
                }
                className={control}
              />
            </label>
          </div>
        </>
      ) : null}

      {step === 2 ? <PhotoPicker photos={photos} onChange={changePhotos} /> : null}

      {step === 3 && school ? (
        <>
          <dl className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5">
            <Row label="School" onEdit={() => go(0)}>
              {school.name}, {school.town}
            </Row>
            <Row label="Problem" onEdit={() => go(1)}>
              {draft.category ? m.category[draft.category] : ""}. {draft.text}
              {draft.location ? ` (${draft.location})` : ""}
            </Row>
            <Row label="Photos" onEdit={() => go(2)}>
              {photos.length === 0 ? (
                "None"
              ) : (
                <span className="flex flex-wrap gap-2">
                  {photos.map((photo, i) => (
                    <Thumb key={i} file={photo} />
                  ))}
                </span>
              )}
            </Row>
          </dl>
          {session ? (
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={draft.anonymous}
                onChange={(e) => change({ anonymous: e.target.checked })}
                className="size-5 accent-[var(--color-brand)]"
              />
              Leave my account off the report
            </label>
          ) : null}
          <p className="text-sm text-muted">
            The school reads your report as you wrote it. Check that it does not name a
            child.
          </p>
          {/* A trap for scripts. People and screen readers never reach it. */}
          <div
            aria-hidden="true"
            className="absolute -left-[9999px] size-px overflow-hidden"
          >
            <input ref={trap} name="leave_empty" tabIndex={-1} autoComplete="off" />
          </div>
        </>
      ) : null}

      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-3">
        <Button
          size="lg"
          variant="secondary"
          disabled={busy}
          onClick={() => (step > 0 ? go(step - 1) : change({ broken: false }))}
        >
          Back
        </Button>
        {step < 3 ? (
          <Button size="lg" onClick={forward} className="flex-1">
            {step === 2 && photos.length === 0 ? "Continue without a photo" : "Continue"}
          </Button>
        ) : (
          <Button size="lg" loading={busy} onClick={send} className="flex-1">
            Send the report
          </Button>
        )}
      </div>
    </>
  );
}

function Row({
  label,
  onEdit,
  children,
}: {
  label: string;
  onEdit: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <dt className="text-sm text-muted">{label}</dt>
        <dd className="font-medium break-words">{children}</dd>
      </div>
      <Button
        variant="quiet"
        size="sm"
        aria-label={`Change ${label.toLowerCase()}`}
        onClick={onEdit}
      >
        Change
      </Button>
    </div>
  );
}

function SchoolStep({
  school,
  onChoose,
}: {
  school: ListedSchool | null;
  onChoose: (school: ListedSchool | null) => void;
}) {
  const [text, setText] = useState("");
  const q = useSettled(text.trim());
  const list = usePages(`report-schools:${q}`, (page) => findSchools(q, page));

  if (school) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-2xl border-2 border-brand bg-surface p-5">
        <p className="text-sm text-muted">Chosen school</p>
        <p className="text-xl font-semibold">{school.name}</p>
        <DemoBadge sample={school.sample} />
        <p>
          {school.town}, {school.province}
        </p>
        {school.acceptsReports === false ? <NotTakingPart /> : null}
        <Button variant="secondary" size="sm" onClick={() => onChoose(null)}>
          Change school
        </Button>
      </div>
    );
  }
  return (
    <>
      <label className="flex flex-col gap-1.5 font-semibold">
        Find your school
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="School name or town"
          autoComplete="off"
          className={control}
        />
      </label>
      {list.error ? (
        <p role="alert" className="flex flex-wrap items-center gap-3 text-danger">
          The schools did not load.
          <Button size="sm" variant="secondary" onClick={list.reload}>
            Try again
          </Button>
        </p>
      ) : !list.rows ? (
        <p role="status" className="text-muted">
          Looking for schools…
        </p>
      ) : list.rows.length === 0 ? (
        <p role="status">No school matches. Check the spelling, or try the town.</p>
      ) : (
        <div>
          <ul className="flex flex-col gap-2">
            {list.rows.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onChoose(s)}
                  className="flex min-h-14 w-full flex-col items-start justify-center rounded-xl border border-line-strong bg-surface px-4 py-2 text-left hover:border-ink"
                >
                  <span className="flex flex-wrap items-center gap-2 font-semibold">
                    {s.name}
                    <DemoBadge sample={s.sample} />
                  </span>
                  <span className="text-sm text-muted">
                    {s.town}, {s.district}
                    {s.acceptsReports === false ? ". Not taking part yet" : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <MoreButton list={list} />
        </div>
      )}
    </>
  );
}

function NotTakingPart() {
  return (
    <p role="alert" className="font-medium text-danger">
      This school has not joined BonaWork, so nobody there would get your report. Tell the
      school, or phone the Department of Basic Education on 0800 202 933.
    </p>
  );
}
