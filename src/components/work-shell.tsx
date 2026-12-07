"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useSession } from "@/data/session";
import type { Session } from "@/data/types";
import { useUnreadCount } from "@/features/notifications/api";
import { cn } from "./ui/cn";
import { Icon, type IconName } from "./ui/icon";

/**
 * How a signed-in person with a real account moves around: a rail down the
 * left on a wide screen, a bar along the bottom on a phone. Both hold the
 * same few places, with a count where something is waiting.
 *
 * The walk-through's test accounts and signed-out visitors get neither: they
 * keep the site's own header.
 */
type Place = {
  href: string;
  /** In the rail. */
  label: string;
  /** In the phone bar, where room is short. */
  short: string;
  icon: IconName;
  count?: number;
  /** Not in the phone bar (the rail has room for it). */
  railOnly?: boolean;
};

const WORK: Partial<Record<Session["user"]["role"], Omit<Place, "count">>> = {
  school_admin: {
    href: "/school",
    label: "Our repairs",
    short: "Repairs",
    icon: "school",
  },
  buyer: { href: "/fund", label: "Repairs to fund", short: "To fund", icon: "lock" },
  supplier: { href: "/jobs", label: "My jobs", short: "My jobs", icon: "wrench" },
  independent_reviewer: {
    href: "/checks",
    label: "My checks",
    short: "Checks",
    icon: "shieldCheck",
  },
};

type OperatorCounts = { repairs: number; people: number; reports: number };

/** What is waiting for an operator. Read once, then every minute while the tab is in view. */
function useOperatorCounts(on: boolean): OperatorCounts {
  const [counts, setCounts] = useState<OperatorCounts>({
    repairs: 0,
    people: 0,
    reports: 0,
  });
  const pathname = usePathname();
  useEffect(() => {
    if (!on) return;
    let live = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/operator/counts", { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((body: { data?: OperatorCounts } | null) => {
          if (live && body?.data) setCounts((now) => ({ ...now, ...body.data }));
        })
        .catch(() => {
          // A count is a convenience: a failed read leaves the last one.
        });
      fetch("/api/reports/moderation", { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((body: { data?: { waiting: number; safetyOpen: number } } | null) => {
          const reports = body?.data && body.data.waiting + body.data.safetyOpen;
          if (live && reports !== undefined) setCounts((now) => ({ ...now, reports }));
        })
        .catch(() => {
          // As above.
        });
    };
    load();
    const timer = window.setInterval(load, 60_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
    // Read again when the operator moves between places, so a count they
    // just dealt with goes down.
  }, [on, pathname]);
  return counts;
}

function usePlaces(): Place[] | null {
  const { session } = useSession();
  const real = Boolean(session) && !session?.user.test;
  const operator = real && Boolean(session?.user.operator);
  const unread = useUnreadCount(real);
  const waiting = useOperatorCounts(operator);
  if (!session || !real) return null;

  const always: Place[] = [
    {
      href: "/notifications",
      label: "Notifications",
      short: "Notifications",
      icon: "bell",
      count: unread,
      railOnly: operator,
    },
    {
      href: "/assistant",
      label: "Ask Bona AI",
      short: "Bona AI",
      icon: "chat",
      railOnly: operator,
    },
    { href: "/account", label: "Account", short: "Account", icon: "user" },
  ];
  if (operator) {
    return [
      {
        href: "/operator",
        label: "Repairs",
        short: "Repairs",
        icon: "wrench",
        count: waiting.repairs,
      },
      {
        href: "/operator/people",
        label: "People",
        short: "People",
        icon: "users",
        count: waiting.people,
      },
      {
        href: "/operator/places",
        label: "Schools and organisations",
        short: "Places",
        icon: "building",
      },
      {
        href: "/operator/reports",
        label: "Reports",
        short: "Reports",
        icon: "shieldCheck",
        count: waiting.reports,
      },
      {
        href: "/operator/activity",
        label: "Activity",
        short: "Activity",
        icon: "list",
        railOnly: true,
      },
      {
        href: "/operator/health",
        label: "Email and system",
        short: "System",
        icon: "info",
        railOnly: true,
      },
      ...always,
    ];
  }
  const work = WORK[session.user.role];
  return work ? [work, ...always] : always;
}

function isHere(pathname: string, place: Place, places: Place[]): boolean {
  if (place.href === "/operator") return pathname === "/operator";
  if (pathname === place.href || pathname.startsWith(`${place.href}/`)) return true;
  // A repair's own page belongs to the person's work.
  return pathname.startsWith("/issues/") && place === places[0];
}

/** True when this person gets the rail and the bar. */
export function useWorkShell(): boolean {
  const { session } = useSession();
  return Boolean(session) && !session?.user.test;
}

/** Wraps a signed-in page: the rail beside it on a wide screen. */
export function WorkShell({ children }: { children: ReactNode }) {
  const places = usePlaces();
  const pathname = usePathname();
  if (!places) return <>{children}</>;
  return (
    <div className="lg:grid lg:grid-cols-[236px_minmax(0,1fr)]">
      <nav
        aria-label="Your work"
        data-testid="work-rail"
        className="no-print hidden border-r border-line bg-surface lg:block"
      >
        <ul className="sticky top-[72px] flex flex-col gap-1 p-4">
          {places.map((place) => {
            const here = isHere(pathname, place, places);
            return (
              <li key={place.href}>
                <Link
                  href={place.href}
                  aria-current={here ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-xl px-3 font-semibold",
                    here
                      ? "bg-brand-soft text-brand-strong"
                      : "text-muted hover:bg-sunken hover:text-ink",
                  )}
                >
                  <Icon name={place.icon} className="size-5 shrink-0" />
                  <span className="min-w-0 flex-1">{place.label}</span>
                  {place.count ? (
                    <>
                      <span className="sr-only">, {place.count} waiting</span>
                      <span
                        aria-hidden="true"
                        className="rounded-full bg-brand px-2 text-sm text-on-brand tabular-nums"
                      >
                        {place.count}
                      </span>
                    </>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * The phone bar. Mounted once in the layout, after the footer, so the spacer
 * keeps the end of every page clear of it.
 */
export function WorkBar() {
  const places = usePlaces();
  const pathname = usePathname();
  if (!places) return null;
  const shown = places.filter((place) => !place.railOnly);
  return (
    <>
      <div
        aria-hidden="true"
        className="h-[calc(4rem+env(safe-area-inset-bottom,0px))] lg:hidden"
      />
      <nav
        aria-label="Your work"
        data-testid="work-bar"
        className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-sheet lg:hidden"
      >
        <ul
          className="mx-auto grid max-w-xl"
          style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}
        >
          {shown.map((place) => {
            const here = isHere(pathname, place, places);
            return (
              <li key={place.href} className="min-w-0">
                <Link
                  href={place.href}
                  aria-current={here ? "page" : undefined}
                  className={cn(
                    "relative flex h-16 flex-col items-center justify-center gap-1 px-0.5 text-xs leading-none font-semibold",
                    here ? "text-brand-strong" : "text-muted",
                  )}
                >
                  {here ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-3 top-0 h-1 rounded-b-full bg-brand"
                    />
                  ) : null}
                  <span className="relative">
                    <Icon name={place.icon} className="size-6" />
                    {place.count ? (
                      <span
                        aria-hidden="true"
                        className="absolute -top-1.5 -right-3 min-w-5 rounded-full bg-brand px-1 text-center text-xs leading-5 text-on-brand tabular-nums"
                      >
                        {place.count}
                      </span>
                    ) : null}
                  </span>
                  <span className="max-w-full truncate">
                    {place.short}
                    {place.count ? (
                      <span className="sr-only">, {place.count} waiting</span>
                    ) : null}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}

/** Renders its children only for people who do not have the rail and the bar. */
export function WithoutWorkShell({ children }: { children: ReactNode }) {
  return useWorkShell() ? null : <>{children}</>;
}
