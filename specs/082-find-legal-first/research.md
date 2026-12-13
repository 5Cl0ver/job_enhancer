# Research: Find, legal first (082)

Code facts are from origin/main (b90f24a7 + #228–#230), mapped 2026-12-13. Tester evidence: the Find UX walkthrough (private, not in the repo).

## R1. Which sources are "fine", and which go in the optional extra

| Source | How it's read | Where it runs | Verdict |
|---|---|---|---|
| Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee | Public job-board JSON APIs, published for job listings (`bots/sources/*.py`) | Server | **Fine.** Made for this. |
| Workday careers sites | The JSON its own careers page uses (CXS); it answered 429 in the test | Server | **Fine, read gently.** Public data, not behind a login; slow down on 429. |
| Local companies (`bots/local/*`) | Company homepage and careers page, robots.txt honoured, schema.org JobPosting | Server | **Fine.** JobPosting markup exists so job listings get found; robots.txt is respected. |
| Adzuna | Licensed API key | Server | **Fine** (licensed). Keys missing on the live server today. |
| JSearch (RapidAPI) | Licensed API key | Server | **Fine** (licensed). Key missing on the live server today. |
| Remotive, Jobicy (and TheMuse, RemoteOK in the shared pool) | Public APIs | Server | **Fine.** Keep the link back to the source each one asks for. |
| Indeed, ZipRecruiter, LinkedIn | Job Catcher reads the HTML in the user's Chrome (`extension/src/bot/*`) | User's computer | **Optional extra.** Their terms forbid automated reading. |
| Claude searches for me | The user's own Claude in Chrome on the boards | User's computer | **Out of scope** (owner: leave it). It keeps its own card and its own label. |

- **Decision:** the main Find uses only the "fine" rows. Indeed, ZipRecruiter and LinkedIn live behind one account switch, "Job boards in your browser", off by default.
- **Rationale:** the owner's request; plus a portfolio app that scrapes Indeed by default is a liability, and those boards cause most red cards and stuck states.
- **Alternatives:** keep a per-bot switch only (rejected: the default stays sketchy and the switch is easy to miss); remove the boards entirely (rejected: the owner wants them as an option).
- **Owner decision (final): existing bots that have Indeed/ZipRecruiter on today: the recommended option, off for everyone with the one-time note.**
  - **Recommended:** turn the switch off for everyone and show a one-time note: "Job boards in your browser are now off. Turn them back on in Bots › Sources." It's legal by default, and one tap brings it back.
  - **Alternative:** keep it on for accounts whose bots use it today.

## R2. Why the numbers disagree
- The Find, My bots and Results badges all use `attention.scout_review`, which is `scout_results.count_new`. It counts every new finding, **including long shots** (`services/scout_results.py` L105-124).
- "N new jobs waiting" on the Claude page counts Best + Possible only (`components/scout/LastRun.tsx` L27-32).
- Results bands are counted inside the current filter (`_page` L266-277).
- The Claude card's "No runs yet" looks only at the newest 30 runs of any kind (`scout_runs.py` L828).
- **Decision:** one server function, `count_new_for_you(user)` = new, not long shot, one per url_key. Every badge and "waiting" uses it. The Claude card asks for its own last run directly (`driver='claude' order by created_at desc limit 1`).

## R3. Why foreign jobs get through
- `scout_rules/place.py` `fits` keeps a job when the search has no country, when the place is unknown, when it reads as worldwide, or when it is remote and has any place with no country (L374-415).
- The search tab has no place at all by default, so "Spain" passes.
- **Decision:**
  1. A bot or search with a place gets a search country (from the place, or from the profile's country).
  2. With a country, a job whose **named** places are all outside it is dropped, remote included ("Remote – Romania" is dropped for a US search).
  3. Unknown or unreadable places are still kept, but marked "Place unclear". The owner's old rule "anything it can't read keeps the job" stays true.
- The Search tab defaults its place to the profile's city or "anywhere in the US", shown and editable.

## R4. Why misses read as fits, and why off-target jobs land in Possible
- `scout_rules/score.py` L207-215 adds "Your résumé covers 0 of the 2 skills" as a reason. All non-empty reasons go into `reasons` (L360), then `why_fit` (`engine.py` L880), then "Why it fits" in the UI.
- **Decision:** each score part returns `(text, kind)` where kind is `fit` or `gap`. `why_fit` keeps fits; `gaps` is shown as "Watch out". 0 skills is a gap. "Level is above yours" is a gap.
- **Off-target:** Possible means up to 2 below the bar, so a job with no title match can still reach it through place, pay or recency points.
  - **Decision:** a hard rule in `decide`: no title-word match **and** no skill match means dropped, with reason "not_your_kind", shown in Filtered out.
  - Check it against the test account's last run before shipping (SC-003). Recorded results are in the DB `scout_findings`, so it can be replayed offline.

## R5. The check that can't be done
- A Continue button exists only deep inside a run page's Live tab (`LiveRun.tsx` L125-149), not on the bot card, so nobody finds it.
- **Decision:**
  - The bot card gets a "Needs you on your computer" row. On the computer it shows Open (opens the board in a tab through Job Catcher, or a plain link if Job Catcher is missing) and Continue (`POST /v1/bots/health/{site}/continue`).
  - On the phone it shows words only.
  - Job Catcher's panel shows the same row (it already has `bot-needs-you` in `panel/src/views/Bot.tsx`). Make sure the panel's bot view is reachable from the panel's main page when a check is waiting.
- The extra never turns the whole card red. Board problems sit in the extra's own row.

## R6. Second look and Ask the job sites
- Second look: `POST /v1/boost/look`, 5 jobs per press, uses the `boost_look` allowance (10 a day). It adds an AI note and never changes the score.
- **Decision:** move it out of the filter row into the For you header as a button that says the cost. Hidden when Smart boost is off.
- Ask the job sites: `refresh=true` on `/v1/jobs/`, 5 a day, refunded on failure. Rename it to "Search the job sites live" with "free, N left today".

## R7. Server setup gaps (owner tasks, no code)
- Adzuna: `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`. JSearch: `JSEARCH_API_KEY`. These go in Render's environment.
- Morning summary push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
- Morning summary email: `RESEND_API_KEY`, `DIGEST_FROM`, `NOTIFY_SECRET`, and an https `RENDER_EXTERNAL_URL`.
- **Decision (code side):** a source or summary switch the server can't run is hidden from users ("coming soon" for summary channels), and the admin page lists what's missing.

## R8. Look and feel
- Follow the 061 redesign tokens and components already used across the app: the calm card style and serif page titles shown in the screenshots.
- No new design system.
- Mockups: 2 layout options for the owner to pick before building (see quickstart, "Mockups").
