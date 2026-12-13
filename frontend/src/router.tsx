import { createBrowserRouter, Navigate } from "react-router-dom";
import { DashboardLayout } from "@/routes/DashboardLayout";
import { Login } from "@/routes/Login";
import { AuthCallback } from "@/routes/AuthCallback";
import OAuthConsent from "@/routes/OAuthConsent";
import JobCatcherPrivacyPage from "@/routes/JobCatcherPrivacyPage";
import { FindPage } from "@/routes/FindPage";
import { LegacyMeRedirect, LegacyRedirect } from "@/routes/LegacyRedirect";
import MePage from "@/routes/MePage";
import ResumesPage, { ResumeSkillsPage } from "@/routes/ResumesPage";
import MyJobsPage from "@/routes/MyJobsPage";
import TodayPage from "@/routes/TodayPage";
import KitPage from "@/routes/KitPage";
import { JobDetailPage } from "@/routes/JobDetailPage";
import { ApplyRunPage } from "@/routes/ApplyRunPage";
import BotEditPage from "@/routes/BotEditPage";
import BotRunPage from "@/routes/BotRunPage";
import AnalyticsPage from "@/routes/AnalyticsPage";
import AiApplyPage from "@/routes/AiApplyPage";
import {
  MeAccountPage,
  MeBoostPage,
  MeEmailPage,
  MeLettersPage,
  MeProfilePage,
  MeWantsPage,
} from "@/routes/MeSectionPage";
import FoldersPage from "@/routes/FoldersPage";
import AutofillMemoryPage from "@/routes/AutofillMemoryPage";
import AdminPage from "@/routes/AdminPage";
import AdminBugsPage from "@/routes/AdminBugsPage";
import EmailUpdatesPage from "@/routes/EmailUpdatesPage";
import JobCatcherPage from "@/routes/JobCatcherPage";
import ConnectPage from "@/routes/ConnectPage";
import ForgotPasswordPage from "@/routes/ForgotPasswordPage";
import ResetPasswordPage from "@/routes/ResetPasswordPage";
import WelcomePage from "@/routes/WelcomePage";
import { NotFoundPage } from "@/routes/NotFoundPage";
import { CrashScreen } from "@/components/bugs/CrashScreen";
import { RequireAuth } from "@/routes/RequireAuth";
import { useOnboarding } from "@/hooks/useOnboarding";

/**
 * Where the app opens: a new account's Welcome (spec 019) until it's finished
 * or skipped; then Today (spec 049/061: Today is the first area, on a phone
 * and at a desk). Only the front door does this, so links, new tabs and
 * Job Catcher's "Open in app" always land where they point.
 */
export function Home() {
  const { data, isLoading } = useOnboarding();
  // Still checking: say so, never an empty page beside the menu (spec 053).
  if (isLoading) {
    return (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        Loading…
      </p>
    );
  }
  if (data && !data.welcome.done) return <Navigate to="/welcome" replace />;
  return <Navigate to="/today" replace />;
}

// A page that breaks shows the crash screen (spec 032) and is reported.
const crash = <CrashScreen />;

// The app's "map": which URL renders which component.
// In Next.js this was implicit (folder names). Here it's explicit — you can
// read the entire routing structure of the app in one place.
export const router = createBrowserRouter([
  // Public routes (no dashboard shell)
  { path: "/login", element: <Login />, errorElement: crash },
  // Supabase OAuth (e.g. GitHub) redirects back here.
  { path: "/auth/callback", element: <AuthCallback />, errorElement: crash },
  // Claude connector consent screen (Supabase OAuth server redirects here).
  { path: "/oauth/consent", element: <OAuthConsent />, errorElement: crash },
  // Approve a Job Catcher (checks sign-in itself, like the consent screen).
  { path: "/connect", element: <ConnectPage />, errorElement: crash },
  // Job Catcher's privacy policy (spec 057): public, the Chrome Web Store links here.
  { path: "/privacy/job-catcher", element: <JobCatcherPrivacyPage />, errorElement: crash },
  {
    path: "/forgot-password",
    element: <ForgotPasswordPage />,
    errorElement: crash,
  },
  {
    path: "/reset-password",
    element: <ResetPasswordPage />,
    errorElement: crash,
  },
  // The Welcome (spec 019): full-page, no sidebar, signed in only.
  {
    path: "/welcome",
    element: (
      <RequireAuth>
        <WelcomePage />
      </RequireAuth>
    ),
    errorElement: crash,
  },

  // Protected app — DashboardLayout renders the sidebar + <Outlet/> for children
  {
    path: "/",
    element: <DashboardLayout />,
    // The frame itself broke: the whole screen.
    errorElement: crash,
    children: [
      {
        // A page broke: the crash screen in its place, the menu still there.
        errorElement: crash,
        children: [
          { index: true, element: <Home /> },
          // Find (spec 082 C): For you · Search · Bots. Past runs and
          // Claude's page open from Bots.
          { path: "find", element: <FindPage view="home" /> },
          { path: "find/results", element: <FindPage view="results" /> },
          { path: "find/boards", element: <FindPage view="boards" /> },
          { path: "find/bots", element: <FindPage view="bots" /> },
          { path: "find/history", element: <FindPage view="history" /> },
          { path: "find/claude", element: <FindPage view="claude" /> },
          // Old addresses keep working: each lands on its Find view.
          { path: "search", element: <LegacyRedirect /> },
          { path: "bots", element: <LegacyRedirect /> },
          { path: "matches", element: <LegacyRedirect /> },
          // Saved + Tracker are one page now — same jobs, List/Board views.
          { path: "today", element: <TodayPage /> },
          { path: "jobs", element: <MyJobsPage /> },
          { path: "jobs/folders", element: <FoldersPage /> },
          { path: "jobs/:id", element: <JobDetailPage /> },
          { path: "apply/:runId", element: <ApplyRunPage /> },
          { path: "saved", element: <Navigate to="/jobs" replace /> },
          {
            path: "tracker",
            element: <Navigate to="/jobs?view=board" replace />,
          },
          { path: "bots/new", element: <BotEditPage /> },
          { path: "bots/:botId/edit", element: <BotEditPage /> },
          { path: "bots/runs/:runId", element: <BotRunPage /> },
          { path: "email-updates", element: <EmailUpdatesPage /> },
          { path: "analytics", element: <AnalyticsPage /> },
          { path: "ai-apply", element: <AiApplyPage /> },
          // Me (spec 049 F): a short list; each part is its own short page.
          { path: "me", element: <MePage /> },
          { path: "me/profile", element: <MeProfilePage /> },
          { path: "me/wants", element: <MeWantsPage /> },
          { path: "me/answers", element: <AutofillMemoryPage /> },
          { path: "me/resumes", element: <ResumesPage /> },
          { path: "me/resumes/skills", element: <ResumeSkillsPage /> },
          { path: "me/letters", element: <MeLettersPage /> },
          { path: "me/boost", element: <MeBoostPage /> },
          // The page that was "My AI" (spec 061: one name, Smart boost).
          { path: "me/ai", element: <LegacyMeRedirect /> },
          { path: "me/email", element: <MeEmailPage /> },
          { path: "me/job-catcher", element: <JobCatcherPage /> },
          { path: "me/account", element: <MeAccountPage /> },
          // Old addresses keep working: each lands on its part of Me.
          { path: "settings", element: <LegacyMeRedirect /> },
          { path: "autofill", element: <LegacyMeRedirect /> },
          { path: "job-catcher", element: <LegacyMeRedirect /> },
          { path: "admin", element: <AdminPage /> },
          { path: "admin/bugs", element: <AdminBugsPage /> },
          // Anything else: says so, with the menu still there (UX test 2026-12-09).
          // The kit, for reviewing the look (spec 061); in no menu.
          { path: "kit", element: <KitPage /> },
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);
