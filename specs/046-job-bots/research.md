# Research: Job Bots (046)

## R1 — What Scout checks today, and when

- `check_jobs` (backend/app/services/scout_runs.py ~1563–1876) reads each row only for company, title, url and Claude's `fits` guess. Before opening it drops: in My Jobs, seen before, Claude's "title doesn't fit" (remembered 30 days per résumé type), excluded words (title only), skipped sites.
- Level: only LinkedIn's experience filter in the search URL; after opening, Claude's `level`/`years_asked` cap the score (services/scout_levels.py ~105–134). `SENIOR_WORDS` is an English list (scout_levels.py ~27–38).
- Place: only URL filters; after opening, Claude's `in_area:false` → too_far.
- Pay: only after the page copy arrives (`_pay_note` ~2051), USD with 2080 hours.
- `max_years` and `degree_only` are never enforced by the app.
- Reasons per row are computed in `check_jobs` but only counts are kept (`ScoutRun.stats`, `scout_run_events` trimmed JSON).
- Hard-coded IT/US bits: `EMPLOYER_KINDS` (IT employers), US geoId for remote, miles, `.com` boards, profile state appended to town, USD pay, US company suffixes, English Google wording.

**Decision**: add the row-level rules inside `check_jobs` through a new pure rule module; keep every existing check; store each drop.

## R2 — How others filter without AI

- **AIHawk** (MIT): whole-word title include/exclude; hard filters vs ranking boosts (cities boost, never exclude). → Adopt: hard drop only for clear rule hits; everything uncertain stays.
- **Easy Apply bots** (no/limited licenses — ideas only): company and title blacklists; seniority delegated to LinkedIn's facet. → Keep the facet in URLs, but don't trust it alone.
- **JobFunnel** (MIT, archived 2025 because scraping broke): description-similarity dedupe; unknown remoteness kept. → Scraping boards directly is fragile; Part 2 uses public company job feeds and APIs instead.
- **JobSpy** (MIT): a good reference record (pay interval/min/max/currency/source, is_remote, job_level) — ideas only; it scrapes sites whose terms forbid it.
- **jobcurator** (MIT): layered dedupe (hash → SimHash with a location gate). → Part 2.

## R3 — Seniority for any field

No standard list exists. Decision: a **data table** (JSON in the repo) of level words per language → tier: entry (Junior, Jr, Entry, Graduate, Trainee, Apprentice, Intern, Assistant), mid, senior (Senior, Sr, Lead*, Principal, Staff†, Expert), supervisor (Supervisor, Foreman, Team/Shift Lead, Charge Nurse), manager+ (Manager‡, Head of, Director, VP, Chief, Partner, Superintendent). Numbered levels: I→entry, II→mid, III+→senior (only at the end of a title; "Level 3", "L3", "Band 7", "GS-12" mapped where known). Exceptions: †"Staff" only senior before engineer/scientist/designer words ("Staff Nurse", "Staff Accountant" are not); ‡"Account/Assistant/Store/Shift/Case Manager" are mid. "Lead" follows the résumé type (owner: "Lead" is too senior for helpdesk/IT types, not hard-coded). Résumé types can add "too senior" and "fine" words. ESCO/ISCO/O*NET classify occupations, not seniority within them — not used in Part 1.

## R4 — Pay in any currency and period

Decision: our own small parser (no new dependency): currency by symbol/ISO code (fallback: search country's currency), locale-aware separators ("45.000" in DE), "k", ranges ("–", "to", "bis"), periods in several languages (hour/hr/ph/Stunde, day, week, month/mo/pcm/Monat/mois, year/yr/pa/p.a./Jahr), size guess only when clear, yearly = hourly×2080, daily×260, weekly×52, monthly×12. Ignore amounts next to bonus, budget, revenue, tuition, sign-on. Compare the **top** of the range with the minimum, same currency only. schema.org `baseSalary` shape as the internal model.

## R5 — Place and remote

Decision: parse into {mode: remote|hybrid|onsite|unknown, places[], regions[]}. Region table (US, EU, EMEA, LATAM, APAC, Americas, Worldwide/Anywhere → countries). Part 1 matching without coordinates: same city name or a known nearby city from the search's place; same region/state within the radius only when the board already filtered by radius (LinkedIn/Indeed/ZipRecruiter results are pre-filtered) — so on-site rows are dropped only when they name a different **country**, or a different state/region and the search had no wide radius. Remote rows: kept when the region includes the search's country or is worldwide. Part 2: offline city table (GeoNames cities15000, CC BY 4.0) + distance.

## R6 — Years asked

Decision (owner): **flag, don't drop.** After opening, read "N+ years", "minimum of N years", "N–M years", number words, in a requirements section when found; ignore tool-specific years ("5 years of Python"), "18 years", company age, contract length. Show "Asks 8+ years; you have 5" on the result.

## R7 — Finding jobs without Claude (Part 2 roadmap, not built here)

Public, keyless company job feeds: Greenhouse `boards-api.greenhouse.io/v1/boards/{token}/jobs`, Lever `api.lever.co/v0/postings/{site}?mode=json` (salaryRange, workplaceType), Ashby `api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true`, SmartRecruiters, Recruitee, Workday CXS (unofficial, best effort). Company lists from saved jobs' apply links and search discovery. Wide reach: Adzuna (free key, ~19 countries, attribution required), JSearch (in use), USAJobs (US), Reed (UK), Arbeitnow (EU). LinkedIn/Indeed stay manual via Job Catcher. Dedupe: source id → canonical URL → normalized key → rapidfuzz with a location gate → SimHash.

## R8 — The bot: who does what (rewrite, 2026-11-30)

Today Claude in Chrome is both brain and hands of Scout. The bot replaces both without AI:
- **Hands**: server fetches for company feeds and job APIs; Job Catcher in the user's own signed-in browser for Indeed, ZipRecruiter and (opt-in) LinkedIn. Job Catcher already has `alarms`, `tabs` and all-site access, and readers for LinkedIn/Indeed/ZipRecruiter search pages and postings (extension/src/extract/*, 044 test bank).
- **Brain**: the rules (R3–R6) plus rule scoring using the résumé type and the existing rubric weights (skills 4, experience 2, title/level 2, recency 1, pay/place 1 — services/scout_instructions.py:43), so bot scores and Claude scores read the same.
- **Decisions stay on the server** (one tested place); the extension only reads, paces, detects checks and reports (work orders).

## R9 — Blocks and checks: pause and ask, never evade

Scraping-based open-source projects broke under anti-bot measures (JobFunnel archived 2025). Evasion (fake user agents, hidden/off-screen tabs, solving captchas) risks users' accounts and the Chrome Web Store listing. Decision: fallback order (feeds → APIs → Indeed → ZipRecruiter → LinkedIn off by default); a visible, labeled tab; steady pace with minimum waits; per-site daily limits; check pages (captcha, verify, sign-in wall, HTTP 429/"too many requests") pause that site and ask the user; resume only on the user's Continue.

## R10 — Breakage

Each site reader and each feed/API is its own module behind one interface. A reader that returns no rows on a page that has results (result count shown, or known list container present) twice in a row marks the site "not reading right", skips it, and files one bug report per site per day with the page's structure only (tags/classes, no text values). Saved-page and recorded-feed tests run in CI; the 044 test-bank approach is reused.

## R11 — Bot experience (two research passes, 2026-11-30)

Users of GitHub bots and paid tools complain most about silent breakage, setup pain, bad matches and opaque behavior (LazyApply about 2/5; Sonara shut down and lost users' data). Praised: control (Simplify), a clear "why this job" (JobRight), match quality (Otta), a "Filtered out" bin with reasons (First2Apply), never auto-applying and stale/ghost-job checks (career-ops). Agent UIs worth copying: step lists with a status per source (GitHub Actions, n8n), pausing for the user on logins and checks, triage queues. Freshness is a strength of company feeds: jobs often appear there hours before the big boards. Decision: User Story 9.

## R12 — Scraping, proxies, and how big players do it

Rotating proxies make one scraper look like many people — that is detection evasion: against LinkedIn and Indeed terms (hiQ v. LinkedIn ended against hiQ), a costly arms race (JobFunnel archived), and a risk to users' accounts and the Chrome Web Store listing. Big job sites mostly get jobs from employers' applicant systems and feeds (schema.org JobPosting, XML/API feeds, partnerships) and polite crawling of career pages within robots.txt. Decision: a "mega finder" — company job lists and official APIs on the server; boards only in the user's own browser (as Claude in Chrome does today); no proxies.

## R13 — Local companies without AI

Claude Scout's Local companies search (Google "companies that hire X near <place>", then each company's site) can be done by code: nearby businesses from open map data (OpenStreetMap via Overpass, within its usage policy, cached) filtered by field categories; a search-engine API within its terms for "companies hiring <title> near <place>"; then find the careers link on each site, detect the applicant system from links and hosts (greenhouse.io, lever.co, ashbyhq.com, myworkdayjobs.com, icims.com, smartrecruiters.com, recruitee.com…) and follow its public list, or read a plain careers page with Job Catcher's tested reader (JSON-LD first). Checked companies are remembered (the existing 7-day rule).
