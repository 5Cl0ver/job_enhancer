/**
 * The phone's frame: a slim title bar at the top and a five-slot tab bar at the
 * bottom: Today · Jobs · Find · Inbox · Me (spec 061). Ask, in the top bar,
 * slides up the Ask bar and anything waiting for your OK (spec 048 B);
 * everything else (your profile, résumés, account, Sign out, Admin for the
 * owner) is under Me. All of it is hidden from 768px up, where the sidebar
 * takes over.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { PhoneAskTab } from "@/components/ask/PhoneAsk";
import { TABS, areaFor, isTopLevel, pageFor, subPageTitle, upFor } from "@/components/layout/nav";
import { FIND } from "@/lib/find";
import { ME } from "@/lib/me";
import { InfoBubble } from "@/components/common/InfoBubble";
import { cn } from "@/lib/utils";

const ACTIONS_SLOT = "topbar-actions";

/** A count on a nav item; nothing at zero. */
export function CountBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "min-w-5 rounded-full bg-needs px-1.5 text-center text-[11px] font-semibold leading-5 text-background",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

export function TopBar({ extra }: { extra?: React.ReactNode } = {}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const page = pageFor(pathname);
  // One level down (a job's own page, a part of Me): show a way back. Find's
  // views (Results, History, …) are top level.
  const inner = !!page && !isTopLevel(pathname);
  // Back to wherever you came from (My Jobs, Find, an email). Opened
  // straight from a link there is nowhere to go back to, so go up a level.
  const back = () => {
    const cameFromInside = ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;
    const up = upFor(pathname);
    if (cameFromInside) navigate(-1);
    else if (up) navigate(up, { replace: true });
  };
  const sub = subPageTitle(pathname);

  return (
    <header className="sticky top-0 z-30 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
      <div className="flex h-12 items-center gap-1 px-4">
        {inner && (
          <button
            type="button"
            aria-label="Back"
            onClick={back}
            className="-ml-3 flex h-11 w-11 items-center justify-center rounded-md active:bg-accent"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        )}
        <p className="truncate font-display text-[26px] leading-none tracking-tight">
          {/* A job can be opened from My Jobs, Find or an email, so its page
              isn't titled after any one of them. */}
          {inner ? (sub ?? "Job") : (page?.label ?? "Job Enhancer")}
        </p>
        {(!inner || sub) && page?.help && <InfoBubble topic={page.help} />}
        {/* The current page's own buttons land here (TopBarActions). */}
        <div id={ACTIONS_SLOT} className="-mr-2 ml-auto flex shrink-0 items-center gap-1" />
        {/* Ask and what waits for your OK (spec 048 B), on every page. */}
        <div className="-mr-2 flex shrink-0 items-center">
          <PhoneAskTab tabClass={ASK_BUTTON} pillClass={ASK_PILL} iconOnly />
        </div>
        {/* On every page (the owner's Add a bug or idea). */}
        {extra && <div className="-mr-3 flex shrink-0 items-center">{extra}</div>}
      </div>
    </header>
  );
}

/** Put a page's buttons in the phone's top bar. Renders nothing on desktop,
 * where the bar isn't shown and pages keep their buttons in their own header. */
export function TopBarActions({ children }: { children: React.ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(ACTIONS_SLOT)), []);
  return slot ? createPortal(children, slot) : null;
}

// Ask's place in the top bar: a 44px icon button.
const ASK_BUTTON = "relative flex h-11 w-11 items-center justify-center rounded-lg active:bg-accent";
const ASK_PILL = "relative flex items-center justify-center";

// Each tab is at least 44px tall (56px here) and a fifth of the width.
const TAB =
  "group relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-medium transition-colors";
// The pill behind a tab's icon: filled for the current tab, a flash when pressed.
const PILL =
  "relative flex h-7 w-14 items-center justify-center rounded-full transition-colors group-active:bg-accent";

export function TabBar({
  emailCount,
  scoutCount = 0,
  bugsCount = 0,
  isAdmin,
}: {
  emailCount: number;
  /** New finds waiting in Find. */
  scoutCount?: number;
  /** New bugs, on Admin under Me (the owner's only). */
  bugsCount?: number;
  isAdmin: boolean;
}) {
  const { pathname } = useLocation();
  // Me's parts (and Admin, which opens from Me on a phone) light Me.
  const area = areaFor(pathname);
  const onMe = area === ME.home || area === "/admin";
  const count = (to: string) =>
    to === "/email-updates" ? emailCount : to === FIND.bots ? scoutCount : to === ME.home && isAdmin ? bugsCount : 0;

  const tab = (item: (typeof TABS)[number]) => (
    <NavLink
      key={item.to}
      to={item.to}
      className={({ isActive }) =>
        cn(TAB, isActive || (item.to === ME.home && onMe) ? "font-semibold text-foreground" : "text-muted-foreground")
      }
    >
      {({ isActive }) => {
        const lit = isActive || (item.to === ME.home && onMe);
        return (
          <>
            <span className={cn(PILL, lit && "bg-secondary")}>
              <item.icon className="h-5 w-5" aria-hidden />
              <CountBadge count={count(item.to)} className="absolute -top-1 right-0" />
            </span>
            <span className="truncate">{item.short ?? item.label}</span>
          </>
        );
      }}
    </NavLink>
  );

  return (
    // `pb-[env(safe-area-inset-bottom)]` keeps the bar above the iOS home
    // indicator / Android gesture bar.
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {TABS.map(tab)}
    </nav>
  );
}
