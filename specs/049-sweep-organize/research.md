# Research: Knows you, organized (049)

Two read-only audits (2026-12-01) plus a live NVIDIA check. Paths relative to `backend/app/services` unless noted.

## R1 — Gaps against the vision (evidence)

- **Master résumé unused**: `bots/engine.py:521-526` loads only the type's linked résumé; template bots create types with `resume_id: null, key_skills: []` (`frontend/src/components/bots/BotEditor.tsx:175-183`); `scout_rules/score.py:94-110` uses key skills first. **Decision**: an `about_me` service (FR-001) that every consumer reads.
- **Off-title jobs**: `title_fits` only for feeds (`bots/engine.py:630`); APIs (`:892`) and boards (`bots/work.py:157`) skip it; default rubric gives an off-title job ≈6.75 → 7 ≥ MIN_FIT 6. **Decision**: filter all sources; title 0 caps the total; unknown skills = 0.
- **Tech-only skills**: `match.SKILLS` (`match.py:19-192`) has nothing for nursing, trades, logistics, retail/food, teaching, accounting; soft skills inflate matches (`:329-340`). Used by scoring, type prefill, skill cards, builder, pieces, letters, match_job. **Decision**: per-field skill data files selected via the existing field detection (`bots/local/data/fields.json`, `fields_for()`), plus the user's own résumé terms; soft skills out of scoring.
- **No title suggestions without AI**: only Claude's broad type (`scout/broad.md`, `scout_runs.py:1384`); `get_track` blocks it for bots. `Resume.parsed_history` already has past titles and dates. **Decision**: suggestions from past titles + per-field related-title tables + level from years.
- **Setup**: place not prefilled (`BotEditor.tsx:58`); Adzuna defaults to "us", pay to USD; 8 templates, no trades/logistics/food. **Decision**: prefill from profile; templates as per-field data.
- **Rules weaker than Claude**: no license/cert check, degree/max-years unused, years per type not from dates (`scout_rules/decide.py:151-195`). **Decision**: flags + score penalty; years from `parsed_history`.
- **Learning**: only "contract" skip maps to a rule (`bots/learn.py:35`); keeps/applies teach nothing for bots. **Decision**: User Story 7.
- **Apply for me**: proposes untailored files (`apply_driver.py:94-114`); building is hidden behind Change résumé. **Decision**: build on start when the job has none.
- **Memory scattered**: ApplicationProfile, CustomAnswer, ProfileFact, TaughtField, SkillInventory, ResumeBlock, LetterBlock, parsed_history, ResumeTrack fields, bot rules, Scout instructions, skipped sites; min pay in 3 places, place in 3, skills in 4; `master_profile.profile_text` omits skills/types/years and assumes USD. **Decision**: `about_me` as the single read model; one editing place per fact under **Me**.
- **Claude boost missing**: `bot_results` has no text; no rescore/set-titles tools (`actions/find.py:85-102`). **Decision**: later (P2), tools `rescore_result`, `set_bot_titles`.

## R2 — Organization (evidence)

- Desktop nav 10 items + Admin (`frontend/src/components/layout/nav.ts:30-42`); phone My Jobs · Email · Find Jobs · Ask · More (`:47`).
- Hunting in 3 places: Scout (`/search?tab=scout`), Bots (`/bots`), Matches (`/matches`).
- Today in 3 places: `TodayCard.tsx`, `CheckInCard.tsx`, `ConfirmTray.tsx`; Getting started on 2 pages and without bots (`GettingStarted.tsx:18-24`).
- Job page: 4 apply buttons; 12 blocks above the description (`JobDetailPage.tsx:76-102`).
- Résumé pickers 6+ places; "me" data in Autofill memory, Settings, Scout→Types, panel Settings.
- Phone: folders not creatable/renamable, no bulk move (`SavedJobsBody.tsx:4`, `PhoneJobList.tsx:350`); `follow_up_days` has no control.
- Name drift listed in spec item 13; panel "Open app" goes to old `/saved`.
**Decision**: Find · My Jobs · Apply · Me + Today; phone Today · Find · Ask · Inbox · Me; panel tabs This page · My Jobs · Write · Me; glossary; page layout rule.

## R3 — Scenario tap counts today (from code)

New user to daily jobs ≈12–15 taps (three hunters, checklist doesn't point to bots); one tailored application 8–12 taps; organizing 40 jobs = 40 drags on desktop, impossible to create folders on phone. Targets in SC-002..SC-004.

## R4 — Order

1) honest scoring + about_me + field skills + all-source title filter; 2) title suggestions + setup prefill; 3) Apply for me auto-tailor; 4) organization (Find/My Jobs/Apply/Me/Today, phone nav, folders, follow-ups, glossary, layout); 5) learning; 6) Claude boost tools.

## R6 — Smart boost design (owner approved all four uses, 2026-12-01)

- **Decision — model**: primary `nvidia/nemotron-3.5-bolt-e4b` (fast, ~0.5–0.8 s, answered plainly in tests); fallback `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (~1.2 s). Reasoning-heavy models (lightning, minimax, mistral-large) need big token budgets and long waits — not for interactive helpers. Model ids in config as an ordered list, not hard-coded. **Rationale**: the old single hard-coded id silently broke on EOL (410). **Alternatives**: one big model (slower, costlier), no AI (owner wants the boost).
- **Decision — health**: the current health check only pings `/v1/models` (`admin_service.py:218`), which succeeded while the model was retired. Add a tiny daily "say OK" call per configured model; on 410/404 mark it EOL, fall to the next, and alert the owner in the bug inbox. 
- **Decision — limits**: reuse `services/allowance.py` (DAILY_KINDS, atomic per-user counters) with new kinds `boost_titles`, `boost_look`, `boost_answer`, `boost_reword`; plus an app-wide daily budget so free credits aren't drained by one user; cache results by hash of (helper, model, trimmed input) for 7 days.
- **Decision — safety**: suggestions only; answer drafts blocked for self-ID/consent/legal/salary (reuse the classifiers in Job Catcher's `classify/profileKeys.js` / backend equivalents); rewords pass a no-new-facts check (tokens for skills/tools/numbers/proper nouns must already be in the bullet or résumé); outputs parsed strictly (JSON schema) or dropped.
- **Decision — privacy**: opt-in with consent text naming NVIDIA; strip name, email, phone, address before sending; send only the needed slice (e.g. last 3 roles + skills for titles; posting summary ≤3,000 chars for a second look). Check NVIDIA API terms on data retention before launch and reflect them in the consent text.
- **Where it plugs in**: `about_me` (input), bot setup + résumé types (titles), bot engine after scoring (second look on top ≤10, stored as an extra note on the finding — never replaces the rule score or drops jobs), Apply for me / Job Catcher Needs-you (answer drafts via the backend), résumé builder sheet (reword per bullet).

## R5 — Optional AI (NVIDIA) — tested

- Key accepted (2026-12-01). The configured model `meta/llama-3.2-11b-vision-instruct` was retired 2026-11-05 (HTTP 410) — the existing AI writing path is broken until the model id changes.
- Available and answering: `nvidia/nemotron-3.5-bolt-e4b` (~0.5–0.8 s), `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (~1.2 s); `nemotron-3.5-lightning`, `minimax-m3.1-flash`, `mistral-large-4` answer but spend output on reasoning (need larger token budgets/longer waits); several listed models 404.
- Quality sample (invented nurse résumé → 8 titles, bolt-e4b, 0.8 s): mostly right, one wrong (suggested an advanced-practice role the résumé doesn't qualify for) → any use must be suggestions the user taps, never automatic.
- Candidate uses (owner deciding): titles from résumé; a second look at the top few results; answers for brand-new questions; bullet rewording. Each opt-in per person, capped, cached, silent fallback to rules.

## R7 — Field data for any job (O*NET + ESCO), 2026-12-01

- **Decision**: ship a prebuilt subset (gzipped JSON, a few MB) from **O*NET 31.0** (US, CC BY 4.0) and **ESCO v1.2.1** (EU, 28 languages, CC BY 4.0 terms via Decision 2011/833/EU). Both allow commercial use and changes with credit and a "modified" note.
  - `titles` (normalized title → occupation codes): O*NET Job Titles (54k) + Sample of Reported Titles + ESCO preferred/alternative labels (English first; other languages lazy-loaded).
  - `occupations`: code → title, Job Zone (1–5, a level hint), top related occupations; ESCO → ISCO.
  - `skills_by_occupation`: O*NET Software Skills ("hot" flagged) + top Knowledge/Skills by importance; ESCO essential skills; capped ~40 each. This replaces the tech-only `match.SKILLS` as the per-field vocabulary.
  - `licenses_by_occupation`: from CareerOneStop's downloadable Licenses/Certifications files **only after a manual terms check** (pages unreachable in research; an undated terms PDF asks for a link/icon near the data). ESCO covers some licence-like skills for the EU.
- **Title → occupation without AI**: normalize (lowercase, strip level words, location/remote tags) → exact lookup → rapidfuzz token-sort ≥ 88 among candidates sharing a key word → head-noun fallback (top 3). Level from the stripped words + Job Zone.
- **"Titles you'd be good at"**: for each past title → occupation → related occupations + their sample titles, ranked by skill overlap with the résumé, within ±1 Job Zone. (Smart boost can add AI suggestions on top.)
- **Rejected**: Lightcast Open Skills (terms bar commercial use and sublicensing); mixed-license GitHub lists.
- **Credits page wording** (required): "This app includes information from the O*NET® 31.0 Database by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA), used under the CC BY 4.0 license. [App] has modified all or some of this information. USDOL/ETA has not approved, endorsed, or tested these modifications. O*NET® is a trademark of USDOL/ETA." and "This service uses the ESCO classification of the European Commission (modified: subset and re-indexed)." Use "O*NET" only as an adjective with ®.
- **Optional later**: Canada NOC 2021 (Statistics Canada Open Licence), UK SOC 2020 (OGL).
