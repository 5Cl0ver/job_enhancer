# Feature Specification: Job Bots (046)

**Feature Branch**: `046-job-bots`
**Created**: 2026-11-30
**Status**: Draft
**Input**: Owner (2026-11-30): today Claude in Chrome is the brain and the hands of Scout — it runs set searches on LinkedIn and other boards, reads postings, judges them and saves the good ones through the MCP server. Job Enhancer is for everyone, in any field, anywhere, so the app must run its own job-hunting **bots** with no Claude: the user sets up searches, the bot runs them by script, reads and judges jobs with rules, and the good ones land in Scout results and My Jobs. Build it as a full product to production quality.

**Owner rules**:
- Keep when in doubt. Seniority follows each résumé type's levels (never hard-coded to a field). Years asked is flagged, not dropped. "Dropped because…" reasons stay in Scout for now.
- Sources in a fallback order: company job feeds and job APIs first, Indeed and ZipRecruiter next, LinkedIn last and **off by default**.
- The bot reads pages in the user's **own signed-in browser**, at a human pace, with daily limits.
- When a site shows a check (captcha, "verify you're human", sign-in wall, too many requests), the bot **pauses and asks the user** — it never tries to get around it. No tricks that dodge a site's bot detection.
- Each site's reader is its own module, so a site change breaks one piece, not the bot. Saved-page tests catch breakage early.
- Claude Scout keeps working as an optional driver; nothing that works today breaks.

## User Scenarios & Testing

### User Story 1 — Set up a bot and get jobs with no AI (Priority: P1)

I create a bot: a résumé type, titles, a place and radius or remote rule, minimum pay, posted within, and which sources to use. I press Start (or let it run on its schedule). The bot finds jobs, drops the ones that clearly don't fit, scores the rest by my résumé type, and puts them in Scout results grouped best / possible / long shot, ready to save to My Jobs.

**Independent Test**: with only company feeds and job APIs on (no browser), a bot run produces scored results and a drop log for a test user, with no AI connected.

**Acceptance Scenarios**:
1. **Given** a new user with a résumé type and no AI connected, **When** they create a bot with default sources and press Start, **Then** results appear in Scout with a score and the reasons behind it.
2. **Given** a bot with a schedule, **When** the time comes and Chrome is open (for browser sources) or not (for feeds and APIs), **Then** the run happens without a press, within the daily limits.
3. **Given** results, **When** I save one, **Then** it lands in My Jobs exactly as a Scout or Job Catcher save does today.

### User Story 2 — The rules are the brain (Priority: P1)

Before any posting is opened, the bot uses what each results row or feed item shows (title, company, place, pay, posted, level) to drop repeats, titles above my résumé type's levels, places outside my area or remote rule, pay clearly under my minimum, excluded words and skipped sites — each with a reason. A posting that is opened is checked again with its full text, then scored by rules: title match, key skills found, level, years, pay, place, recency.

**Independent Test**: the results-row and posting test banks give the expected keep/drop/score for rows and postings from several boards, fields and countries.

**Acceptance Scenarios**:
1. "Senior …" / "… Manager" for an Entry+Mid type → dropped "Too senior". "Staff Nurse", "Help Desk Technician II" → kept.
2. "$22/hr" under a 60,000/yr minimum → dropped; "$25–35/hr" → kept; no pay → kept; another currency → kept.
3. "Remote (US)" for a US search → kept; "Remote, EMEA" → dropped; no place → kept.
4. A posting asking 8+ years when I have 5 → kept with the flag "Asks 8+ years; you have 5".

### User Story 3 — Reads boards in my browser, politely (Priority: P1)

For Indeed and ZipRecruiter (and LinkedIn if I turn it on), Job Catcher opens the bot's searches in a tab in my own browser, reads the results pages and the postings that passed, at a steady human pace, up to each site's daily limit, then moves on to the next source.

**Independent Test**: on saved lab copies of each board's results and posting pages, the browser bot reads every row and posting right and respects the pace and limits.

**Acceptance Scenarios**:
1. **Given** LinkedIn is off (the default), **Then** the bot never opens LinkedIn.
2. **Given** a daily limit of N postings for a site, **When** it's reached, **Then** the bot stops that site for the day and says so.
3. **Given** the bot is running, **Then** its tab is visible in my window and labeled, and I can stop it from the side panel at any time.

### User Story 4 — A site check pauses the bot and asks me (Priority: P1)

When a site shows a captcha, a "verify you're human" page, a sign-in wall or a "too many requests" page, the bot stops reading that site, shows "Indeed wants you to confirm it's you — open the tab, do it, then press Continue", and carries on with other sources meanwhile. It never tries to solve or avoid the check.

**Independent Test**: lab check pages for each board put the bot into "Needs you" for that site within one page, and nothing is submitted or clicked on the check.

### User Story 5 — A broken site breaks one piece, not the bot (Priority: P1)

If a site changes and its reader finds no rows on a page that clearly has results (or posting text is missing), that site is marked "not reading right" for the user, the bot skips it and continues with the next source, and a report goes to the bug inbox with the page's structure (no personal data).

**Independent Test**: a changed lab page makes that site's reader fail; the run still completes from other sources; the site shows "not reading right"; one bug report is filed.

### User Story 6 — See what the bot did (Priority: P2)

A Bots page lists my bots, their sources, schedule and limits, each site's health, and every run: found, dropped (with counts per reason and each job with its reason), opened, kept, and anything that needs me.

### User Story 7 — Works for any field, anywhere (Priority: P2)

Level words, pay periods and currencies, and place wording are data (per language/region); résumé types can add their own "too senior" and "fine" words; job APIs are chosen by the user's country.

### User Story 8 — Local companies, found by code (Priority: P1)

Like Claude Scout's "Local companies" search today, the bot finds employers near me that hire my kind of role, finds each one's careers page and its applicant system, and adds their jobs to the hunt — no AI. Sources: open map data of businesses near my place (by category for my field), search-engine APIs for "companies that hire <title> near <place>", and companies already in My Jobs or Scout. For each company: find the careers link on its own site, detect Greenhouse/Lever/Ashby/SmartRecruiters/Recruitee/Workday/iCIMS and similar, and follow its public job list; for a plain careers page, read it with Job Catcher's reader (JSON-LD first). Companies checked recently are skipped; the list grows every run.

**Acceptance**: a bot with "Local companies" on finds employers near the place, shows which ones have open jobs and where they came from, and adds only jobs that pass the rules.

### User Story 9 — Feels like a bot working for me (Priority: P1)

- **60-second setup**: a plain-English bot card ("Hunt for IT Support within 25 mi of my town every morning"), starter templates, and the first run starts during setup with results appearing live.
- **Mission control**: each bot is a card — Working / Sleeping until 8:00 / Needs you — with "14 new · 3 great" and the next run; site health green/yellow/red per source.
- **Live run**: a checklist per source (✓ Greenhouse 42 read · 5 new; ⟳ Indeed page 2 of 3; ⚠ LinkedIn needs you), a plain feed ("Skipped 6: asked for a degree"), one visible tab, Pause and Stop always there.
- **Sort results**: swipe right to keep (to My Jobs or a folder), left to skip with a reason chip; every card shows its score, "why" chips, freshness ("Posted 2 hours ago", "On the company's site — may not be on LinkedIn yet"), "also on Indeed", and whether the posting is still live.
- **Filtered out bin**: every dropped job with its reason; one tap to change the rule that dropped it.
- **Learns from skips (rules, no AI)**: "You skipped 3 contract jobs — stop showing those?"
- **Morning summary** (push, email or app, at my time): top 3 with reasons, counts, "1 thing needs you", keep in one tap.
- **Run receipt**: what it read, how fast, its limits — and the promise next to Stop: "I never apply and never sneak past a site."
- **Voice**: calm, short, honest numbers; admits problems with the next step ("Indeed changed its page; I skipped it and reported it").

### User Story 10 — The big boards, the same way Claude does it (Priority: P1)

Indeed and ZipRecruiter (on by default) and LinkedIn (off by default) are read in the user's own signed-in browser — the same way Claude in Chrome reads them today: one person looking at their own searches. Turning LinkedIn on shows a plain note first: "LinkedIn doesn't allow automated reading. I'll go slowly and stop if it asks for a check, but there's some risk to your LinkedIn account. Turn on?" Each board has its own safe daily limit and pace.

### Edge Cases

- Chrome closed at a scheduled time → feeds/APIs still run on the server; browser sources run next time Chrome is open (once, not to catch up every missed run).
- The user is using the browser → the bot uses its own tab, never the user's active tab, and never types into or submits anything.
- Same job from several sources → one result (by source ids, canonical link, then company + title + place).
- A feed or API is down or out of free calls → skip it with a note, continue.
- Signed out of a board → that's a check: pause and ask.
- Job Catcher out of date → browser sources wait with a clear "update Job Catcher" note.

## Requirements

### Functional Requirements

**Bots**
- **FR-001**: Users MUST be able to create, edit, pause and delete bots: résumé type, titles (or the type's titles), place + radius or remote rule (any country), minimum pay (any currency), posted within, sources on/off, schedule (off / daily / weekdays at a time), per-site daily limits.
- **FR-002**: A bot run MUST use sources in the fallback order: company job feeds → job APIs → Indeed → ZipRecruiter → LinkedIn (off by default), skipping any source that's off, unhealthy, out of limit or waiting on the user.
- **FR-003**: Feed and API sources MUST run on the server; board sources MUST run only in the user's browser through Job Catcher.

**Brain (rules)**
- **FR-004**: Row rules (repeat, skipped site, excluded words, too senior, outside area/remote rule, pay under minimum) MUST run before any posting is opened, and keep any row they can't decide.
- **FR-005**: Seniority MUST come from a data table of level words per language → tiers, numbered levels, and any level the source gives, compared with the résumé type's allowed levels; résumé types MAY add their own words.
- **FR-006**: Pay MUST be parsed in any currency and period, normalized to yearly, compared only in the same currency.
- **FR-007**: Place MUST be parsed into remote/hybrid/on-site, places and allowed regions; dropped only when every place named is clearly outside the rule.
- **FR-008**: Opened postings MUST be re-checked with the full text and scored 0–10 by rules using the résumé type (title match, key skills present, level, years, pay, place, recency), with the weights shown to the user; years asked over the type's years MUST be a flag, not a drop.
- **FR-009**: Every drop MUST be stored with its reason and shown in the run; every score MUST show its parts.

**Browser bot**
- **FR-010**: The browser bot MUST work in one visible, labeled tab of the user's browser, never the active tab the user is on, and never type into, submit or click anything except navigation and "show more" controls.
- **FR-011**: It MUST keep a steady pace (a set minimum wait between pages and between postings, configurable within safe bounds) and per-site daily limits, with defaults that stay well under normal browsing.
- **FR-012**: On a site check page it MUST pause that site, notify the user in the side panel and the app, and resume only when the user presses Continue. It MUST NOT try to solve, avoid or hide from checks (no fake user agents, no hidden or off-screen tabs, no evasion of detection).
- **FR-013**: Each site MUST have its own reader module (results rows, next page, posting) with saved-page tests; one reader failing MUST NOT stop the run.
- **FR-014**: A reader that finds nothing on a page that has results MUST mark the site "not reading right", skip it, and file one bug report per site per day with the page's structure only.

**Sources**
- **FR-015**: Company job feeds MUST support Greenhouse, Lever, Ashby, SmartRecruiters and Recruitee (public posting feeds), and Workday as best effort; companies come from the user's saved jobs, Scout finds and companies the user adds.
- **FR-016**: Job APIs MUST include the ones the app already has (Adzuna, JSearch and others) plus country-specific ones, within each API's terms (attribution, limits); keys stay on the server.
- **FR-017**: Repeats across sources MUST be merged: source ids → canonical link → normalized company + title + place.

**Product**
- **FR-018**: Bot runs MUST appear in Scout's Results and History like Claude Scout runs, marked "Bot", with drops, flags and needs-you items.
- **FR-019**: A Bots page MUST show bots, schedules, limits, site health (last good read, last problem) and run history; phone-first.
- **FR-020**: Every step MUST be logged (run events, per-site counts, errors) without personal data in logs.
- **FR-021**: No AI is required anywhere; Claude Scout stays available as an optional driver.
- **FR-022**: The Chrome Web Store listing and the app MUST state plainly what the bot does (opens job searches in your browser at a set pace, only when you start it or schedule it).

**Local companies**
- **FR-023**: The bot MUST discover nearby employers from open map data (by field categories), search-engine APIs within their terms, and the user's own companies; find each careers page and applicant system; follow public job lists; read plain careers pages with the tested reader; remember checked companies and skip them for a set time.

**Experience**
- **FR-024**: Setup MUST offer a plain-English bot card and starter templates, and start the first run during setup with live results.
- **FR-025**: Bots MUST show status (Working / Sleeping until / Needs you), last-run counts, next run, and site health per source.
- **FR-026**: A live run view MUST show progress per source, a plain feed of what the bot is doing, and Pause/Stop.
- **FR-027**: Results MUST support keep/skip by swipe and buttons, with a skip reason; cards MUST show score, why chips, freshness, other sources, and a still-live check.
- **FR-028**: A Filtered-out view MUST list every dropped job with its reason and a one-tap rule change.
- **FR-029**: After repeated similar skips, the bot MUST offer a rule (no AI) and apply it only when the user agrees.
- **FR-030**: A daily summary MUST be available by push, email or app at the user's chosen time.
- **FR-031**: Each run MUST have a receipt (pages read, pace, limits), and the bot MUST show "never applies, never sneaks past a site" next to Stop.
- **FR-032**: Turning LinkedIn on MUST show a plain risk note and need the user's confirmation.

### Key Entities

- **Bot**: a saved hunting setup (see FR-001).
- **Bot run**: one run of a bot (reuses Scout runs, driver = bot).
- **Source**: a feed, API or board, with an order, on/off, limits and health.
- **Site health**: per user and site — last good read, failures in a row, waiting on user.
- **Company feed**: a company's applicant system and its board name.
- **Drop / Flag / Score parts**: why a job was dropped, soft notes, and how a score was made.

## Success Criteria

- **SC-001**: A user with no AI connected gets scored results from a bot run using only default sources.
- **SC-002**: On the test banks, no row or posting a rule clearly rules out is kept, and no "keep" row is dropped.
- **SC-003**: A blocked or changed site never stops a run: the run completes from other sources in 100% of the lab cases.
- **SC-004**: On a site check, the bot pauses that site within one page in 100% of the lab cases and never interacts with the check.
- **SC-005**: Browser reading stays within the set pace and daily limits in 100% of runs (from the run log).
- **SC-006**: For the owner's usual search, a bot run keeps at least as many best + possible jobs as the last Claude Scout run of the same search.
- **SC-007**: 100% of drops and scores show their reason.
- **SC-008**: A new user goes from "New bot" to the first results on screen in under 60 seconds with default sources.
- **SC-009**: A "Local companies" bot finds jobs at nearby employers that the boards searched in the same run didn't show.

## Assumptions

- Chrome Web Store policy allows an extension that opens pages the user asked for, at a human pace, with clear disclosure; nothing here hides activity.
- Scheduled browser runs need Chrome open; feed/API runs don't.
- Free API tiers are small; the bot spreads calls and uses feeds first.
- Rule scoring is good enough for "best / possible / long shot"; Claude can optionally re-read the best few for users who connect it (later).
