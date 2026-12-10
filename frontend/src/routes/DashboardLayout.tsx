import { Link, Outlet, useLocation } from "react-router-dom";
import { LogOut } from "lucide-react";
import { RequireAuth } from "@/routes/RequireAuth";
import { OfflineBanner } from "@/components/layout/OfflineBanner";
import { ApplyBanner } from "@/components/apply/ApplyBanner";
import { UpdateBanner } from "@/components/layout/UpdateBanner";
import { AppUpdateBar } from "@/components/layout/AppUpdateBar";
import { TabBar, TopBar } from "@/components/layout/PhoneNav";
import { JobCatcherStatusCard } from "@/components/layout/JobCatcherStatusCard";
import { SIDEBAR, allowed, areaFor, signOut } from "@/components/layout/nav";
import { FIND } from "@/lib/find";
import { useAttention } from "@/hooks/useAttention";
import { useProfile } from "@/hooks/useProfile";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { AddBugButton } from "@/components/bugs/AddBugSheet";
import { ReportProblemButton } from "@/components/bugs/ReportProblem";
import { AskBar } from "@/components/ask/AskBar";
import { ConfirmTrayButton } from "@/components/ask/ConfirmTray";
import { useIsPhone } from "@/hooks/useIsPhone";

// The persistent app frame. On a desktop that's a sidebar beside the page. On a
// phone the sidebar would eat over half the screen, so the frame becomes a slim
// title bar and a bottom tab bar instead (components/layout/PhoneNav).
export function DashboardLayout() {
  return (
    <RequireAuth>
      <Frame />
    </RequireAuth>
  );
}

/** The frame itself. Inside RequireAuth, so its requests only go out for a
 * signed-in user. */
function Frame() {
  // Live-sync saved jobs across the app, the extension, and other tabs.
  useRealtimeSync();
  const { data: profile } = useProfile();
  const { data: attention } = useAttention();
  const isAdmin = profile?.role === "admin";
  const phone = useIsPhone();
  const area = areaFor(useLocation().pathname);
  const emailCount = attention?.email_review ?? 0;
  // Found jobs to look at: the one count (spec 050) that Today, Needs you
  // and Results' New show too, so it clears as you keep or skip them.
  const scoutCount = attention?.scout_review ?? 0;
  // New bugs in Bugs & ideas, on Admin (the owner's only; spec 032).
  const bugsCount = isAdmin ? (attention?.bugs_new ?? 0) : 0;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <OfflineBanner />
      <div className="flex min-h-0 flex-1">
        {/* Desktop sidebar — hidden on phones in favour of the bars. */}
        <aside className="sticky top-0 hidden h-screen w-58 shrink-0 flex-col gap-1 overflow-y-auto border-r px-4 py-7 md:flex">
          <div className="flex items-center gap-2.5 px-3 pb-7">
            {/* The mark: an ink square with a lime spot (spec 061). */}
            <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink dark:ring-1 dark:ring-border">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-new" />
            </span>
            <span className="text-base font-bold tracking-tight">Job Enhancer</span>
          </div>
          {/* The areas (spec 061): Today · My Jobs · Find · Inbox · Me.
              An area stays lit on its inner pages (a bot is in Find,
              Settings is in Me). */}
          <nav aria-label="Areas" className="flex flex-col gap-1">
            {allowed(SIDEBAR, isAdmin).map((item) => {
              const active = area === item.to;
              const count =
                item.to === FIND.bots
                  ? scoutCount
                  : item.to === "/admin"
                    ? bugsCount
                    : item.to === "/email-updates"
                      ? emailCount
                      : 0;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] transition-colors ${
                    active
                      ? "bg-primary font-semibold text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                  }`}
                >
                  <item.icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
                  <span className="flex-1 truncate">{item.label}</span>
                  {count > 0 && (
                    <span
                      className={`text-[13px] font-semibold ${active ? "" : item.to === "/email-updates" ? "text-needs" : "text-quiet"}`}
                    >
                      {count > 99 ? "99+" : count}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          {isAdmin && (
            <div className="mt-4 flex flex-col border-t pt-4">
              <AddBugButton variant="sidebar" />
            </div>
          )}
          {/* The foot: Job Catcher's state, Report a problem from any page
              (spec 050), Sign out. */}
          <div className="mt-auto flex flex-col gap-1 pt-3">
            <JobCatcherStatusCard />
            <ReportProblemButton variant="sidebar" />
            <button
              onClick={signOut}
              className="flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar
            extra={
              <>
                <ReportProblemButton variant="icon" />
                {isAdmin && <AddBugButton variant="icon" />}
              </>
            }
          />
          {/* The Ask bar (spec 048 B), on a computer: across the top, with
              what's waiting for your OK beside it. A phone has its Ask tab. */}
          {!phone && (
            <div className="sticky top-0 z-30 hidden items-center gap-3 border-b bg-background/95 px-8 py-2.5 backdrop-blur md:flex">
              <AskBar slashKey />
              <div className="ml-auto">
                <ConfirmTrayButton />
              </div>
            </div>
          )}
          <ApplyBanner />
          {/* An out-of-date Job Catcher, on every page (spec 034). */}
          <UpdateBanner />
          {/* This app itself was updated since the tab opened (spec 058). */}
          <AppUpdateBar />
          {/* On a phone: one 16px gutter (pages add none of their own), and
              bottom padding that clears the fixed tab bar. */}
          <main className="min-w-0 flex-1 px-4 pb-24 pt-3 md:p-8">
            {/* Whichever child route matches renders here */}
            <Outlet />
          </main>
        </div>
      </div>

      <TabBar emailCount={emailCount} scoutCount={scoutCount} bugsCount={bugsCount} isAdmin={isAdmin} />
    </div>
  );
}

