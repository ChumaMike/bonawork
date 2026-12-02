"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { ApiError } from "@/data/errors";
import { useSession } from "@/data/session";
import { announceChange, notificationsApi, type NotificationList } from "./api";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-ZA", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/** `/notifications`: what happened on your repairs, and what needs you. */
export function NotificationsScreen() {
  const { status, session } = useSession();
  const [list, setList] = useState<NotificationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signedIn = Boolean(session);

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    notificationsApi
      .list()
      .then((next) => {
        if (live) setList(next);
      })
      .catch((caught: unknown) => {
        if (live)
          setError(
            caught instanceof ApiError
              ? caught.message
              : "Your notifications could not be loaded. Reload the page to try again.",
          );
      });
    return () => {
      live = false;
    };
  }, [signedIn]);

  async function markRead(ids?: string[]) {
    setBusy(true);
    try {
      setList(await notificationsApi.markRead(ids));
      announceChange();
      setError(null);
    } catch {
      setError("That could not be saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (status === "loading") {
    return (
      <div className="page-wrap py-10">
        <p role="status" className="text-muted">
          Loading…
        </p>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="page-wrap flex max-w-[620px] flex-col gap-4 py-10 sm:py-14">
        <h1 className="text-[2rem] leading-tight font-bold tracking-[-0.04em]">
          Sign in to see your notifications
        </h1>
        <ButtonLink href="/sign-in" variant="secondary" className="self-start">
          Go to sign in
        </ButtonLink>
      </div>
    );
  }

  return (
    <div className="page-wrap flex max-w-[760px] flex-col gap-6 py-10 sm:py-14">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="text-[2.25rem] leading-none font-bold tracking-[-0.045em]">
            Notifications
          </h1>
          <p className="text-muted">
            {list === null
              ? "What happened on your repairs, and what needs you."
              : list.unread === 0
                ? "Nothing new."
                : `${list.unread} new.`}
          </p>
        </div>
        {list && list.unread > 0 ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void markRead()}
          >
            Mark all as read
          </Button>
        ) : null}
      </header>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      {list === null && !error ? (
        <p role="status" className="text-muted">
          Loading…
        </p>
      ) : null}
      {list && list.items.length === 0 ? (
        <p className="text-muted">
          No notifications yet. You will get one here when a repair needs you.
        </p>
      ) : null}
      {list && list.items.length > 0 ? (
        <ul className="border-t border-line" data-testid="notification-list">
          {list.items.map((note) => (
            <li key={note.id} className="border-b border-line">
              <Link
                href={note.href}
                onClick={() => {
                  if (!note.read) void markRead([note.id]);
                }}
                className="flex flex-col gap-1 px-1 py-4 hover:bg-sunken"
              >
                <span className="flex items-baseline justify-between gap-4">
                  <span className={note.read ? "font-medium" : "font-bold"}>
                    {note.read ? null : <span className="sr-only">New: </span>}
                    {note.title}
                  </span>
                  <span className="shrink-0 text-sm text-muted">
                    {when(note.createdAt)}
                  </span>
                </span>
                <span className={note.read ? "text-muted" : undefined}>{note.body}</span>
                {note.repair ? (
                  <span className="text-sm text-muted">
                    {note.repair.title}, {note.repair.reference}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
