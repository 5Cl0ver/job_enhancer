# Feature Specification: Find, legal first

**Feature**: `082-find-legal-first`
**Created**: 2026-12-13
**Status**: Draft (plan only, waiting for the owner's go)
**Input**: Owner: "the ones that are sketchy … we say it so we can uncheck it and not use it … then we have a whole section that is all legal and fine … the looks need to be better." Plus the Tester Bot Find UX walkthrough (2026-12-13).

## Why

Find mixes two very different kinds of sources without saying so:

- **Sources that are fine to use.** Companies' own public job lists (Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, Workday careers sites), licensed job APIs (Adzuna, JSearch), and public remote-job feeds (Remotive, Jobicy). These run on the server and work from a phone.
- **Job boards that don't allow automated reading.** Indeed, ZipRecruiter and LinkedIn are read by Job Catcher inside the user's own Chrome. Their terms forbid it, they throw "confirm it's you" checks, and they only work while the computer is on.

Today Indeed and ZipRecruiter are **on by default** in every new bot. The bot card turns red with "Open the tab, do it, then press Continue", the phone has no Continue button, and the tester couldn't find one either. Results are noisy: jobs in Spain, Thailand and Ireland, and Inside Sales roles under an IT bot. Misses like "Your résumé covers 0 of the 2 skills" are shown as reasons it fits. Counts disagree (31 / 30 / 1 + 29). "Second look" looks like a filter but spends an AI allowance.

## User Scenarios & Testing

### User Story 1: Everything in Find is fine to use (P1)
As a user, everything Find does by default uses sources that are allowed. Job boards that don't allow it are a separate, clearly labeled extra that I choose to turn on.

**Acceptance**
1. A new account sees no Indeed, ZipRecruiter or LinkedIn in any bot, search or result unless they turn on "Job boards in your browser".
2. That extra has one plain explanation: what it does, that those sites don't allow it, that it needs the computer with Job Catcher, and that they may ask you to prove you're human. It is off by default.
3. Turning it off stops every bot from using those boards at the next run. Jobs already found stay.
4. Every source in a bot is labeled either "Works anywhere" or "Needs your computer".

### User Story 2: One clear Find (P1)
As a user, Find answers three things: **show me jobs now**, **keep finding jobs for me**, and **what did you find**. There are no tabs inside tabs.

**Acceptance**
1. Three top tabs: **For you** (everything found, best first), **Search** (search now, then "Keep finding these" turns it into a bot), and **Bots** (the bots, their sources and the morning summary).
2. A bot's settings are labeled rows (What, Where, Pay, How often, Sources), not underlined words inside a sentence.
3. A template's name matches what it searches. The titles are shown as chips the user can see and remove.
4. It works the same on phone and computer (phone parity). Anything that needs the computer says so where it appears.

### User Story 3: Numbers that agree (P1)
**Acceptance**
1. One "new" number everywhere: Find badge, For you badge, and the Claude page's "waiting". It counts Best + Possible new jobs; long shots are never in a badge.
2. A card never says "No runs yet" while a last run exists.

### User Story 4: Results that fit (P1)
**Acceptance**
1. When a bot or search has a place (city or "remote in my country"), a job whose named places are all outside that country is dropped, remote included. A job whose place can't be read is still kept, but marked "Place unclear".
2. A result shows **Why it fits** (only things that match) and **Watch out** (misses, level above yours, unclear place) as two separate lists. "Covers 0 of N skills" goes under Watch out.
3. Off-target titles (no title word match and no skill match) are dropped as "Not your kind of job" and listed in Filtered out, never in Possible.

### User Story 5: The check is doable (P2, only when the extra is on)
**Acceptance**
1. When a board asks "confirm it's you", the bot card shows "Indeed needs you on your computer". On the computer it shows a real **Open Indeed** button and a **Continue** button on the card itself. On the phone it shows the words only, with no dead instruction.
2. Job Catcher's side panel shows the same check with Open and Continue.
3. The other sources keep running. The bot never looks stuck or red because of the extra.

### User Story 6: Actions look like actions (P2)
**Acceptance**
1. "Second look" moves out of the filters into a clearly labeled button: "Ask AI to look again at 5 jobs (uses 1 of 10 today)". It's hidden when Smart boost is off.
2. "Ask the job sites" says what it does and costs: "Search the job sites live (free, 5 left today)".

### Edge cases
- An existing bot with Indeed on when this ships: see the owner decision in research R1.
- The extra is on, but the computer is off when a bot runs: the run says "Ran without job boards: your computer was off". That isn't an error and doesn't turn the card red.
- The server is missing the Adzuna or JSearch keys: the source is shown as "Not set up" to the owner (admin view), and is hidden from users instead of showing a red error.

## Requirements
- **FR-001**: The browser boards (Indeed, ZipRecruiter, LinkedIn) are used only when the user's account switch "Job boards in your browser" is on. It is off by default.
- **FR-002**: Every source shows a plain tag: "Works anywhere" or "Needs your computer". The extra's explanation names the terms issue honestly.
- **FR-003**: Find has three tabs, For you / Search / Bots, with no nested tabs. Bot runs open from a bot.
- **FR-004**: One shared "new" count (Best + Possible, new, not long shots) feeds every badge and "waiting" text.
- **FR-005**: The place rule drops jobs whose named places are all outside the search's country when the search has a place. Unreadable places are kept and marked.
- **FR-006**: Score reasons are split into fits and gaps. Misses are never shown as fits.
- **FR-007**: Jobs with no title match and no skill match are filtered out as "Not your kind of job".
- **FR-008**: The needs-you check has working Open and Continue buttons on the computer (web app bot card and Job Catcher panel), and words only on the phone.
- **FR-009**: Actions that spend an allowance are buttons that name the cost. They are never placed among filters.
- **FR-010**: Bot settings are labeled rows. Templates show their real titles.
- **FR-011**: Sources the server can't run (missing keys) are hidden from users and listed for the admin.
- **FR-012**: "Claude searches for me" keeps its logic. It only gets the new layout and the shared count.

## Success Criteria
- **SC-001**: With default settings, 0 requests go to Indeed, ZipRecruiter or LinkedIn.
- **SC-002**: In a Tester Bot rerun of the same 4 tasks, every task is done with no "where is it?" moment, and the 5 confusions from the 2026-12-13 report are gone.
- **SC-003**: For the test account's IT bot, 0 results are in countries outside the US when the place is a US city or remote. In a manual check of the last run, at least 80% of Possible results are IT/support-type roles (today: about 10%).
- **SC-004**: All visible "new" numbers are equal at any moment.
- **SC-005**: Find on a 390 px wide phone has no horizontal scroll, and every Find screen fits its main action above the fold.

## Out of scope
- How Claude searches for me works (layout and count only).
- New job sources.
- Morning summary delivery setup (VAPID/Resend env vars): an owner task, listed in quickstart.
