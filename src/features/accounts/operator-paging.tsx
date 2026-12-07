"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { read } from "@/features/repairs/api";
import { control } from "./form";

export const PAGE = 25;

/** Next and back for a list that comes 25 at a time. */
export function Pager({
  offset,
  total,
  onMove,
}: {
  offset: number;
  total: number;
  onMove: (offset: number) => void;
}) {
  if (total <= PAGE && offset === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        size="sm"
        variant="secondary"
        disabled={offset === 0}
        onClick={() => onMove(Math.max(0, offset - PAGE))}
      >
        Back
      </Button>
      <span className="text-sm text-muted">
        {Math.min(offset + 1, total)} to {Math.min(offset + PAGE, total)} of {total}
      </span>
      <Button
        size="sm"
        variant="secondary"
        disabled={offset + PAGE >= total}
        onClick={() => onMove(offset + PAGE)}
      >
        Next
      </Button>
    </div>
  );
}

/** A search box that waits for the typing to stop. */
export function Search({
  label,
  onSearch,
}: {
  label: string;
  onSearch: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [sent, setSent] = useState("");
  useEffect(() => {
    if (text === sent) return;
    const timer = window.setTimeout(() => {
      setSent(text);
      onSearch(text);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [text, sent, onSearch]);
  return (
    <label className="flex max-w-[420px] flex-col gap-1.5 text-sm font-medium">
      {label}
      <input
        className={control}
        type="search"
        maxLength={80}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </label>
  );
}

export type School = { id: string; name: string; town: string };

/** A page of real schools. `version` changes when a school was added. */
export function useSchools(q: string, offset: number, version: number) {
  const [state, setState] = useState<{
    schools: School[];
    total: number;
    error: boolean;
  } | null>(null);
  useEffect(() => {
    let live = true;
    const query = new URLSearchParams({ q, offset: String(offset) });
    fetch(`/api/operator/schools?${query}`, { credentials: "same-origin" })
      .then(async (r) => ({
        schools: await read<School[]>(r),
        total: Number(r.headers.get("x-total-count") ?? 0),
        error: false,
      }))
      .catch(() => ({ schools: [], total: 0, error: true }))
      .then((next) => {
        if (live) setState(next);
      });
    return () => {
      live = false;
    };
  }, [q, offset, version]);
  return state;
}

/** Pages a list that is already loaded. */
export function usePaged<T>(items: T[]): { shown: T[]; pager: ReactNode } {
  const [offset, setOffset] = useState(0);
  // The list can get shorter under the page being looked at.
  const last = Math.max(0, Math.ceil(items.length / PAGE) - 1) * PAGE;
  const from = Math.min(offset, last);
  return {
    shown: items.slice(from, from + PAGE),
    pager: <Pager offset={from} total={items.length} onMove={setOffset} />,
  };
}
