"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { useSession } from "@/data/session";
import type { SessionRole } from "@/data/types";
import { ROLE_AS, formatDay, homeFor } from "@/features/accounts/api";
import {
  actionText,
  messageOf,
  repairHref,
  repairsApi,
  stageText,
  type Seat,
  type WorkRepair,
} from "./api";

const ROLE_FOR: Record<Seat, SessionRole> = {
  funder: "buyer",
  contractor: "supplier",
  reviewer: "independent_reviewer",
};

export type Group = {
  id: string;
  title: string;
  has: (repair: WorkRepair) => boolean;
};

const cacheKey = (userId: string) => `bona:work:${userId}`;

/** The last list this tab loaded, to show while the signal is weak. */
function lastList(userId: string): WorkRepair[] | null {
  try {
    const raw = window.sessionStorage.getItem(cacheKey(userId));
    return raw ? (JSON.parse(raw) as WorkRepair[]) : null;
  } catch {
    return null;
  }
}

/**
 * A funder's, contractor's or reviewer's page: their repairs in groups, each
 * with where it stands and the next step. A repair sits in the first group
 * that takes it.
 */
export function WorkBench({
  kind,
  title,
  lead,
  empty,
  groups,
  tools,
  children,
}: {
  kind: Seat;
  title: string;
  lead: string;
  empty: string;
  groups: Group[];
  tools?: ReactNode;
  children: (repair: WorkRepair, reload: () => Promise<void>) => ReactNode;
}) {
  const { session } = useSession();
  const [repairs, setRepairs] = useState<WorkRepair[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const userId = session?.user.role === ROLE_FOR[kind] ? session.user.id : null;

  const reload = useCallback(async () => {
    if (!userId) return;
    setBusy(true);
    try {
      const next = await repairsApi.work();
      setRepairs(next);
      setError(null);
      try {
        window.sessionStorage.setItem(cacheKey(userId), JSON.stringify(next));
      } catch {
        // Private mode or a full store: the page still works.
      }
    } catch (caught) {
      setRepairs((now) => now ?? lastList(userId));
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }, [userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load
    void reload();
  }, [reload]);

  if (!session) return null;
  if (!userId) {
    return (
      <div className="page-wrap flex max-w-[640px] flex-col gap-4 py-12">
        <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">
          This page is for {ROLE_AS[ROLE_FOR[kind]]}
        </h1>
        <p className="text-base leading-relaxed text-muted">
          You are signed in as {session.user.displayName}. Your own page has your work.
        </p>
        <ButtonLink href={homeFor(session.user)} className="self-start">
          Go to my page
        </ButtonLink>
      </div>
    );
  }

  const left = new Set(repairs ?? []);
  const sections = groups.map((group) => {
    const rows = [...left].filter(group.has);
    rows.forEach((r) => left.delete(r));
    return { ...group, rows };
  });

  return (
    <div className="page-wrap flex flex-col gap-10 py-10 sm:py-14">
      <header className="flex max-w-[700px] flex-col gap-3">
        <h1 className="text-3xl leading-none font-bold tracking-[-0.045em] sm:text-5xl">
          {title}
        </h1>
        <p className="text-lg leading-relaxed text-muted">{lead}</p>
        {tools}
      </header>
      {session.user.pending ? (
        <div
          role="status"
          data-testid="pending-notice"
          className="flex max-w-[700px] flex-col gap-2 rounded-2xl border-2 border-line-strong bg-surface p-5"
        >
          <p className="font-semibold">BonaWork has not approved your account yet</p>
          <p className="text-muted">
            You can sign in, but you cannot work on a repair until a BonaWork operator
            approves the account. You will get a notification when that happens.
          </p>
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="font-medium text-danger">
            {error}
            {repairs ? " This is the list from before." : ""}
          </p>
          <Button
            size="sm"
            variant="secondary"
            loading={busy}
            onClick={() => void reload()}
          >
            Try again
          </Button>
        </div>
      ) : null}
      {repairs === null ? (
        error ? null : (
          <p role="status" className="text-muted">
            Loading your repairs…
          </p>
        )
      ) : repairs.length === 0 ? (
        <p className="max-w-[640px] text-base text-muted">{empty}</p>
      ) : null}
      {sections.map(({ id, title: heading, rows }) =>
        rows.length === 0 ? null : (
          <section key={id} aria-labelledby={id} className="flex flex-col gap-3">
            <h2 id={id} className="text-xl font-semibold tracking-[-0.02em]">
              {heading} ({rows.length})
            </h2>
            <ul className="border-t border-line" data-testid={id}>
              {rows.map((repair) => (
                <li
                  key={repair.id}
                  className="flex flex-col gap-4 border-b border-line px-1 py-5"
                >
                  <div className="grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_auto] sm:items-center">
                    <span className="min-w-0">
                      <span className="block text-lg font-semibold break-words">
                        {repair.title}
                      </span>
                      <span className="text-sm text-muted">
                        {repair.school} · {repair.reference} · opened{" "}
                        {formatDay(repair.createdAt)}
                      </span>
                    </span>
                    <span className="leading-snug text-muted">
                      {stageText(repair, kind)}
                    </span>
                    <ButtonLink
                      href={repairHref(repair)}
                      variant={repair.yourMove ? "primary" : "secondary"}
                      size="sm"
                    >
                      {actionText(repair)}
                    </ButtonLink>
                  </div>
                  {children(repair, reload)}
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
      <MoneyNote repairs={repairs ?? []} />
    </div>
  );
}

function MoneyNote({ repairs }: { repairs: WorkRepair[] }) {
  if (repairs.some((r) => r.bank)) {
    return (
      <p className="text-sm text-muted">
        The funder pays the contractor by bank transfer. BonaWork does not hold or move
        the money.
      </p>
    );
  }
  return repairs.some((r) => r.checks) ? (
    <p className="text-sm text-muted">Test rand. No real money moves yet.</p>
  ) : null;
}
