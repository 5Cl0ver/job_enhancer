import { NavLink, Outlet } from "react-router-dom";
import { LogOut } from "lucide-react";
import { RequireAuth } from "@/routes/RequireAuth";
import { OfflineBanner } from "@/components/layout/OfflineBanner";
import { ApplyBanner } from "@/components/apply/ApplyBanner";
import { UpdateBanner } from "@/components/layout/UpdateBanner";
import { CountBadge, TabBar, TopBar } from "@/components/layout/PhoneNav";
import { NAV, allowed, signOut } from "@/components/layout/nav";
import { useAttention } from "@/hooks/useAttention";
import { useProfile } from "@/hooks/useProfile";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { AddBugButton } from "@/components/bugs/AddBugSheet";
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
  const emailCount = attention?.email_review ?? 0;
  // Good fits from Claude Scout waiting to be ticked and saved (on Find Jobs).
  const scoutCount = attention?.scout_review ?? 0;
  // New bugs in Bugs & ideas, on Admin (the owner's only; spec 032).
  const bugsCount = isAdmin ? (attention?.bugs_new ?? 0) : 0;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <OfflineBanner />
      <div className="flex min-h-0 flex-1">
        {/* Desktop sidebar — hidden on phones in favour of the bars. */}
        <aside className="hidden w-56 shrink-0 flex-col border-r bg-card p-4 md:flex">
          <div className="mb-6 px-2 text-lg font-semibold">Job Enhancer</div>
          <nav className="flex flex-col gap-1">
            {allowed(NAV, isAdmin).map((item) => (
              // NavLink is React Router's <Link> that knows if it's the active
              // route — we use that to highlight the current page.
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                  }`
                }
              >
                <item.icon className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex-1 truncate">{item.label}</span>
                {(item.to === "/email-updates" || item.to === "/search" || item.to === "/admin") && (
                  <CountBadge
                    count={item.to === "/search" ? scoutCount : item.to === "/admin" ? bugsCount : emailCount}
                    className="bg-background text-foreground ring-1 ring-border"
                  />
                )}
              </NavLink>
            ))}
          </nav>
          {isAdmin && (
            <div className="mt-4 flex flex-col border-t pt-4">
              <AddBugButton variant="sidebar" />
            </div>
          )}
          <button
            onClick={signOut}
            className="mt-auto flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar extra={isAdmin ? <AddBugButton variant="icon" /> : undefined} />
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

