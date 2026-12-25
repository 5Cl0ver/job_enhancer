# Frontend Components Manifest (`frontend/src/components/`)

React components (Vite + TypeScript + Tailwind + shadcn/ui). The **pages** that
use them live in `src/routes/` (see its MANIFEST); the **data hooks** live in
`src/hooks/` (see its MANIFEST). Feature status: [docs/FEATURES.md](../../../docs/FEATURES.md).

```
ui/  base shadcn primitives   layout/  the app frame's pieces
common/  shared page pieces (empty / error states)
jobs/ tracker/ ai/ analytics/ admin/ settings/   feature UI
```

`theme-provider.tsx` — app theme context (light/dark/system) + `useTheme`; puts
the `dark` class on `<html>`. Initial class is set pre-paint by an inline script
in `index.html`; wired in `src/providers.tsx`.

## `ui/` — shadcn/ui primitives
alert, badge, button, card, dialog, dropdown-menu, input, label, select,
separator, skeleton, sonner (toasts), switch, table, tabs, textarea. On touch screens
(`pointer-coarse:`) buttons, inputs, selects and tabs are 44px tall. `dialog` is a
centred box from 768px and a bottom sheet below it (scrolls inside, footer pinned). Themed via CSS variables in
`src/globals.css`; use `cn()` from `lib/utils`.

## `find/` and `today/` — Find and the one Today (spec 049)

| File | Purpose |
|------|---------|
| `find/FindBots.tsx` | Find → Bots (spec 082 C): your bots, + New bot, "Claude searches for me" (its own last run), saved searches as bot cards (Make it a bot), the boards extra, then Past runs / Morning summary / Titles behind one tap; Make your first bot |
| `find/BrowserBoards.tsx` | "Job boards in your browser" (spec 082): the optional extra's card and switch (`browser_boards`), and its one-time "now off" note |
| `find/SavedSearchResults.tsx` | Saved searches' new jobs inside Find's one Results list (Save, Mark these seen) |
| `today/TodayCard.tsx` | Today on Find: Getting started, waiting OKs, new finds (Keep), needs you, follow-ups |
| `today/NeedsYou.tsx` | Today's Needs you (spec 061 US2): one row per thing, one sentence + one button: email updates that move a job (Move to … / Wrong?, with Undo), the open application, site checks, the rest of Inbox, follow-ups due; `useTodayNeeds` also gives the greeting's count |
| `today/NewForYou.tsx` | Today's New for you (spec 061): the bots' top finds as cards with fit %, why, Save / Skip (Undo) |
| `today/TodayParts.tsx` | Today's Getting started strip (folded until opened), stage counts (furthest in ink) and My Jobs · recently moved |

## `scout/` — Claude Scout ("Claude searches for me" on Find)

| File | Purpose |
|------|---------|
| `ScoutResults.tsx` / `ScoutHistory.tsx` | Find → For you (spec 082 C): one list, best first, Why it fits / Watch out, long shots folded, filters behind one Filter button, the Second look card; and Past runs |
| `ScoutStart.tsx` | Saved searches (create/edit/delete, each with "Save into" and "save without asking"), Start (queues a run), the open run: the one line to say to Claude in Chrome + live progress; finished searches whose good fits are waiting, each with its review |
| `RunReview.tsx` | The review: Claude's good fits ticked, the rest unticked, the collection pre-filled, one "Save N to My Jobs" button; `SavedNote` says where they went, with a link |
| `FolderSelect.tsx` | "Save into": the search's own collection, one of the user's, or a new one named on the spot |
| `ScoutHistory.tsx` | Past runs; open one to see what it found (and, for Local companies, how many companies it checked) |
| `RunTip.tsx` | Under a search that came back short: the app's one-line tip on what to change (wait a day, a wider "Posted", a bigger radius, more titles on the resume type) |
| `BroadOverrides.tsx` | In an "Anything I'd be good at" search's settings: Always search / Never search / Skip-these-words lists, and the folded "Titles tried" list |
| `RunTitles.tsx` | In History, a broad run's "Claude searched for:" titles with good fits; Always, Never and Add to resume type on each |
| `SkippedSites.tsx` | Sites to skip (spec 024), first on the Instructions tab (`#sites-to-skip`): paste a link or a site, the list with ✕, a warning before skipping a site Scout searches, and suggestions from the user's own finds ("Skip it") |
| `ScoutInstructions.tsx` | The Instructions tab: Sites to skip, then everything Claude is told, the editable parts (Original / Edited) then the locked ones (rules, fixed limits, tool descriptions), and Preview |
| `InstructionEditor.tsx` | One editable section: text, scoring (live total of 10) or limits (with ranges); Save, Reset to original, History with Restore |
| `ScoutPreview.tsx` | Pick a search: the brief Claude would get if it started now, without starting it |
| `TrackMemory.tsx` | On a resume type's card: "Fill skills from my resume" when it has none, and the titles Claude passed over (View, Start fresh) |
| `RunLog.tsx` | In History: a run's log in plain words, each call's detail (what Claude sent, what the app answered) behind a tap, refusals marked |
| `ScoutCompanies.tsx` | Above History: the local companies checked, folded away; each links to its careers page, with "Check next run" and "Never check" |
| `RunFindings.tsx` | A run's jobs, best fit first: saved (links to the job and its collection), passed on or below bar (Save to My Jobs while the page copy exists), already had, not copied (open and press Save); Claude's reasons labelled as Claude's |
| `errorText.ts` | The server's `detail` message for a failed request |
| `ResumeTypes.tsx` | Resume types: five suggested types to start, cards, add/edit/delete dialog, resume upload that keeps the main resume, View (in the app viewer) |
| `JobResumeType.tsx` | Resume type picker on a saved job's page |

## `bots/` — Job Bots (spec 046 E)

| File | What |
|---|---|
| `BotCard.tsx` | A bot's card (spec 082 C): status pill, labeled rows (Looks for / Where / Last run), source rows with "Works anywhere" / "Needs your computer", the boards box with Open / Continue on a computer (words on a phone), Run now / Edit / Pause |
| `BotEditor.tsx` | New / edit bot (spec 082 C): templates showing their real titles, title chips (remove, + Add) with résumé ideas, labeled rows (Résumé / Where / Pay / Posted / How often), Where it looks (boards only with the extra on), LinkedIn risk note, sticky Start bot → first run |
| `TitleIdeas.tsx` | "Titles you'd be good at" (049 B): tap chips from the résumé with why; no résumé → one line to add it; then `AiTitleChips` |
| `AiTitleChips.tsx` | Smart boost (049 J): "Suggested by AI" title chips after the rule ideas (never a repeat), also under the résumé type editor's titles; nothing when off or none |
| `AiNote.tsx` | Smart boost's second look (049 J): "AI says: …" on a result (Triage, Results); the score stays the rule score |
| `LiveRun.tsx` | Checklist per source, feed from the run log, Pause bot / Stop, needs-you Continue, receipt + promise |
| `Triage.tsx` | Results: swipe stack on a phone, list with Keep/Skip and K/S on a computer; reason chips on skip |
| `FilteredOut.tsx`, `LevelWords.tsx` | Drops grouped by reason with one-tap rule changes (each group: the run's own count, its jobs a page at a time with Show more, and "Showing X of Y" when fewer are kept than counted; 050 C); a résumé type's level words |
| `OfferBanner.tsx`, `SummarySettings.tsx`, `BotBits.tsx` | Learned-rule offer (yes/no), morning summary settings, pill / dots / score ring |

## `ask/` — the Ask bar and confirmations (spec 048 B)

| File | What |
|---|---|
| `AskBar.tsx` | The Ask bar (no AI): chips from your own data, ↑↓ Enter Esc, `/` to focus; Enter shows a preview |
| `AskPreview.tsx` | What a command will do; Confirm for changes (run / stop a bot, Apply for me) through the buttons' own hooks; open a screen pre-filled; answers in place |
| `ConfirmTray.tsx` | "Waiting for your OK": an AI's requests with Confirm / Decline (timed-out ones greyed), the count, the computer's tray button |
| `NeedsList.tsx` | What needs you (the `needs_you` action), one tap each |
| `PhoneAsk.tsx` | The phone's Ask tab and sheet |

## `layout/`
| File | Purpose |
|---|---|
| `Navbar.tsx`, `Sidebar.tsx` | ⚠️ Legacy shell — the live app frame is `routes/DashboardLayout.tsx`; these are pending consolidation |
| `OfflineBanner.tsx` | Offline indicator when the browser goes offline |
| `AppUpdateBar.tsx` | Spec 058: the build writes `/version.json`; an open tab checks it every 5 minutes and on focus, shows "The app was updated. Refresh", and reloads on the next page change unless you are typing |
| `UpdateBanner.tsx` | Spec 034: on every app page, "Job Catcher on your computer is out of date (0.42.0 → 0.45.0)" with How to update and Hide for a day (localStorage, per release); hidden on /job-catcher |
| `JobCatcherAccountBanner.tsx` | 069 C: on every app page, when the Job Catcher in this browser says it's signed in to another account than this one ("Job Catcher is signed in as another account. Switch it to this one"); Switch asks it to sign out and start the usual Connect (`askSwitch`). The app's account goes with its `version` question as a tag (`accountTag`, never the email) |
| `nav.ts` | The page list: the desktop sidebar (`SIDEBAR`), Me's parts (`ME_PAGES`, each with `up` = where Back goes), the phone's tabs (`TABS`: Today · Find · Inbox · Me; Ask sits between), admin-only filtering, `pageFor(path)`, `areaFor`, `isTopLevel`, `subPageTitle(path)`, `upFor(path)`, `signOut` |
| `PhoneNav.tsx` | The phone frame (under 768px): `TopBar` (page title, back arrow on inner pages and Me's parts, a slot for the page's buttons via `TopBarActions`), `TabBar` (spec 049 F: Today · Find · Ask · Inbox · Me, 44px+ targets; badges: new finds on Find, email updates on Inbox, waiting OKs on Ask, the owner's new bugs on Me), `CountBadge`; `TopBar extra` holds the owner's Add a bug or idea |

## `email/`
| File | Purpose |
|---|---|
| `JobEmails.tsx` | "Emails about this job": why a job is in its stage. Each email says what it was and what it did to the card, with **View email** (quick read here) and **Open in Yahoo Mail / Gmail** (the message itself). On the job page, the board's job dialog; says so when a job has none |
| `email/WrongEmail.tsx` | "Wrong?" (spec 068): the one button on every email update (Inbox, the checks, All updates, Today, a job's emails) for when the app got it wrong. Its dialog says what each choice does before it is pressed: "It's about a different job" (pick a saved job: "It goes on Support Lead at Bluefin. That job moves to Interview") or "Ignore it" ("No job moves. It goes to Inbox › All updates › Done."). The calls are in `hooks/useWrongEmail.ts` |
| `email/UpdateRow.tsx` | One row on Email updates (spec 058 E2): "Interview · <title> at <company>", what it waits for, the email date, at most 3 buttons (Move to … / Wrong? / Clear, Pick job, Open job, Undo; in Done: Move back to New). Tap to open: what the email says, the card, why, View email, Open job; a question picks its job, an unsure one adds a new job, a looked-at one goes on a picked job ("It's about my job"). Handling one moves it to Done with Undo in the note. `JobEmails` shows a job's emails in sections (Interviews & next steps, Decisions, Your application, Messages from people, Other), "Latest: …", New, and marks them seen; board cards show "New email" |
| `EmailViewer.tsx` | One email, fetched read-only when opened and shown as plain text, with the link to the message in the user's own mail and a search fallback |

## `jobs/`
| File | Purpose |
|---|---|
| `SearchBar.tsx` | Query + location inputs → URL params |
| `SearchFilters.tsx` | Remote/type/salary/experience filters → URL params |
| `SearchResults.tsx` | `useJobSearch` → grid of `JobCard` + pagination |
| `JobCard.tsx` | Job card: title, company, salary, apply/save; a saved job shows where it came from (`OriginLabel`), a search result its feed |
| `JobActions.tsx` | What you can do with a saved job, identical in the board's pop-up, the list's pop-up and the job's page: write to the company, the one Apply (ApplyChooser) with the posting as a small link (pop-ups only), research it with Claude, Reach out (once "Contact Further"), Never this site (adds the job's site to Sites to skip; not for a job made from an email) |
| `SameJob.tsx` | `JobPicker` (the user's saved jobs, likeliest first, with search) and `SameJobButton` ("Same job as…" on a job made from an email: folds it into the real job, with Undo) |
| `RenameJob.tsx` | Fix a saved job's title, company, place or link (`RenameButton`, a sheet on a phone); `NameCheck` / `NameCheckLine` flag a name read from an email that may be wrong |
| `OriginLabel.tsx` | Where a saved job came from, as an icon and a few words ("Claude Scout · fit 8/10", "From an email"); nothing when unknown |
| `WhereFrom.tsx` | "Where this came from" on the job page and pop-up: origin, Claude's why/gaps and a link to the Scout search, the email it was made from, and its collection |
| `SavedJobsBody.tsx` | My Jobs list on a computer: folders, filter bar, card grid drawn 30 at a time |
| `JobCoverLetterPicker.tsx` | "Cover letter for this job" (spec 031; spec 039: always there, right under the résumé): pick one of your letters (this job's first) or None; with no letter yet, "None yet…". `CoverLetterRow`: one letter shaped like a résumé row (readable name + date, View in the app, Download, Edit text → the PDF is remade), shared by the job page, the application page (`bare`, next to the résumé) and Settings; `letterFileName` ("Cover letter - <Company>.pdf") |
| `ResumeBuilderSheet.tsx` | "Build my résumé" (spec 047 B, no AI): a résumé for the job from your own résumé pieces. Bullets, openers and certifications as switches grouped by job, each with why it's in or out, up/down inside its group; `MatchMeter` (before → now); the PDF as it will be saved (`PdfViewer`); Approve makes it the job's résumé. A box on a computer (pieces beside the preview), a sheet on a phone (Pieces / Preview). Opened from `JobResumePicker` ("Build my résumé", or `?build=resume` from Job Catcher's Write tab). Spec 047 C: the job's unanswered skills as `SkillCards`, and "Skills you have" chips (added to a skills row; tap to leave one out). Smart boost (049 J): `RewordLine` under each bullet — Reword → "Suggested by AI" Use it / No; accepted = `reworded` in the choices (this résumé only, checked again for new facts), Undo |
| `AnsweredSkills.tsx` | In the résumé builder (spec 050 C): the job's skills you answered "A little" or "No", with your answer — "Add anyway" for an "A little" one (this résumé only, `skills_on`), "Change answer" (kept for every job); `NoSkillsLine` says what to do when your résumé has no skills line |
| `SkillCards.tsx` | Quick cards (spec 047 C): the job's skills your résumé doesn't show, Have it / A little / No, asked once. `JobSkillCards` shows them under "Résumé for this job" |
| `LetterBuilderSheet.tsx` | "Build my letter" (spec 047 C, no AI): your best hook and story for the job, a greeting with the company (or the name you type), your close and name; swap or leave out each part; live word count; friendly warnings; Approve makes it the job's letter. Opened from `JobCoverLetterPicker` (job page and application page) |
| `StagePicker.tsx` | A saved job's stage as a coloured pill you can change (the board's move, from the job page; pinned at the bottom on a phone) |
| `PhoneJobList.tsx` | My Jobs list on a phone: rows (about ten a screen), stage chips with counts (remembered per device), search, filters in a bottom sheet, 30 rows at a time |
| `JobDetail.tsx` | A job's page body (spec 061 US3): company line + serif title, Move to folder, ONE main button (`OpenApplication`), the ⋯ menu (Apply for me, Apply with my AI, Remove job); stage bar, Sending with this job, Do you have these?, About the job (folded); Job Catcher + What happened beside them; More for this job |
| `OpenApplication.tsx` | `useOpenApplication`: "Open application" opens the posting only (never fills or starts a run); Continue applying when one is going; the other ways to apply as ⋯ menu items |
| `PostingCheck.tsx` | `PostingCheckLine` under Open application (job page and pop-up): "This posting looks closed (checked Dec 10, 3:14 PM)" with Check again and Open anyway, else "Check if it's still open"; `useCheckPosting` (spec 070 B) |
| `StageBar.tsx` | Saved → Applied/Applying → Interview → Offer from the real stage (`stageSteps`, pure), the stage picker, the follow-up line |
| `JobFileTiles.tsx` | Sending with this job: résumé tile (fit %, View / Change → `JobResumePicker` / Tailor → `ResumeBuilderSheet`) and cover-letter tile (View / Change → `JobCoverLetterPicker`, or Write a draft → `LetterBuilderSheet` / Upload one); opens a builder for `?build=resume|letter` |
| `SkillChips.tsx` | Do you have these? as chips: on the résumé ticked, unknown ones tap → Have it / A little / No (same answers as `SkillCards`) |
| `JobSide.tsx` | `JobCatcherCard` (the newest fill sitting on this job's site, from fill records; hidden without one) and `WhatHappened` (the job's timeline + `JobEmails flat`) |
| `SaveButton.tsx` | Optimistic save/unsave toggle |
| `CollectionSidebar.tsx` | My Jobs' folders on a computer: filter, drop a job on one, New folder, Rename / Delete (with Undo) on hover, Manage → Folders. `Folders.tsx` (spec 049 F): `NewFolderButton`, `RenameFolderDialog`, `MoveToDialog`, `SelectBar` (N picked · Pick all · Move to…), `FolderTag` (a job's folder on its card/row) |
| `AddJobDialog.tsx` | Manually add a job by URL (`source=manual`) |
| `ApplyButton.tsx` | Opens external apply link; asks "Did you apply?" once its tab is closed (never mid-application), with a quiet "I applied" meanwhile. `useOpenPosting` is the same for a press that isn't a link (the Apply chooser) |

## `tracker/`
| File | Purpose |
|---|---|
| `KanbanBoard.tsx` | The board: search box (`/`), `DndContext` (mouse + touch), columns, drag-end → `useMoveJobStage`; a failed move toasts with Retry. Fills the window; loading / error / empty states |
| `PipelineColumn.tsx` | One stage. The whole column is the drop target (never its cards), scrolls on its own, draws 30 cards at a time, shows "n of N" while searching; an empty stage collapses to a strip |
| `KanbanCard.tsx` | `CardFace` (the look, also used while dragging) + `KanbanCard` (draggable, opens details, "Move to" menu for phones and keyboards) |

## `common/`
| File | Purpose |
|---|---|
| `EmptyState.tsx` | Nothing here yet: what belongs on the screen + one button for the next step |
| `ErrorState.tsx` | A load failed: plain words + Try again |
| `AllowanceNote.tsx` | "4 of 5 live searches left today ⓘ" (spec 019 part C); nothing for the owner or a kind not in use |
| `LetterAllowanceNote.tsx` | What "Write a draft" gives, before it's pressed (spec 069 B): "2 of 3 AI letters left today", none left / Smart boost off → a letter to fill in; nothing for the owner. Me › Cover letters, the job's letter tile, Build my letter |
| `InfoBubble.tsx` | The ⓘ (spec 019): what it is, why it helps, what it needs (text in `lib/help.ts`); hover or click on a computer, tap on a phone, Esc closes (Base UI Popover) |
| `PdfViewer.tsx` | A PDF drawn in the app (spec 025): every page on a canvas (PDF.js, lazy), as wide as the viewer and sharp on phone screens, zoom, Download; a .docx says it can't be shown, with Download |
| `FileButton.tsx` | A button that picks a file (spec 054): the file box's own label, so a click or tap opens the browser's chooser itself, Tab + Enter work, and the same file can be picked again; used by every upload button |
| `RenameResumeButton.tsx` | A visible Rename by a résumé you uploaded (spec 059), in Me › Résumés and a job's own file box: a small box changes the name, the .pdf / .docx ending stays |
| `FileViewer.tsx` | `FileViewerDialog` / `useFileViewer`: one of the user's own files (résumé, document PDF) fetched with the sign-in token and shown in `PdfViewer` (a box on a computer, a tall sheet on a phone); `resumeFile` / `documentFile` paths; `pdfName` (a readable file name, never an id) |

## `onboarding/` — the Welcome and Getting started (spec 019)
| `ResumeStep.tsx` step 1: the four pieces on an ink hero, upload, read (no AI), check name/phone/city/LinkedIn, "We found N jobs" · `WantsStep.tsx` step 2: titles, where, pay (saved to What I want) · `JobCatcherStep.tsx` step 3: one download + three steps (computer) or send the link (phone), Connected ✓ by itself, Inbox and Claude optional · `GettingStarted.tsx` the checklist inside Today, with Make your first bot (I'm all set, Open the welcome again) |

## `ai/` (final phase)
| File | Purpose |
|---|---|
| `ResumeUpload.tsx` | Drag-drop PDF/DOCX upload (≤10 MB); spec 050 B: `useResumeUploader` (one upload per pick, toasts: added / already have it / make it main too?), the drop zone is the file box's own label (spec 054), every refusal says why (toast + under the box), a PDF the browser gives no type for still goes, `showMain` |
| `GeneratedDocViewer.tsx` | Tabbed resume/cover editor + AI-transparency footer |
| `DocumentControls.tsx` | Regenerate / copy / View PDF (in the app viewer, Download there) |
| `JobDocuments.tsx` | Per-job résumés/cover letters (incl. Claude connector drafts): read, edit, copy, View PDF (in the app viewer) |

## `autofill/` — the Autofill memory page

| File | Purpose |
|------|---------|
| `TaughtBoxesCard.tsx` | Boxes taught with Job Catcher's "Point at a box", by site; change or remove |
| `MeaningPairsCard.tsx` | Answer once (spec 086 A): the questions Job Catcher matched to an earlier answer by meaning and what the user said (same / not the same, by them or by a kept fill), each with Undo; never a value |
| `ResumeDetailsCard.tsx` | Each résumé's details (jobs, schools, skills, certifications, websites) read with no AI; check and fix |
| `WorkFollowUpsCard.tsx` | Spec 085 C, on Me › Résumés under "What Job Catcher reads": the answers Job Catcher kept per past job ("Reason for leaving", "Supervisor", "Supervisor's phone", "May we contact"), each changeable, or "Forget, ask me again"; shows nothing until one is kept |
| `LanguagesCard.tsx` | Languages for application language sections: fluent/native, levels 1–5 per ability (spec 020) |

## `settings/`
| File | Purpose |
|---|---|
| `AboutCard.tsx` | Settings › About: data credits (O*NET®, CC BY 4.0) from `GET /v1/about/credits` |
| `AppearanceCard.tsx` | Theme picker (Light / Dark / System) via `useTheme` |
| `ApplicationProfileCard.tsx` | Reusable autofill answers (name, links, etc.) |
| `SavedAnswersCard.tsx` | **My answers** (spec 060): every answer Job Catcher kept, one plain list (newest / A–Z / most used, searchable) — the question, the answer, and folded away the choices it was picked from (a tap on one makes it the answer); edit/delete, usage stats; answers learned from Claude's approved runs say "From Claude" (spec 029); the user's own personal answers ("@sensitive_…", "@own:…") say so |
| `EmailConnectCard.tsx` | Connect inbox for auto-status detection |
| `ForwardEmail.tsx` | Forward your job emails (spec 070): the private address with Copy, steps per mail app, "Last email received", a confirm code (a link only to Gmail's own confirm page), "Forwarded emails always wait for you to OK them" (no auto-move), New address. Shown only when the server lists the choice |

## `analytics/`
| `StatCard.tsx` | icon + value + trend arrow · | `ActivityChart.tsx` | recharts bar chart |

## `bugs/` — Bugs & ideas (spec 032), the owner's inbox
| File | What it renders |
|---|---|
| `BugList.tsx` | Bugs / Ideas tabs with counts, search, the filter sheet (status, severity, from, came back, needs your check), section chips with counts, the rows in priority order, Copy N for Claude, select mode |
| `BugRow.tsx` | One row: title, severity, status, came back, needs your check, section, source, ×N, last seen; `SeverityPill`, `StatusPill` |
| `BugDetail.tsx` | The whole report: banners (needs your check: Looks fixed / Reopen; came back), status, Copy for Claude, Edit, Pin, Same as another… (merge), Delete (confirm), every field, run and job links |
| `BugStatusMenu.tsx` | Any status; Fixed asks "Fixed in which version?" |
| `BugNotes.tsx` · `BugLinks.tsx` · `BugHistory.tsx` | Dated notes; related reports both ways; every change in plain words (who, when), Split back on a merge |
| `BulkBar.tsx` | Several at once: status, section, copy |
| `AddBugSheet.tsx` | `AddBugButton` (sidebar row / phone top-bar icon, owner only) and its sheet: `BugForm`, the section guessed from the page, page/device/browser/theme/Job Catcher filled in and shown, keeps what was typed until saved. Part B: up to 3 screenshots (`ShotPicker`), sent after the report is saved (a failed one says so, with Try again; the report stays), the app version in the context, and "Looks like…" after saving (Same problem merges; It's new) |
| `ShotPicker.tsx` | "Add a screenshot": a file, or on a phone a photo or the library; shrunk (`lib/shrinkImage`), previews, remove, at most 3 |
| `BugShots.tsx` | A report's screenshots in its detail: thumbnails (fetched with the sign-in), tap for the whole picture, delete (confirm) |
| `ReportProblem.tsx` | Report a problem for everyone (spec 044): what happened, the page and device; up to 3 screenshots (spec 070 C: Paste screenshot, Ctrl+V in the form, or Add a picture; PNG/JPEG/WebP, 5 MB each; thumbnails with remove), sent to the user's own report after it's saved (a failed one says so; the report stays) |
| `CrashScreen.tsx` | The router's `errorElement` (spec 032): "Something went wrong", Reload, Go home, for everyone; reports the crash (`lib/catchErrors`) unless it's a not-found |
| `BugForm.tsx` · `ReportPicker.tsx` · `CopyForClaude.tsx` | The one format (add and edit), `Segmented`; pick another report by search; `useCopy` + `ManualCopy` when the clipboard is blocked |

## `admin/`
| `HealthPanel.tsx` external-service status (healthy / degraded / down / off = no key set, grey; what each check said, e.g. "Key rejected") · `StatsOverview.tsx` user-count cards · `UserTable.tsx` paginated users with setup dots, Job Catcher version (old ones marked), last active and today's use · `AllowancesCard.tsx` the daily free allowances and the JSearch reserve · `SignupTrendChart.tsx` recharts line chart · `TestPagesCard.tsx` saved test pages from Job Catcher (spec 053): each in full with Download and Delete (asks once more) · `components/admin/ProfileMatcherCard.tsx` the answer matcher (spec 084): the mode (off / shadow / pilot / on) and the pilot user ids, the AI switch, the AI breaker with Reset, today's AI calls, the shadow summary per hiring system (counts and cleaned wordings, never who or a value) · `components/admin/EssayDraftsCard.tsx` "Write it for me" (spec 086 B): off / pilot / on and the AI switch for essay drafts (`/v1/answers/essay/switch`) · `components/admin/AnswerOnceCard.tsx` answer once (spec 086 A): off / pilot / on and the AI switch (pilot = the owner by default) · `components/admin/FillMapsCard.tsx` page maps (spec 087 PR 6): off / pilot / on, the AI switch, and the shared maps people agree on (counts and the sanitized label, never who) with the owner's Fill-for-everyone switch (only a profile answer a site rule may fill) · `WorkExperienceCard.tsx` the work-experience switch (spec 085 C): off / pilot / on and the pilot user ids (off by default) · `ReviewSourcesCard.tsx` the "Review this application" switch (spec 086 C, `/v1/review/switch`): off / pilot / on and the pilot user ids (no setting saved = the owner only) · `components/admin/FillScoreCard.tsx` learning (spec 085-D): boxes touched per application per hiring system over the last 30 days (words + a small line per day, zero at the bottom), a "Fill rate dropped today" flag, the Share know-how switch (off by default) and each hint with its own switch; counts only 091: `AnswerOnceCard` also holds the row "Carry answers further (0.99.0)" (`/v1/answers/carry/switch`, on for everyone by default; off turns the 0.99.0 learning and Job Catcher's new carry cards and fills back to 0.98). |
| `apply/*` (spec 022) | `ApplyWithClaudeButton` (job page; asks which résumé first, spec 025; another application going: says which job, Open it / Stop it and start this one, spec 036; one waiting for "Did it go through?" is only opened, never stopped), `ResumeReview` (look over Claude's résumé: Use it / Change something / ask Claude, spec 025), `YourApplication` (spec 033: every box Claude fills, one growing list grouped by step, header counts, tags, the mode; `StepGroup` / `useOpenSteps` shared with the review), `StepCheck` (Page by page: "<step> is done: look it over", one big Continue; after it, "Sent to Claude…" / "Claude got it" / "Claude hasn't picked this up", spec 038), `ModeSwitch` (Page by page / Keep going, on Start and in the list's header), `Bubbles` (`RowButton` + `TagChip`, `FixSheet` (the form's real choices as buttons, search over 8, a text box only when it takes typing, Ask Claude), `useFixer` (a tap → a waiting fix on the run), `FixTray` (fixes waiting: edit, remove, Send now; Send fixes at the review)) + `ReviewBoard` (built from the sheet: check these first, each question once, every answer by step, photos folded away), `ApplySteps`, `Questions` (Claude's questions as one checklist: its guesses filled in, quick answers, only-you rows first, Looks good, go; spec 030), `Problems` (Problems Claude ran into, closed until tapped; spec 030), `ResumeForJob` (view in the app, edit text → PDF remade, change), `Pages` (photos + answers, full-size viewer), `Review` (Submit / Fix / I'll submit it myself), `ApplyBanner` (every screen while Claude waits for you), `WhatYouSent`. Apply for me (spec 045, no AI): `ApplyForMeButton` + `useApplyForMe` (job page, phone bar, board card menu; another open run: Finish it / Stop it and start this one), `AppRunView` (the run screen: stepper, Stop with a confirm), `AppFiles` (résumé + letter, Use these; change résumé via `JobResumePicker`, letter: this job's / Build one (`LetterBuilderSheet`) / Write my own / No letter), `AppNeeds` (the site's choices as one-tap buttons, Save for next time; Smart boost 049 J: a "Suggested by AI" draft per new question — Use it / Edit / No; "From your profile" for a private one the profile answers), `AppBoxes` (`AppStepReview`: each box with its source chip, the step's photos, Looks good / Fix this; `BoxRow`, `SourceChip`, `ChoiceInput`, `StepPhotos`), `AppFinalCheck` (the checklist, OK — I'll press Submit), `ApplyLog` (the job's application log: steps, answers with sources, photos, files, receipt); `settings/ResumesCard.tsx` (tap a résumé to view it in the app; master résumé, made for a job, things you've told Claude), `settings/ReviewResumesCard.tsx` (the look-it-over setting); `settings/ResumePiecesCard.tsx` (spec 047 A: the master résumé in pieces, one folded row per section; facts shown with a lock; bullets with skill chips (× to remove, + Skill); edit, move up/down inside its job, Use it on/off; "Read it again" when the master changed, then what it did; a piece you changed whose line left the master stays as "Not in your master anymore" with Remove) |
| `settings/CoverLettersCard.tsx` (spec 039) | Settings › Cover letters, next to the résumés: every letter Claude wrote, each a `CoverLetterRow`; "None yet…" when there are none |
| `settings/LetterPiecesCard.tsx` (spec 047 C) | Settings › Cover letters › My stories: hooks, stories and closes in your own words (add, edit, skills it shows, move, delete; `{company}` / `{title}` filled per job) for "Build my letter" |
| `settings/SkillsCard.tsx` (spec 047 C) | Settings › Résumés › Skills I have: your Have it / A little / No answers; change, remove (asked again) or add one |
| `apply/Remote.tsx` (spec 023) | The application page as a remote control: `HelpCard` (Claude's question, a photo of the screen, quick answers, your own words; CAPTCHA/sign-in "needs you at the computer"), `Conversation` (Claude's updates and your messages, Read by Claude), `ScreenNow` (Show me the screen), `Stopped` (Claude went quiet + the carry-on line), `DidItGo` (It was sent / It wasn't), `Readiness` (Job Catcher 0.41.0+ seen lately), `SentCard` (Sent, confirmed: what Job Catcher saw) |

**How this folder connects:** components are composed by `routes/*`; they get
data via `hooks/*` → `lib/api.ts` → FastAPI.
