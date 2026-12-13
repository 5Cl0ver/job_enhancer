# Routes Manifest (`frontend/src/routes/`)

React Router **page components** (the app's screens), wired up in
[`src/router.tsx`](../router.tsx). Feature-level status lives in
[docs/FEATURES.md](../../../docs/FEATURES.md).

| File | Route | Purpose | Uses |
|---|---|---|---|
| `DashboardLayout.tsx` | `/` (layout) | The app frame: desktop sidebar (icons, Email count, the owner's Add a bug or idea and new-bug count on Admin), or on a phone a top bar + bottom tab bar (`components/layout/PhoneNav`); `<Outlet/>`; the Job Catcher update banner (spec 034); wraps children in `RequireAuth`. Spec 049: the sidebar is Today & My Jobs · Find · Inbox · Me (+ Admin); `/` opens Today & My Jobs | `useAttention`, `useProfile` |
| `RequireAuth.tsx` | (guard) | Redirect to `/login` if no Supabase session | `lib/supabase` |
| `Login.tsx` | `/login` | Email/password + GitHub sign in/up; sign-up asks for a name (sent as `full_name`) and lands on Check your inbox (Send it again) | `lib/supabase` |
| `AuthCallback.tsx` | `/auth/callback` | OAuth redirect landing → session → `/search` | `lib/supabase` |
| `FindPage.tsx` | `/find`, `/find/results`, `/find/boards`, `/find/bots`, `/find/history`, `/find/claude` | Find (spec 082 C): tabs For you (`/find`, `/find/results`) · Search (`/find/boards`: one bar, the country it keeps to, Keep finding these, the live search that names its cost) · Bots (`/find/bots`; Past runs `/find/history` and Claude's page `/find/claude` open from it) | `components/find`, `components/scout`, `components/jobs`, `lib/find` |
| `LegacyRedirect.tsx` | `/search…`, `/bots`, `/matches`; `/settings`, `/autofill`, `/job-catcher` | Old addresses → the right Find view (`lib/find` `newFindPath`) or the right part of Me (`lib/me` `newMePath`, spec 049 F), keeping query and `#section` | `lib/find`, `lib/me` |
| `MePage.tsx`, `MeSectionPage.tsx`, `AutofillMemoryPage.tsx`, `ResumesPage.tsx` | `/me`, `/me/profile`, `/me/wants`, `/me/answers`, `/me/resumes`, `/me/resumes/skills`, `/me/letters`, `/me/boost`, `/me/email`, `/me/job-catcher`, `/me/account` | Me (spec 049 F, 061 US6): grouped like phone settings (About me, My files, Connected, Account), each row showing its value, Find a setting, Smart boost switch inline. Each page is short (`MeShell`, ≤3 sections); typed fields save with one Save bar (`kit/SaveScope`), switches at once (`kit/InstantSwitch`). My answers is `AutofillMemoryPage`; Cover letters has upload + a draft with no stories (US9). Old addresses (`/settings`, `/autofill`, `/me/ai`, `/me/profile#answers`) land right | `lib/me`, `lib/meValues`, `components/settings/*` |
| `SavedPage.tsx` | `/saved` | Saved jobs + collections sidebar | `hooks/useSavedJobs`, `components/jobs` |
| `TrackerPage.tsx` | `/tracker` | Kanban board wrapper | `components/tracker` |
| `AnalyticsPage.tsx` | `/analytics` | Personal stats + chart | `hooks/useAnalytics`, `components/analytics` |
| `AiApplyPage.tsx` | `/ai-apply` | AI resume/cover letter (final phase) | `hooks/useAI`, `components/ai` |
| `FoldersPage.tsx` | `/jobs/folders` | Folders (spec 049 F): each with its job count; New folder, Rename, Delete with Undo, Select jobs → My Jobs picking | `components/jobs/Folders`, `hooks/useFolders` |
| `AdminPage.tsx` | `/admin` | Owner-only dashboard (role-guarded), with the way into Bugs & ideas and its new-bug count | `hooks/useAdmin`, `components/admin` |
| `AdminBugsPage.tsx` | `/admin/bugs?id=` | Bugs & ideas (spec 032), owner only: the list, and the open report as a side panel (computer) or a sheet (phone) | `hooks/useBugReports`, `components/bugs` |
| `Placeholder.tsx` | — | Dev stub for un-ported pages (none currently) | — |
| `JobCatcherPage.tsx` | `/me/job-catcher` | Get Job Catcher: download, 3-step guide, version, what's new in the latest release (spec 034), how to update, **Fill history** (spec 060, once Job Catcher is in use: each recent fill's date, site and counts, newest first, and the last 30 days' totals; phone too), connected computers (spec 019) | `hooks/useJobCatcher`, `components/jobcatcher` (`FillHistory.tsx`), `lib/fillHistory` |
| `ConnectPage.tsx` | `/connect?code=` | Approve a Job Catcher with one press; needs the proof from the Job Catcher in this Chrome (spec 019) | `lib/jobCatcher`, `hooks/useJobCatcher` |
| `JobCatcherPrivacyPage.tsx` | `/privacy/job-catcher` | Job Catcher's privacy policy in plain words, public (the Chrome Web Store links here, spec 057). Keep it true to what the extension reads and sends | — |
| `ForgotPasswordPage.tsx` | `/forgot-password` | Email a reset link; always the same neutral message | `lib/supabase/client` |
| `ResetPasswordPage.tsx` | `/reset-password` | Choose a new password (8+ characters, twice) | `lib/supabase/client`, `lib/recovery` |
| `WelcomePage.tsx` | `/welcome` | The Welcome (spec 061): 3 steps, how it fits + résumé → what you want → Job Catcher (+ Inbox, Claude optional) → Today; Skip on every step; `?step=` and old saved steps clamped to 1–3 (`lib/welcome`) | `hooks/useOnboarding`, `components/onboarding/*` |
| `ApplyRunPage.tsx` | `/apply/:runId` | One application with Claude (spec 022), live: steps, start line, Claude needs you, questions (one checklist, spec 030), résumé for this job, its cover letter (spec 031), pages with photos, your review, sent, problems Claude ran into. An Apply for me run (spec 045, `driver: "app"`) shows `AppRunView` instead | `hooks/useApply`, `components/apply/*` |

| `BotEditPage.tsx`, `BotRunPage.tsx` | `/bots/new` (`?search=` from a saved search), `/bots/:botId/edit`, `/bots/runs/:runId` | Job Bots (spec 046 E; the bots list is on Find since 049): new/edit bot; one run's Live / Results / Filtered out tabs | `hooks/useBots`, `components/bots/*` |

**How this folder connects:** pages compose `components/*` for UI, call
`hooks/*` (TanStack Query) for data → which hit `lib/api.ts` → FastAPI `/v1`.
Auth/session comes from `lib/supabase/client.ts`.
