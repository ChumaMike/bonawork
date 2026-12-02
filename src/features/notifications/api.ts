/** Browser calls for a person's notifications. */
import { useEffect, useState } from "react";
import { apiErrorFrom } from "@/data/http-api";

export type Notification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  repair: { id: string; reference: string; title: string } | null;
  href: string;
  createdAt: string;
  read: boolean;
};

export type NotificationList = { unread: number; items: Notification[] };

async function read(response: Response): Promise<NotificationList> {
  let body: { data?: NotificationList; error?: { code: string; message: string } } = {};
  try {
    body = await response.json();
  } catch {
    // Not JSON: the status check below reports it.
  }
  if (!response.ok || body.error) {
    throw apiErrorFrom(
      body.error?.code,
      body.error?.message ?? `Request failed (${response.status}).`,
      response.status,
    );
  }
  return body.data as NotificationList;
}

export const notificationsApi = {
  list: () => fetch("/api/notifications", { credentials: "same-origin" }).then(read),
  markRead: (ids?: string[]) =>
    fetch("/api/notifications", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ids ? { ids } : {}),
    }).then(read),
};

/** Tells the header's count to read again, e.g. after notes were marked read. */
const CHANGED = "bona:notifications-changed";
export const announceChange = () => window.dispatchEvent(new Event(CHANGED));

/**
 * How many unread notes the signed-in person has. Reads once, then every
 * minute while the tab is in view. `on` is false for signed-out visitors and
 * for the walk-through's test accounts, which get no notes.
 */
export function useUnreadCount(on: boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      notificationsApi
        .list()
        .then((list) => {
          if (live) setCount(list.unread);
        })
        .catch(() => {
          // The count is a convenience: a failed read leaves the last one.
        });
    };
    load();
    const timer = window.setInterval(load, 60_000);
    document.addEventListener("visibilitychange", load);
    window.addEventListener(CHANGED, load);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener(CHANGED, load);
    };
  }, [on]);
  return on ? count : 0;
}
