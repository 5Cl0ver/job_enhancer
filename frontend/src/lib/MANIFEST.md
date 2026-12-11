# Lib Manifest (`frontend/src/lib/`)

Shared utilities and external-service clients.

| File | Purpose |
|---|---|
| `api.ts` | Typed fetch wrapper for the FastAPI `/v1` API. Attaches the Supabase access token as `Authorization: Bearer`, throws `ApiError` on non-2xx, on a 401 gets one new token (`session.freshToken`) and tries once more, else sends to `/login?redirect=` this page; handles 204. Exports `api.{get,post,patch,delete}`, `getAccessToken`, `API_BASE`.; `api.upload` sends a file as the raw body with its type (screenshots) |
| `supabase/client.ts` | **Singleton** browser Supabase client (`@supabase/supabase-js`) for auth/session. Reads `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY`. |
| `supabase/server.ts` | ⚠️ **Legacy** (Next.js SSR cookie helper). Unused in the Vite SPA — pending cleanup. |
| `boardFilter.ts` | Pure board logic: search by title/company (`matchesSearch`), what a column draws (`columnView`: one page, matches first), which column a job belongs in (`stageFor`), marking hits (`highlightParts`). |
| `jobFilters.ts` | Pure My Jobs list logic shared by the desktop and phone lists: `filterJobs` (search, place, pay incl. hourly→yearly, type, applied, remote, where from), `filtersSet`, `jobTypesIn`, `stageCounts`. |
| `origin.ts` | Pure: how a saved job got into My Jobs. `ORIGIN_LABEL`, `originText` (adds Scout's fit score), `originsIn` (filter choices), and the links between pages (`folderLink`, `runLink`). |
| `postingCheck.ts` | Pure (spec 070 B): `postingClosed`, `closedLine` ("This posting looks closed (checked Dec 10, 3:14 PM)"), `checkedLine`, `closedHiddenText` (Next to apply's "2 closed postings hidden"). |
| `researchPrompt.ts` | Pure: `buildResearchPrompt(listing)`, the text "Research it with Claude" copies. |
| `stageStyle.ts` | `stageTone(name)`: one colour per kind of stage (chip + dot classes), matched on the stage's name so custom stages fit. |
| `text.ts` | `plainText`: turns HTML entities left in captured titles (`&amp;`) back into characters; output is plain text. |
| `pdfjs.ts` | `loadPdfjs()`: PDF.js (legacy build + its worker via Vite `?url`), loaded only when a file is first shown, so it stays out of the main bundle (spec 025). |
| `prefs.ts` | Layout choices remembered on this device (`localStorage`): `readPref` / `writePref`. |
| `utils.ts` | `cn()` — classname merge (clsx + tailwind-merge), used by shadcn/ui components. |
| `dates.ts` | Server dates on the user's own day (spec 052): `serverDate` (a zone-less time is UTC, a plain date is that day here), `serverTime`, `localDay` ("Nov 30"). |
| `jobFiles.ts` | A job's own files (spec 052): `patchSavedJob` / `addResume` / `addLetter` make an upload this job's at once in the cache; `groupLetters` (this job's letters, the newest 8 others, the rest behind Show all). |
| `workplace.ts` | `showsRemote(job)`: the Remote tag, never on a job marked hybrid in its title or place (spec 052). |
| `monthYear.ts` | Pure: a month or year box read the way it was meant ("Feb" = 2) or why it can't be saved; never quietly emptied (spec 056). |
| `safeRedirect.ts` | `safeRedirect()`: where to go after sign-in, only ever a page inside the app; keeps the target across a GitHub sign-in. |
| `recovery.ts` | `watchPasswordRecovery()`: a reset link opens /reset-password wherever it lands. |
| `session.ts` | Staying signed in (spec 052): `recoverSession()` (one at a time) re-reads the session or puts back the newest one this tab saw after a sign-out the user didn't ask for (two refreshes racing); `freshToken()` one refresh for every request a 401 hit; `signOutOnPurpose()` for the Sign out buttons; `watchSession()`. |
| `jobCatcher.ts` | Job Catcher's pinned id, the download URL (`downloadUrlFor`: a version's own zip, spec 052), `askProof()` for Connect, `isOlder()`, `outdatedJobCatcher()` (spec 034: any one install — a browser on a computer — seen in 30 days that's behind the newest release, named "Chrome (macOS)" when there's more than one; an up-to-date computer never hides an old one, but a newer current copy on the same browser and system replaces it), `browserLabel()`, `RECENT_MS`, `jobCatcherStatus()` (spec 054: the version named as yours is the one running in this browser whenever it says; an older copy elsewhere is named as that; `askHere` asks a slow-starting Job Catcher once more). |
| `fillHistory.ts` | Fill history (spec 060), pure: the API's types (`FillRecord`, `FillRollup`, `FillHistory`: counts only, never a value) and the words — `fillTally` / `fillLine` ("23 filled · 2 to check · 4 needed you · 1 you changed"), `totalsLine` (the last 30 days), `rateLine`, `systemName` |
| `siteNames.ts` | `isSiteName()`: a job site's name as a company ("LinkedIn Jobs"), the server's `site_names` rule; such a copy gets "Same job as…" (spec 054). |
| `help.ts` | `HELP`: the words in every ⓘ bubble (what it is, why it helps, what it needs), in one place. |
| `apply.ts` | Apply with Claude (spec 022): run types, the six steps (`STEPS`, `currentStep`), `statusLine` / `needsYou` / `bannerLine`, `pageAnswers` (Job Catcher's reading, Claude's writing marked), `latestPages`, `applyLine` / `carryOnLine` (the job and the run code, spec 036); spec 030: checklist fields on questions, `openBatch`, `ApplyProblem` / `PROBLEM_KIND`; spec 033: `Sheet` / `SheetStep` / `SheetRow` / `RunFix` / `ApplyMode`, `sheetOf` (the server's sheet, else `sheetFromPages`: a redone step once), `checkRows` (each question once), `tagOf` / `TAG_LABEL`, `normQ`, `nthOf`, `fixFor` / `fixLine` / `waitingFixes`, `stepCounts`; a paused step is the user's turn in `needsYou` / `bannerLine` / `statusLine`. Spec 045: `prepare` / `final_check` statuses, `driver`, `RunFiles` / `NeedItem` / `CheckItem`; app runs hand `statusLine` / `needsYou` / `bannerLine` to `applyForMe`. |
| `applyForMe.ts` | Apply for me (spec 045, no AI), pure: `appStage` / `appStep` (Your files → Filling → Final check → Sent), `appStatusLine` / `appNeedsYou`, `fillingLine` ("Filling step N…", "Press Next on the page"), `pickResume` / `pickLetter` / `filesOkBody` (the files OK), `chipOf` / `CHIP_LABEL` (Profile, Saved, Taught, You, Résumé), `stepOf` / `stepPhotos`, `needFixes` (Needs-you answers as fixes, with "Save for next time"), `openChecks`, `receiptOf`. |
| `bugReport.ts` | Copy for Claude (spec 032, on spec 030's format): `bugReport` (one report, or numbered in a list), `bugsReport` (several under one heading, the data note once), `fenced`, `contextLine`, `utcTime`. |
| `bugs.ts` | Bugs & ideas types and plain words (sections, statuses, severities, sources), `statusesFor`, `sectionForPath` (the add form's guess), `browserName`, `stepsFrom`, `stepsCheck` (a step over 300 characters, more than 12), `saveErrorText` (a refused save in words). |
| `catchErrors.ts` | The app catches its own crashes (spec 032): `installErrorCatcher` (window `error` + `unhandledrejection`, once, from `main.tsx`), `reportCaught` (signed in only, the same words at most once a minute, nothing while sending, never throws), `isNoise` (ResizeObserver, aborted or failed fetches, 401s, server 5xx, other extensions' scripts) |
| `shrinkImage.ts` | A picture as a JPEG ≤ 1200 px wide, 4000 px tall, 12 million pixels and ~400 KB (canvas; like Job Catcher's `shrink`), or the reason it can't be (`SHRINK_PROBLEM`); `scaleFor` |
| `emailDays.ts` | Spec 058: Email updates in time order: sort (newest/oldest) by when the email came or was found, day headings for the last week then month headings, row times, type chips, "Clear today", "Email came … · Found by the app …" |
| `appVersion.ts` | `APP_VERSION`: `__APP_VERSION__` from `vite.config.ts` (Vercel's commit, 7 characters) or `dev` |
| `emailSections.ts` | A job's emails in sections (spec 027): `sectionOf`, `groupBySection`, `latestLine`, `isNew` (pure, tested) |

| `bots.ts` | Job Bots (spec 046 E): API shapes + pure helpers — `botSummary`, `statusPill`, `healthDots`, `checklist`, `receipt`, `whyChips`, `freshness`, `dropFix`, `dropGroups`, `dropsKeptLine`, templates (tested) |
| `push.ts` | Web push on/off for this device (registers `public/sw.js` only on opt-in), `deviceLabel` |
| `ask.ts` | The Ask bar's grammar (spec 048 B, no AI): `parse`, `suggest`, `phrase`, `routeFor`, name matching over your jobs / bots / résumé types / places |
| `confirmTray.ts` | Which "Waiting for your OK" cards to show (timed-out ones kept greyed), time left |
| `resumeChoice.ts` | Which résumé is main / sent and who takes over on delete (spec 050 B; same rules as backend `resume_choice`) |
| `checkIn.ts` | The daily check-in's follow-ups due (lib/nextAction's rule) |

**How this folder connects:** `api.ts` is called by every hook in `hooks/`;
`supabase/client.ts` is used by `api.ts` and the auth routes
(`RequireAuth`, `Login`, `AuthCallback`, `DashboardLayout`).
