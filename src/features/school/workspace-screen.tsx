"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { PageLoading } from "@/components/ui/page";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { useSession } from "@/data/session";
import { useQuery } from "@/data/use-query";
import { ROLE_NAME, formatDay, homeFor } from "@/features/accounts/api";
import { fileUrl } from "@/features/evidence/upload";
import { actionText, rand, repairHref, stageText } from "@/features/repairs/api";
import { readData } from "@/features/schools/api";
import { useMessages } from "@/i18n";
import type { SchoolReport, SchoolWorkspace } from "@/server/reports/school-workspace";
import {
  AnswerReport,
  ConfirmFinished,
  ContractorSeat,
  InviteContractor,
  OpenRepair,
} from "./actions";
import { ContractorQuotes } from "./contractor-quotes";
import { STATUS_TEXT } from "./status";

const loadWorkspace = () =>
  fetch("/api/schools/workspace", { credentials: "same-origin" }).then((r) =>
    readData<SchoolWorkspace>(r),
  );

/** Loads the school's work, or says why it cannot. */
export function WithWorkspace({
  children,
}: {
  children: (workspace: SchoolWorkspace, reload: () => void) => ReactNode;
}) {
  const { status, session } = useSession();
  if (status === "loading") return <PageLoading />;
  if (session?.user.role !== "school_admin" || session.user.test) {
    return (
      <div className="page-wrap flex max-w-[640px] flex-col gap-4 py-12">
        <h1 className="text-3xl font-bold tracking-[-0.04em]">
          This page is for a school&apos;s own account
        </h1>
        <p className="text-muted">
          {session
            ? `You are signed in as ${session.user.displayName} (${ROLE_NAME[session.user.role]}).`
            : "Sign in with your school's account to open it."}
        </p>
        <ButtonLink
          href={session ? homeFor(session.user) : "/sign-in"}
          className="self-start"
        >
          {session ? "Go to my page" : "Sign in"}
        </ButtonLink>
      </div>
    );
  }
  return <Loaded>{children}</Loaded>;
}

function Loaded({
  children,
}: {
  children: (workspace: SchoolWorkspace, reload: () => void) => ReactNode;
}) {
  const query = useQuery("school-workspace", loadWorkspace);
  if (query.error) {
    return (
      <div role="alert" className="page-wrap flex flex-col items-start gap-3 py-12">
        <p>Your school&apos;s page did not load.</p>
        <Button onClick={query.reload}>Try again</Button>
      </div>
    );
  }
  if (!query.data) return <PageLoading />;
  return children(query.data, query.reload);
}

type Tab = "now" | "reports" | "repairs" | "history" | "team";
const OVER = ["finished", "refunded", "closed"];

/** `/school` for a real school account. */
export function SchoolWorkspaceScreen() {
  return (
    <WithWorkspace>
      {(workspace, reload) => <Workspace workspace={workspace} reload={reload} />}
    </WithWorkspace>
  );
}

function Workspace({
  workspace,
  reload,
}: {
  workspace: SchoolWorkspace;
  reload: () => void;
}) {
  const { session } = useSession();
  const [tab, setTab] = useState<Tab>("now");
  const { school, reports, team } = workspace;
  const inbox = reports.filter((r) => r.status === "new" && r.stage === "needs_prices");
  const repairs = reports.filter((r) => !inbox.includes(r) && !OVER.includes(r.stage));
  const yours = repairs.filter((r) => r.yourMove);

  return (
    <div className="page-wrap flex flex-col gap-6 py-8 sm:py-12">
      <header>
        <h1 className="text-3xl leading-tight font-bold tracking-[-0.045em] sm:text-5xl">
          {school.name}
        </h1>
        <p className="text-muted">
          {school.town}
          {school.emis ? ` · EMIS ${school.emis}` : ""}
        </p>
      </header>
      {session?.user.pending ? (
        <p
          role="status"
          data-testid="pending-notice"
          className="rounded-2xl border-2 border-line-strong bg-surface p-5"
        >
          <strong>BonaWork has not approved your account yet.</strong> You cannot work on
          a repair until an operator approves it. You will get a notification.
        </p>
      ) : null}
      <Tabs
        className="max-sm:flex-wrap max-sm:rounded-3xl"
        label="Parts of your school's page"
        idPrefix="school"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "now", label: "Now" },
          { id: "reports", label: "Reports", count: inbox.length },
          { id: "repairs", label: "Repairs", count: repairs.length },
          { id: "history", label: "History" },
          { id: "team", label: "Team" },
        ]}
      />

      <TabPanel id="now" idPrefix="school" active={tab === "now"}>
        <div className="flex flex-col gap-8">
          {inbox.length + yours.length === 0 ? (
            <p className="text-lg">Nothing needs the school right now.</p>
          ) : (
            <Section id="your-move" title="Waiting for the school">
              {[...yours, ...inbox].map((r) => (
                <ReportRow key={r.id} report={r} onDone={reload} />
              ))}
            </Section>
          )}
          <OpenRepair schoolId={school.id} onDone={reload} />
        </div>
      </TabPanel>

      <TabPanel id="reports" idPrefix="school" active={tab === "reports"}>
        {inbox.length === 0 ? (
          <p>No new reports. A report shows here as soon as someone sends it.</p>
        ) : (
          <Section id="inbox" title="New reports">
            {inbox.map((r) => (
              <ReportRow key={r.id} report={r} onDone={reload} />
            ))}
          </Section>
        )}
      </TabPanel>

      <TabPanel id="repairs" idPrefix="school" active={tab === "repairs"}>
        {repairs.length === 0 ? (
          <p>No repairs in progress. Start one from a report, or open one under Now.</p>
        ) : (
          <Section id="other-repairs" title="Repairs in progress">
            {repairs.map((r) => (
              <ReportRow key={r.id} report={r} onDone={reload} />
            ))}
          </Section>
        )}
      </TabPanel>

      <TabPanel id="history" idPrefix="school" active={tab === "history"}>
        <History reports={reports} />
      </TabPanel>

      <TabPanel id="team" idPrefix="school" active={tab === "team"}>
        <div className="flex flex-col gap-8">
          <Section id="team-list" title="People with a school account">
            {team.map((person) => (
              <li key={person.id} className="border-b border-line py-3">
                <span className="font-semibold">{person.name}</span>
                {person.you ? " (you)" : ""}
                {person.state === "waiting" ? ". Waiting for BonaWork's approval" : ""}
              </li>
            ))}
          </Section>
          <p className="text-muted">
            BonaWork adds and removes school accounts. Ask your BonaWork operator.
          </p>
          <InviteContractor />
        </div>
      </TabPanel>
    </div>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-xl font-semibold tracking-[-0.02em]">
        {title}
      </h2>
      <ul data-testid={id} className="mt-2 border-t border-line">
        {children}
      </ul>
    </section>
  );
}

const lineFor = (report: SchoolReport) =>
  report.status === "new" && report.stage === "needs_prices"
    ? "New report. Read it, then start a repair or decline it."
    : stageText(report, "school");

function ReportRow({ report, onDone }: { report: SchoolReport; onDone: () => void }) {
  const isNew = report.status === "new" && report.stage === "needs_prices";
  return (
    <li className="flex flex-col gap-3 border-b border-line py-5">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:items-center">
        <span className="min-w-0">
          <span className="block text-lg font-semibold break-words">{report.title}</span>
          <span className="text-sm text-muted">
            {report.reference} · {formatDay(report.createdAt)}
          </span>
        </span>
        <span className="text-muted">{lineFor(report)}</span>
        <span className="flex flex-wrap gap-2">
          <ButtonLink
            href={`/school/reports/${report.id}`}
            size="sm"
            variant={isNew ? "primary" : "secondary"}
          >
            {isNew ? "Read the report" : "Details"}
          </ButtonLink>
          {isNew ? null : (
            <ButtonLink
              href={repairHref(report)}
              size="sm"
              variant={report.yourMove ? "primary" : "secondary"}
            >
              {actionText(report)}
            </ButtonLink>
          )}
        </span>
      </div>
      {report.stage === "needs_school" ? (
        <ConfirmFinished report={report} onDone={onDone} />
      ) : null}
      {isNew ? null : <ContractorSeat report={report} onDone={onDone} />}
    </li>
  );
}

/** Every report, together by building or by kind, so a repeat problem shows. */
function History({ reports }: { reports: SchoolReport[] }) {
  const m = useMessages();
  const [by, setBy] = useState<"place" | "kind">("place");
  const groups = new Map<string, { name: string; items: SchoolReport[] }>();
  for (const r of reports) {
    const place = r.location.trim().replace(/\s+/g, " ");
    const name = by === "kind" ? m.category[r.category] : place || "No place given";
    const group = groups.get(name.toLowerCase()) ?? { name, items: [] };
    group.items.push(r);
    groups.set(name.toLowerCase(), group);
  }
  const sorted = [...groups.values()].sort(
    (a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name),
  );
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          aria-pressed={by === "place"}
          variant={by === "place" ? "primary" : "secondary"}
          onClick={() => setBy("place")}
        >
          By building or room
        </Button>
        <Button
          size="sm"
          aria-pressed={by === "kind"}
          variant={by === "kind" ? "primary" : "secondary"}
          onClick={() => setBy("kind")}
        >
          By kind of problem
        </Button>
      </div>
      {sorted.length === 0 ? <p>No reports yet.</p> : null}
      {sorted.map((group) => (
        <Section
          key={group.name}
          id={`history-${group.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
          title={`${group.name} (${group.items.length})`}
        >
          {group.items.map((r) => (
            <li key={r.id} className="flex flex-col border-b border-line py-3">
              <a
                href={`/school/reports/${r.id}`}
                className="font-semibold break-words underline underline-offset-4"
              >
                {r.title}
              </a>
              <span className="text-sm text-muted">
                {formatDay(r.createdAt)} · {STATUS_TEXT[r.status]}
              </span>
            </li>
          ))}
        </Section>
      ))}
      {reports.length >= 200 ? <p>Only the newest 200 reports are shown.</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <a
          href="/api/schools/workspace/download"
          download
          className="inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 font-semibold"
        >
          Download as a spreadsheet (CSV)
        </a>
        <ButtonLink href="/school/summary" variant="secondary">
          Summary for the governing body
        </ButtonLink>
      </div>
      <p className="text-sm text-muted">
        The spreadsheet holds the reports as people wrote them, so keep it inside the
        school. The summary uses only the public wording.
      </p>
    </div>
  );
}

/** `/school/reports/[id]`: one report as it was sent, and what the school can do. */
export function SchoolReportScreen({ id }: { id: string }) {
  return (
    <WithWorkspace>
      {({ reports }, reload) => {
        const report = reports.find((r) => r.id === id);
        return (
          <div className="page-wrap flex max-w-[760px] flex-col gap-6 py-8 sm:py-12">
            <ButtonLink href="/school" variant="quiet" className="self-start px-0">
              Back to our school
            </ButtonLink>
            {report ? (
              <ReportDetails report={report} reload={reload} />
            ) : (
              <p>This report is not in your school&apos;s list.</p>
            )}
          </div>
        );
      }}
    </WithWorkspace>
  );
}

function ReportDetails({ report, reload }: { report: SchoolReport; reload: () => void }) {
  const m = useMessages();
  const router = useRouter();
  const isNew = report.status === "new" && report.stage === "needs_prices";
  const facts: [string, string][] = [
    ["Kind", m.category[report.category]],
    ["Place", report.location || "Not given"],
    ["Number", report.reference],
    ["Sent", formatDay(report.createdAt)],
    ["Status", STATUS_TEXT[report.status]],
  ];
  if (report.impact?.learners)
    facts.push(["Learners who cannot use it", String(report.impact.learners)]);
  if (report.impact?.since) facts.push(["Since", report.impact.since]);
  if (report.totalCents !== null)
    facts.push(["Confirmed price", rand(report.totalCents)]);
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-[-0.04em] break-words">
          {report.title}
        </h1>
        <p className="text-lg">{lineFor(report)}</p>
      </header>
      <p className="break-words whitespace-pre-line">{report.description}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className="font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="rounded-xl bg-brand-soft p-4">
        {report.publication === "public"
          ? `The public reads: "${report.publicTitle}".`
          : report.publication === "waiting"
            ? "The public cannot read this wording yet. BonaWork checks it first. You can start work now."
            : "BonaWork did not publish this wording. The public cannot read it."}
      </p>
      {report.photos.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Photos">
          {report.photos.map((photo, i) => (
            <li key={photo.id}>
              <a
                href={fileUrl(photo.id)}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-11 items-center font-medium underline"
              >
                {photo.mediaType === "application/pdf" ||
                photo.mediaType === "image/heic" ? (
                  `Open file ${i + 1}`
                ) : (
                  // A private file served only to this account; the image optimiser cannot read it.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={fileUrl(photo.id)}
                    alt={`The problem, ${i + 1}`}
                    loading="lazy"
                    className="aspect-square w-full rounded-xl object-cover"
                  />
                )}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {isNew ? (
        <AnswerReport
          report={report}
          onStarted={() => router.push(repairHref(report))}
          onDone={reload}
        />
      ) : (
        <>
          {report.stage === "needs_school" ? (
            <ConfirmFinished report={report} onDone={reload} />
          ) : null}
          <ContractorSeat report={report} onDone={reload} />
          <ContractorQuotes report={report} />
          <ButtonLink href={repairHref(report)} className="self-start">
            {actionText(report)}
          </ButtonLink>
        </>
      )}
    </>
  );
}

/** `/school/summary`: one page to print. Public wording only, because paper travels. */
export function SchoolSummaryScreen() {
  const m = useMessages();
  return (
    <WithWorkspace>
      {({ school, reports }) => {
        const count = (...states: SchoolReport["status"][]) =>
          reports.filter((r) => states.includes(r.status)).length;
        const totals: [string, number][] = [
          ["Reports", reports.length],
          ["New or open", count("new", "open")],
          ["Finished, not checked yet", count("claimed")],
          ["Checked by a reviewer", count("verified")],
          ["Disputed", count("disputed")],
          ["Declined by the school", count("declined")],
        ];
        return (
          <div className="page-wrap flex flex-col gap-6 py-8 print:py-0">
            <div className="no-print flex flex-wrap gap-3">
              <Button onClick={() => window.print()}>Print</Button>
              <ButtonLink href="/school" variant="secondary">
                Back to our school
              </ButtonLink>
            </div>
            <header>
              <h1 className="text-3xl font-bold tracking-[-0.04em]">
                Repairs at {school.name}
              </h1>
              <p>
                For the school governing body. {formatDay(new Date().toISOString())}.
                {school.emis ? ` EMIS ${school.emis}.` : ""}
              </p>
            </header>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {totals.map(([label, n]) => (
                <div key={label} className="border-t border-line-strong pt-2">
                  <dt className="text-sm">{label}</dt>
                  <dd className="text-2xl font-bold">{n}</dd>
                </div>
              ))}
            </dl>
            <ul className="flex flex-col">
              {reports.map((r) => (
                <li
                  key={r.id}
                  className="grid break-inside-avoid gap-x-4 border-b border-line py-2 sm:grid-cols-[1.4fr_1fr_1.2fr] print:grid-cols-[1.4fr_1fr_1.2fr]"
                >
                  <span className="font-semibold break-words">{r.publicTitle}</span>
                  <span className="text-sm">
                    {r.reference}, {formatDay(r.createdAt)}, {m.category[r.category]}
                  </span>
                  <span className="text-sm">
                    {STATUS_TEXT[r.status]}
                    {r.totalCents === null ? "" : `. Price ${rand(r.totalCents)}`}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-sm">
              A repair counts as checked only after an independent reviewer has signed it.
              {reports.length >= 200 ? " This page shows the newest 200 reports." : ""}
            </p>
          </div>
        );
      }}
    </WithWorkspace>
  );
}
