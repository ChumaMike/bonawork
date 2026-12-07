/** Pages of schools and public reports, from the server or the sample data. */
"use client";

import { useEffect, useState } from "react";
import { getApi } from "@/data/api";
import { apiErrorFrom } from "@/data/http-api";
import type { IssueFilter, IssueSummary, School } from "@/data/types";

export type ListedSchool = School & { acceptsReports?: boolean };
export type ListedIssue = IssueSummary & {
  publication?: "public" | "waiting" | "declined";
};
export interface Page<T> {
  rows: T[];
  total: number;
}

/** Reads `{ data }` or throws the server's own message. */
export async function readData<T>(response: Response): Promise<T> {
  const body: { data?: T; error?: { code: string; message: string } } = await response
    .json()
    .catch(() => ({}));
  if (!response.ok || body.error) {
    throw apiErrorFrom(
      body.error?.code,
      body.error?.message ?? `Request failed (${response.status}).`,
      response.status,
    );
  }
  return body.data as T;
}

async function pageOf<T>(
  path: string,
  query: Record<string, string | number | undefined>,
): Promise<Page<T>> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const response = await fetch(`${path}?${params}`, { credentials: "same-origin" });
  const rows = await readData<T[]>(response);
  return { rows, total: Number(response.headers.get("x-total-count") ?? rows.length) };
}

export async function findSchools(q: string, page = 0): Promise<Page<ListedSchool>> {
  if (getApi().source === "live") return pageOf("/api/schools", { q, page });
  const rows = await getApi().searchSchools(q);
  return { rows, total: rows.length };
}

export async function findIssues(
  filter: IssueFilter,
  page = 0,
): Promise<Page<ListedIssue>> {
  if (getApi().source === "live") return pageOf("/api/issues", { ...filter, page });
  const rows = await getApi().listIssues(filter);
  return { rows, total: rows.length };
}

/** The value once typing has paused, so each letter is not a search. */
export function useSettled<T>(value: T, ms = 250): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** The first page, then more when asked. A new `key` starts again. */
export function usePages<T>(key: string, load: (page: number) => Promise<Page<T>>) {
  const [state, setState] = useState<{
    key: string;
    rows?: T[];
    total: number;
    pages: number;
    error: boolean;
  }>({ key, total: 0, pages: 0, error: false });
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    load(0).then(
      ({ rows, total }) => {
        if (live) setState({ key, rows, total, pages: 1, error: false });
      },
      () => {
        if (live) setState({ key, total: 0, pages: 0, error: true });
      },
    );
    return () => {
      live = false;
    };
    // `key` describes the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  async function more() {
    setBusy(true);
    try {
      const next = await load(state.pages);
      setState((now) =>
        now.key === key
          ? {
              ...now,
              rows: [...(now.rows ?? []), ...next.rows],
              total: next.total,
              pages: now.pages + 1,
            }
          : now,
      );
    } catch {
      // The button stays, so the person can press it again.
    }
    setBusy(false);
  }

  const current = state.key === key;
  return {
    rows: current ? state.rows : undefined,
    total: current ? state.total : 0,
    error: current && state.error,
    hasMore: current && (state.rows?.length ?? 0) < state.total,
    busy,
    more,
    reload: () => setAttempt((n) => n + 1),
  };
}
