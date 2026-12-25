# Plan 091: Carry scoreboard, Grok's 0.98.0 report

Input: [spec.md](spec.md). Built from the baseline on unchanged 0.98.0, six read-only diagnoses (wrong fills, carry, Use AI, panel, boxes, messages) and four research reports (competitors, ATS forms, matching architecture, test process), all run on origin/main `629886b`. **Unproven** marks a cause read from code or not reproduced. **Needs a live check** marks what this computer cannot reach.

Private evidence (git-ignored, never committed): `C:/Users/fabia/OneDrive/Documents/GitHub/job_enhancer/local-dev/eval-091/` (`runs/`, `pages/`, `wrong-fills/`, `pick091/`, `msgs/`, `msgs2/`, `research/`). Scratch repro scripts are in the session scratchpad folders `diag091/`, `useai091/`, `emptybox/` and `pick091/`.

## Technical context

- **Extension:** Chrome MV3, content scripts in `extension/src/autofill/`, worker in `extension/src/background/` and `background.entry.js`, React side panel in `extension/panel/src/`. Tests: vitest (`npm test`), Playwright on the real build (`npm run test:e2e`), question bank (`npm run score`, `npm run score:084`), carry scoreboard (`npm run score:carry`, `score:carry:pairs`).
- **App:** FastAPI in `backend/`, profile engine in `backend/app/profile/` (matcher, `answer_anywhere/`, `answer_once.py`, `write.py`), AI in `backend/app/services/` (`ai_boost.py`, `ai_answer.py`, `essay_draft.py`). Tests: `backend/.venv/Scripts/python.exe -m pytest -p no:cacheprovider -n auto`.
- **Release:** Job Catcher 0.99.0. One branch, one PR, one review plus one re-check, merge when CI is green (pre-approved 2026-12-23). Then check main's CI and Render `/health`.

## Why 090 moved carry only 48% → 52%

1. **The proof was the engine, not the chain.** `test_090_alex_repeats.py` counts a repeat as carried when the app's `/v1/profile/resolve` says fill. In the browser those fills are blocked by the gate, the choice fitter, or were never learned.
2. **Learning is broken for the most common repeats.** A pick in a Greenhouse list is never seen as the user's. A typed self-ID answer is refused by the app (422) while the panel says "Saved". A status list never offers a save.
3. **Private questions are dropped before any matching.** Pay, work rights, self-ID and age boxes are skipped on both sides, so "never sent to AI" became "never matched by rules". Self-ID alone is 31 of the 55 live misses.
4. **A known answer often cannot be placed.** One unreadable choice in a list makes the fitter give up on the whole list.
5. **Tests were unlike real use:** made-up wordings, SQLite, instant fake AI, a fresh panel per test, presses by message, no saved jobs, happy-dom in place of planned real-page checks.

The scoreboard in this branch measures the chain. US0 fixes what it still gets wrong before any product change.

## Area S: scoreboard truth (US0)

Files: `extension/test/carry/` (`run.mjs`, `server.py`, `pairs.py`, `pairs.mjs`, `lib/browser.mjs`, `lib/dom.mjs`, `lib/meanings.mjs`, `answer-key.spec.js`, `alex.json`), `extension/package.json`, `extension/MANIFEST.md`.

| # | Defect | Fix |
|---|---|---|
| S1 | "Filled right" comes from the session value (`run.mjs` ~265, ~298); the page is only checked for non-empty | Judge the page value against the answer key; claim and page differ → WRONG |
| S2 | One question counted twice (Vertin) | Key rows by page + question + control |
| S3 | `unjudged_fill` never reviewed (`run.mjs` ~287) | `unjudged.txt` with screenshots; "0 wrong" needs 0 unreviewed |
| S4 | `pairs.py` hits the 30-a-minute limit: only 30 of 995 resolve calls succeeded; empty account | `app.api.v1.profile._limiter.reset()` before each call; raise on non-200; account with a profile |
| S5 | Job question always answered "None of these" | Rotate the three ways; count pickers before and after |
| S6 | SQLite, stand-in sign-in | `--stack=local`: local Postgres, real sign-in, refusal for a non-local database host |
| S7 | Panel facts not scored | Source named, card integrity, Review rows per page, dead ends, seconds to Done |
| S8 | Unseen set contaminated | Exclusion check script; U1 retired; U2 frozen and baselined; U3 for Prove; totals-only output for unseen |
| S9 | Single runs, no ranges | 95% range on every line; three runs for Prove |
| S10 | No AI measurement | Delay track through a local proxy; real-key check script (made-up data, key never printed, never in CI) |
| S11 | No fast per-family number | `score:carry:corpus` over the private corpus, tune and held-out halves |
| S12 | A cleanup killed other runs' browsers | Close only own process ids |

**Baselines to record here once S1–S8 land (unchanged 0.98.0):** live report / more / unseen-U2 in `--stack=local`, pairs (expected about 60.7%), corpus tune / held-out. These replace the first baseline as the "before" numbers.

Risks:
- Judging from the page can flag a site's own reformatting (phone, date) as wrong. The answer key compares normalised values and each WRONG needs a reason line.
- Local Postgres mode needs Docker running. If the local stack is down, say so and stop; never fall back to `backend/.env`.

## Area A: no wrong fill, no wrong card (US1)

### Root causes

1. **SBT "Title" card** (server cause proven; SBT's own DOM not reachable):
   - `lexicon_087_en.json` maps "title", "position" and "role" to one concept, so "How did you hear about this position?" and a bare "Title" overlap.
   - `answer_anywhere/decide.py` `decide()`: similarity 0.694 ≥ `CARD` 0.60 makes a card; the bare-label block only runs when a route exists.
   - `answer_anywhere/__init__.py` `run_rules()` skips only `ctx.repeatable`, which `boxContext.js` sets only when the heading has a row number.
   - `session.js` `answerOnce()` sends every leftover with no section check.
2. **Vercel "LinkedIn Profile":** a real question, filled from the profile (label matches `links.linkedin` at 0.97). The value came from the old-profile import. The defects are the source line ("Profile" with no origin, no way to remove) and a proven wrong-fill path: `background/autofillCopy.js` `get()` fills from a held copy for up to `REFRESH_MS` = 60 s after the value was removed.
3. **Matcher keyword rules** (`matcher.py` `pattern_hits()`, `data/patterns_en.json`): `linkedin`, `website`, `line1`, `city`, `state`, `shift`, `clearance` rules with too few exclusions (table A in the diagnosis; SoFi and Toast live).
4. **Legacy overrules the matcher:** on `fallback`, `resolve.js` runs the bare regexes in `classify/profileKeys.js` (253–310) with none of the matcher's exclusions (table B; SoFi live).
5. **Section guard depends on heading detection** (`classify/jobHistory.js` `classifySections()`).
6. **Text-only keys claim Yes/No boxes:** bare `suite` in the `address_line2` rule (`profileKeys.js` 306); "one weekend per month" → `start_date_month`.
7. **Saved text offered across companies:** `need.saved` on cover-letter and essay rows (engine function not traced: **unproven**).
8. **Invented dates:** `classify/jobHistory.js` 180 (`YYYY-01-01`) and `eduValues` 236 (Sep 1 / Jun 1); year keys into a masked `MM/YYYY` box gave "02/1920" once live.

### Fixes

| # | Fix | Files |
|---|---|---|
| A1 | `decide()`: `b.bare` and no route → none (fold into the block at ~243) | `backend/app/profile/answer_anywhere/decide.py` |
| A2 | `vetoes()`: one-sided how-heard; one-sided office-days | same |
| A3 | `answerOnce()` skips boxes placed in a job, education or reference entry; `boxContext()` sets `repeatable` from `REPEAT_WORDS` without a number or from résumé-block neighbours; the same neighbour test in `run_rules()` | `extension/src/autofill/session.js`, `boxContext.js`, `backend/app/profile/answer_anywhere/__init__.py` |
| A4 | One owner guard: `matcher.py` `_one()` on all non-exact layers; `notMine(field)` before any legacy fill of a personal key | `backend/app/profile/matcher.py`, `extension/src/autofill/resolve.js`, new pure `classify/notMine.js` |
| A5 | Matcher on + `fallback` → legacy fills only exact whole-label or autocomplete-token matches; a keyword hit becomes a card | `extension/src/autofill/resolve.js`, `classify/profileKeys.js` (no deletion) |
| A6 | `shift`, `relocate`, `clearance`, `minor` strict with a token limit; place-bound and compound checks on matcher and legacy paths | `backend/app/profile/data/patterns_en.json`, `matcher.py`, `resolve.js` |
| A7 | `get()` awaits the cheap version check when the copy is older than ~10 s (cap ~1.5 s); the app's profile save tells the extension to drop its copy | `extension/src/background/autofillCopy.js`, `background.entry.js`, `frontend` profile save hook |
| A8 | Free-text-only keys never claim a Yes/No box; `\bsuite\b` only in an address context | `extension/src/autofill/classify/profileKeys.js` |
| A9 | No `need.saved` on cover-letter or essay rows; pair vetoes for entry boxes, company-specific location, travel and time zone | `session.js` (trace first), `decide.py`, `panel/src/lib/quickCards.ts` |
| A10 | Date parts the résumé lacks become a card (Area H) | `classify/jobHistory.js`, `session.js` |
| A11 | Find why a written box was missing from the session list on Vertin (**unproven**) | `session.js` |

Risks:
- A1 and A2 could drop real carries on short labels. Exact and catalog routes are untouched; the pairs track must not lose a same-meaning pair that carried before.
- A5 will turn some legacy fills into cards. That lowers "filled" and never "carried"; `npm run score` and `score:084` must stay at 0 wrong and may not lose right answers on items the matcher already owns.
- A7 adds up to 1.5 s to a press when the copy is stale. Only when stale.

## Area B: what you answer is kept (US2)

### Root causes (all proven live unless marked)

- **R1, drawn-list picks:** react-select keeps the choice in a sibling `.select__single-value`; the `input[role=combobox]` stays `""`. `widgets.js` `shownValue` only knows another layout, so `autofill.entry.js` `reallyChanged` never marks the box; `session.js` `matcherBoxes` needs `userEdited`; `matcherOwns()` turns off the legacy `typedAnswers` path.
- **R2, self-ID:** `write.py` `coerce` (`self_id`) raises `BadValue` unless the value is `{on, choices}`; `profile/save.js` `savesFor` sends a string; `background/profileSaves.js` `verdictOf` drops the 422; `Apply.tsx` `Learned.saveProfile` shows success from the legacy save.
- **R3, status lists:** no matcher rule to `auth.status`; `save.js` `noticeFrom` drops a typed answer on an unnamed personal box.
- **Wording-tied saves:** `write.settled_field` refuses sensitive fields outside the four in `SETTLE_SENSITIVE`, so 89 of 170 missed pairs were saved under their own wording.
- **How-heard saved twice:** the skip is `unknown`, so a typed how-heard answer becomes a custom question beside `app.how_heard`.
- **No company with a wording:** `answer_anywhere/__init__.read_past` reads every past wording with company `""`.

### Fixes

| # | Fix | Files |
|---|---|---|
| B1 | `shownValue` reads the shown choice for any `input[role=combobox]` whose own value is empty; `matcherBoxes` uses `userMade(field, now)` | `extension/src/autofill/widgets.js`, `autofill.entry.js`, `session.js` |
| B2 | `coerce` accepts a string or list for `self_id` from the user's own tap → `{on: true, choices: [...]}`; the card shows the career save's real result; a BAD_VALUE queue entry is reported | `backend/app/profile/write.py`, `extension/src/autofill/profile/save.js`, `background/profileSaves.js`, `panel/src/views/Apply.tsx` |
| B3 | Matcher rule to `auth.status`; `noticeFrom` turns a typed personal answer on an unnamed box into "Save for next time?"; fill later only on the same option label | `backend/app/profile/matcher.py` + `data/patterns_en.json`, `save.js`, panel card |
| B4 | `SETTLE_SENSITIVE` widened to everywhere-fields: the user's own answer lands on its catalog field, unconfirmed until the tap; `carry_guard` passes both sides; value must fit the field's choices | `backend/app/profile/write.py` (`settled_field`, `save_form_answers`), `save.js` |
| B5 | A how-heard box always teaches `app.how_heard` | `save.js`, `write.py` |
| B6 | Option alias table: meaning → page choice texts the user picked (additive migration) | new Alembic revision, `backend/app/profile/store.py`, `classify/optionMatch.js` |
| B7 | Company kept with each saved wording (additive column); stop reading "Use" or "DoD" as names | new Alembic revision, `store.upsert_wording`, `answer_anywhere/__init__.read_past`, `answer_once_guard.py` |
| B8 | A month or start year typed for a résumé entry is kept on the entry; years kept per subject | `session.js`, `classify/years.js`, résumé-reading store (additive) |

Risks:
- B4 is a wider write path for sensitive data. It is the user's own answer only, unconfirmed until tapped, never sent to AI, with the off switch (FR-1005). The AI-payload test must show none of these fields.
- B1 could learn a default the site set. Only a trusted press on that list counts, and Job Catcher's own writes are excluded.
- Migrations are additive (two new nullable columns or tables); no row is rewritten.

## Area C: what is kept comes back (US3)

### Root causes

- **R4, how-heard gate:** `classify/precedence.js` `gate` blocks a how-heard decision without `heard: true`; `profile/values.js` `profileDecision` never sets it; `profile/resolveClient.js` `decide` returns the skip without calling `resolve.js` `heardAnswer`. In `decide.py` the catalog route needs equal topics, and "position" adds a `title` topic.
- **R5, choice fitter:** `classify/optionMatch.js` `mapByMeaning` (`DECLINES`, `GENDER`, `VETERAN`, `ETHNICITY`) leaves the whole list when one choice is unreadable.
- **Private boxes never compared:** `answer_once._page` marks `box_private` boxes `none/private` before `_engine`; `session.js` `answerOnce` drops them again.
- **R6, years:** `resolve.js` `yearsAnswer` only when the subject is empty; number words and singular "year" unread; garbled note.
- **R7, office days:** `decide.py` `vetoes` drops on number, verb and name; `resolve.js` `sameMeaningOffer` needs equal digits; `learnMeaning.js` `numbersIn` ignores words; the newest match wins, not the best; `answers.js` `isPlaceBound` misses "from <company>'s <city> office".
- **Four site-independent wording patterns** (research corpus, 4,184 rows, 141 companies): work rights with the country unnamed (68 rows, 61 unanswered), office days as a yes/no (50, 48), "N+ years of X" as a yes/no (21, 21), "how many years of X" (15, 15).
- **Relocation on Ashby buttons, the Turner pay tap, Tibber's text box:** not diagnosed (**unproven**).

### Fixes

| # | Fix | Files |
|---|---|---|
| C1 | `decide` sends `app.how_heard` matches to `heardAnswer`; two how-heard wordings always card; a source taxonomy (company website / careers page, job board, LinkedIn, referral, recruiter, event, social, search, other); no fit → the page's choices as taps, remembered per site; tick-list and text drivers | `profile/resolveClient.js`, `resolve.js`, `classify/precedence.js`, `decide.py`, `widgets.js` |
| C2 | Fitter v2: accept the one same-meaning choice unless an unread sibling shares its key word; wider decline, gender, veteran, race and disability vocabulary; aliases from B6 | `classify/optionMatch.js` |
| C3 | Private boxes go through the rules engine and are excluded from phase 2 (AI) only; a sensitive match is at most a card unless it is the exact field with a fitted choice | `backend/app/profile/answer_once.py` (`_page`, `_engine`), `session.js` `answerOnce` skip list |
| C4 | Slots on `Reading` for the top families: jurisdiction, day count and place, year threshold and subject, pay period and currency, company. Same slots fill; a differing slot cards with the reason | `backend/app/profile/answer_anywhere/read.py`, `decide.py`, `data/lexicon_087_en.json` (additive) |
| C5 | Work rights: "the job's country"; status lists by exact or learned choice, else a card of the surviving choice | `matcher.py`, `resolve.js`, `classify/optionMatch.js` |
| C6 | Years: number words, singular "year", per-subject numbers and threshold bounds; fills only for a settled same subject; fixed note via `withoutThreshold` | `classify/years.js`, `resolve.js`, `decide.py` |
| C7 | Office days: number, verb and place become reasons on a card; `numbersIn` reads one to nine; rank candidates; `isPlaceBound` gains the possessive-office form (stored rows are not rewritten) | `decide.py`, `resolve.js`, `classify/learnMeaning.js`, `classify/answers.js`, `panel/src/lib/quickCards.ts` |
| C8 | Label reading: `<legend>` for radio groups; camelCase and snake_case key labels split; "mark all that apply" groups | `extension/src/autofill/scan.js` |
| C9 | Fixed tables: state name ↔ code, countries, education ladder with ties as cards | new pure `classify/fixedLists.js`, `classify/degree.js` |
| C10 | Card tap integrity: reproduce each of the 3 failing taps, fix the write, and on failure show the reason and one next step | `widgets.js`, `session.js`, `panel/src/views/QuickCards.tsx` |
| C11 | Relocation on button pairs: reproduce on Socure, fix by control behaviour | `widgets.js` / `resolve.js` after diagnosis |
| C12 | Through-the-extension e2e on made-up copies of every missed wording | `extension/e2e/carry-091.spec.js`, fixtures with made-up values |

Risks:
- C3 added 12 near-miss wrong cards offline (37 → 49 before guards). It lands only after Area A, and stays on only if the pairs track is at 0 wrong; otherwise the failing family is turned back off and reported.
- C2 widens matching on sensitive lists. The rule stays "exactly one choice with the identical meaning", with a must-not-match twin per real list.
- C4 is additive. Phrase patterns stay; a slot only blocks or explains, and a new fill route must show 0 wrong on the pairs negatives before it may fill (route gating, below).

**Route gating:** every fill and card records its route. A route may fill only after 0 wrong on the not-the-same pairs (about 570) and on the held-out corpus half; until then it is a card.

## Area D: sources (US4)

Root causes: `profile/resolveClient.js` `matchOrigin` names a site only for the user's own layer with source `you`/`form` and a different host in `sites_seen`; `autofill.entry.js` passes `site: location.hostname`; `panel/src/lib/sources.ts` `chipFor` has no "Profile, from…" wording; legacy fills carry no site; `api/v1/answer_once.py` `verdict` and `background.entry.js` (~1142) cut the company off the site; the card prints `On ${card.site}` with the raw host or `source_detail`.

| # | Fix | Files |
|---|---|---|
| D1 | `siteName(site, company)` on `hosts.js` `APPLICANT_HOSTS`; used by cards, chips and Review | new pure `extension/src/autofill/siteName.js`, `answerOnce.js` `cardText`, `panel/src/lib/sources.ts` |
| D2 | Keep the company part when storing a site (B7); pass `siteOf(url)` instead of the host | `autofill.entry.js`, `background.entry.js`, `backend/app/api/v1/answer_once.py` |
| D3 | Every fill gets an origin; `source_detail` carried through the bundle and mapped to plain words; never shown raw | `backend/app/profile/read.py` / matcher response, `resolveClient.js`, `sources.ts`, `panel/src/views/Review.tsx` |
| D4 | "Not mine: remove" on link values filled from the profile | `Review.tsx`, `Apply.tsx`, `background.entry.js` |

## Area E: Use AI (US5)

Root causes: the first default model never answers (12 of 12 timeouts) and the second thinks for 13–47 s against limits of 12 s and 40 s; a reply with no `status` shows nothing (`UseAi.tsx` `ask`, `EssayDraft.tsx` `write`; `chrome.ts` `send` returns `{ok:false, timedOut:true}` or `null`); the request lives in the row and any remount drops it; no wait line after the résumé tap; timeouts use the day's allowance; `essay_draft.write` can take 84 s against the extension's 45 s.

| # | Fix | Files |
|---|---|---|
| E1 | `post_chat` sends `chat_template_kwargs: {"enable_thinking": false}` for `ai_answer`, `essay`, `history_help`; a 400/422 retries without it | `backend/app/services/ai_boost.py` |
| E2 | Default list: `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, then `qwen/qwen4-35b-a3b`; the never-answering model dropped | `backend/app/config.py` |
| E3 | `models_to_try`: when all are marked slow, the last one that answered goes first | `ai_boost.py` |
| E4 | Deadlines: Use AI 8 s / 15 s; essay 15 s / 20 s shared by both tries; extension 25 s around the whole handler including `aiJobFor`; panel 30 s | `ai_answer.py`, `essay_draft.py`, `background/aiAnswer.js`, `essayDraft.js`, `background.entry.js`, `panel/src/lib/chrome.ts` |
| E5 | Unknown reply → `{status:"ai_failed", why}` with Try again | `UseAi.tsx`, `EssayDraft.tsx` (`HistoryHelp` too) |
| E6 | In-flight request and result kept in a module store keyed by tab and box | new `panel/src/lib/aiWait.ts`, `Apply.tsx` |
| E7 | Wait line in every busy state | `UseAi.tsx`, `EssayDraft.tsx` |
| E8 | Refund timeouts; one cap number; limit message with a next step | `ai_boost.py`, `essay_draft.py`, `allowance.py`, panel |
| E9 | Skip the résumé tap for the usual résumé; "one line, about 10 words" for short boxes | `UseAi.tsx`, `ai_answer.py` prompt |

Measured with the real key on made-up wordings: with thinking off the same model answered 12 of 12 direct calls in 1.3–3.8 s, and 8 of 8 through the real app path in 1.4–2.9 s. Draft quality with thinking off is **unproven** until the real-key check reads the drafts.

Risks: shorter deadlines could cut a slow-but-good draft; the message always offers Try again and a timeout is free. A fast third model (`nemotron-3.5-lightning`) failed the strict JSON parse and is not added.

## Area F: one job question (US6)

Root causes: 090 added `JobPick` in the fill card and left 053's `WhichJob` rendering on its own (`panel/src/views/ThisPage.tsx` `askJob` ~71 never looks at the work choice); `JobPick.tsx` `confirmPick` sends only `confirmWorkChoice`; `WhichJob.usual()` sends only `chooseResume`; a third `JobPick` sits in `Apply.tsx` `NeedRow` (~1709); `JobPick` trusts React state only (`disabled={!pick}`), with no DOM fallback; `WorkChoice.tsx` `useWorkChoice` reloads on four keys only.

| # | Fix | Files |
|---|---|---|
| F1 | Render `WhichJob` only when the work switch is off; lift `useWorkChoice` to `ThisPage` as the one source | `panel/src/views/ThisPage.tsx`, `WorkChoice.tsx` |
| F2 | `JobPick` as tap rows (likely jobs, "Another job…", "My usual résumé"); if a list remains, read its own value by ref at press time and sync on pointerup, keyup and blur; never disabled on state alone | `panel/src/views/JobPick.tsx` |
| F3 | `usual()` also sends `confirmWorkChoice(null)` | `ThisPage.tsx` |
| F4 | `NeedRow`: "Pick the job above" + Show me while the top card is asking | `Apply.tsx` |
| F5 | `useWorkChoice` reloads on `je_saved_cache`, `je_page_confirm`, `je_not_this`, `je_confirm_tab:<tab>` and `sessionChanged`, or on `match?.id` | `WorkChoice.tsx` |
| F6 | No "Press Autofill to try anyway" while the pick is the only button | `Apply.tsx` |

Risk: tap rows change a control testers know. The row labels keep the same words as the list.

## Area G: review, applied, speed (US7)

| # | Root cause | Fix | Files |
|---|---|---|---|
| G1 | `background/reviewLog.js` `keyFor` keys by `job:<id>` else `host:<hostname>`; `note()` starts fresh only on a key change or 2 h idle | Store `site` (`siteOf(url)`) and `posting` (`postingLevelId(url)`); start fresh on another posting, or another site with no job key (same test as `workChoice.js` `endsOn`); `forTab(tabId)` returns null for another page's record; no-job key = site + posting; teach `hosts.js` `postingKey` the SmartRecruiters oneclick shape, Recruitee falls back to site + leading path | `extension/src/background/reviewLog.js`, `background.entry.js` (`reviewBoxes`, `reviewGet`), `extension/src/autofill/hosts.js` |
| G2 | The fill awaits `answerOnce` (5 s), `mapCards` (`fillMap.js` 25 s; app 20 s) and `assist` (13 s) before `status({phase:"done"})`; the old line stays up | Done after the rules and answer-once; `mapCards` and `assist` run as later passes with a quiet line and their own short re-check; a `timeout` skips that host for ~10 min | `extension/src/autofill.entry.js`, `session.js`, `background/fillMap.js`, `Apply.tsx` `StatusLine` |
| G3 | The badge shows whenever the matched saved job has `applied_at` (`Apply.tsx` ~595); how Alex's job got it is **unproven** | "Marked applied <date> (<how>) · Undo"; the mark-applied button is secondary until a fill or a Submit is seen | `Apply.tsx`, `backend` job read (how and when, read-only fields) |

## Area H: boxes (US8)

| # | Problem | Cause | Fix | Files | Proof state |
|---|---|---|---|---|---|
| H1 | Anova State | `widgets.js` `pointerClick` (~117) clicks with `detail: 0`; BambooHR opens only on `detail >= 1` | `{ button: 0, detail: 1 }` | `widgets.js` | fix proven live |
| H2 | Anova State with typing allowed | `visibleOptions` (~1912) counts rows still `visibility: hidden`; the page scrolls and the trusted click misses | Skip hidden rows | `widgets.js` | fix proven live |
| H3 | Anova Highest Education | `classify/degree.js` `DEGREE_WORDS` lacks "college" | Add "college", "university" | `degree.js` | fix proven live |
| H4 | Wrong message | `no_option` when no choice was ever read | "Couldn't open this list. Pick it on the page." | `session.js`, `Apply.tsx` | — |
| H5 | Kravet / Workable phone | `ownSuggestions` (~1104) takes the country picker's empty listbox as the phone's | Null for tel, email, url, number; ignore a listbox another control owns | `widgets.js` | fix proven live (Kravet, LifeMD) |
| H6 | Breezy school start date | `session.js` ~320 `not_on_resume`, dropped by `QUIET_OPTIONAL` (~448, ~1541) | List the row when other parts of the entry were filled; save the typed date on the entry | `session.js` | not built |
| H7 | Workable dates | Masked `MM/YYYY`; scripted value refused; year keys mangled | Format guard; month card; pick through the calendar (`[role=option][aria-label="Choose <Month> <Year>"]`) | `widgets.js`, `classify/jobHistory.js`, `session.js` | calendar pick proven live for one month; year stepping not exercised |
| H8 | Workable freeze | Two calendar dialogs left open (reading **unproven**) | Escape and restore after a failed write; one date dialog at a time | `widgets.js` | freeze seen 3 of 3 |
| H9 | Workable entry drafts | `sections/generic.js` ~243, ~259 | One line with the count and [Fill next job] | `sections/generic.js`, `Apply.tsx` | — |
| H10 | SmartRecruiters City | `suggestBoxOf` (~943) and `optionScopes` (~1893) look only in the input's own root and `document` | Resolve `aria-controls` / `aria-owns` up each host's root | `widgets.js` | needs a live check |
| H11 | SmartRecruiters sections | `scan.js` `sectionHeading` (~1374) stops at a shadow boundary; `HEADING` (~1357) misses `[data-test*="section-title"]` | Climb through `getRootNode().host`; accept custom title elements; find Add buttons through shadow roots | `scan.js` | needs a live check |

Risks: `detail: 1` changes every scripted click; the full e2e suite and the bank must stay green. The calendar path is tried only where the box shows a mask and a calendar opens; otherwise the month card.

## Area I: messages (US9)

One pure `needSays(need)` in `panel/src/lib/` returns the line and the one main button for a row. `Apply.tsx` `NeedRow` renders only that. The engine sends cause codes and values, not sentences: `payDecision` returns a cause plus amounts; `sectionDecision` gains `current_end`; `no_option` carries the tried value or downgrades to `unknown`; attaching `once` or `hint` clears the old `reason` and `note` (`session.js` `answerOnce` ~2141, `onceAiCards` ~2163).

### Message table

| # | Now | New line | Button |
|---|---|---|---|
| 1 | "Your saved pay doesn't fit this job · Required, still empty / This job's pay isn't known here. Your saved pay is $75,000 a year: yours to fill." | Pay flow below | Use $75,000 a year |
| 2 | "Not on your résumé: answer once. / Your current job: this site has no "Present", so its end date is yours to fill." | Site put a date: "You still work here, but the site put <date> as the end." Box empty: no row | Clear it |
| 3 | "New question… / Where you found this job isn't known here: yours to pick." above a past-answer card | With a card: "You said 'LinkedIn' on Lever (Dec 16). Same here?" No card: "Where did you find this job? Pick one." | Use 'LinkedIn' / the taps |
| 4 | "…this is your profile's usual answer. Check it fits." / "From an earlier application? … check it." | "Your usual answer. Change it if you found this job somewhere else." / "Left from an earlier draft. Still right?" | Show me |
| 5 | "On jobs.lever.co (…)" | "<Company> (Lever)" or "Lever" | — |
| 6 | "Job Catcher couldn't place them on this page…" | Only when nothing was placed: "Your jobs and schools didn't go in here." | Try with AI / Show me |
| 7 | "Press the site's Add button once per entry, then Fill again / This site takes one job at a time…" | "Job 1 of 2 is in. Press Update on the page, then Fill next job." | Fill next job |
| 8 | "This box didn't take the answer. Pick it on the page." on dates, beside "2 boxes need Job Catcher to type like you…" | Row: "This date box only takes real typing." Card names its boxes | Type it for me |
| 9 | "No suggestion matched it on the site: check this one." on a phone | Nothing (Filled). Real search box: "Typed in, but the site showed no match. Check it." | Show me |
| 10 | "None of its choices matched · Required, still empty" then Yes / No | Named answer: "Your answer '<x>' isn't in this list. Pick one." Else "New question: answer once, it's kept." | the taps |
| 11 | "Current State / None of its choices matched" with "Select an option..." as a tap | "Your state isn't in this list. Pick one." | the taps |
| 12 | "None of the choices matched your saved answer" twice | "Your answer 'Male' isn't in this list. Pick one." | the taps |
| 13 | "This box didn't take the answer. Pick it on the page." then taps | "Your answer didn't stick. Tap it again:" | the taps |
| 14 | "Which of your answers fits? / Choices: YES · NO" on a private row | "Private question: you answer it on the page." | Show me |
| 15 | "Done. Check the page, then submit it yourself." with required boxes empty | "Filled 4. 7 required questions left: answer them below." | the deck |
| 16 | "Save the job below so it's tracked." | Removed | — |
| 17 | "Your résumé shows 5 years of work in all. How many with … is yours to say." | "How many years of this? Your résumé shows 5 in all." | Use 5 (a tap) |
| 18 | "Undo can't clear this choice…" on every list row | Only after a failed Undo: "Couldn't undo. Change it on the page." | Show me |
| 19 | Focus card "Not known yet. Type the answer:" over a row that already exists | Hidden | — |
| 20 | "Not chosen yet: one page at a time until you pick." / "5 boxes need you first." | "Answer the 5 questions above first." | — |
| 21 | "file-input · Required, still empty" | "Résumé upload: didn't attach." | Attach it |
| 22 | "Which job is this for?" [Write it] while the panel says "Filling for your usual résumé" | "Write it from your usual résumé?" (or no question, FR-507) | Write it |
| 23 | "Tracked as applied" | "Marked applied on <date>." | Undo |
| 24 | Nothing, for an empty school start date | "Your résumé gives no start date for this school." | Answer once |

### Pay flow

The yearly amount is the profile's. The hourly amount is that divided by 2,080, shown only as a tap.

| Case | Line | Buttons |
|---|---|---|
| Job's pay not known | "Your saved pay: $75,000 a year (about $36.06 an hour)." | [Use $75,000 a year] main, [Use $36.06 an hour], ⋯ Type another |
| Asks by the hour | "It asks by the hour. Your saved pay is about $36.06 an hour." | hourly tap main |
| Wording covers both | same line | two equal taps |
| Job pays outside your range | "This job pays $28–$38 an hour. Yours is about $36.06 an hour ($75,000 a year)." | same taps |
| Other currency | "It asks in CAD. Your saved pay is in US dollars." | Answer |
| No pay saved | "Answer once: saved to your profile." | Answer |
| Other money questions | "About pay: you answer this one." | Answer |

A period list beside the box (Turner: Hourly / Weekly / Monthly / Yearly) is set to match the tapped amount. After the tap: "In."

Files: `extension/src/autofill/classify/pay.js`, `classify/precedence.js`, `profile/values.js`, `session.js`, `resolve.js`, `sections/generic.js`, `panel/src/lib/needSays.ts` (new), `panel/src/lib/quickCards.ts`, `panel/src/lib/choices.ts`, `panel/src/views/Apply.tsx`, `QuickCards.tsx`, `Typing.tsx`, `StepMode.tsx`, `panel/src/components/UseAi.tsx`.

## Research: what is built tonight and what waits

| Recommendation (source) | Tonight? | Where / why |
|---|---|---|
| Fix the scoreboard before trusting it: judge from the page, no double count, review unjudged fills, real picker use, one panel, local Postgres, real sign-in (process C1–C8) | **Built** | Area S |
| Clean, rotating unseen sets checked by script (process B11, D) | **Built** | S8 |
| Three runs and 95% ranges (process E) | **Built for the Prove run**; single runs between rounds | A full live run is about 35 minutes; three per round would use the night |
| At least 150 judged repeats per group (process E) | **Deferred** | Needs about 40 sites per group. Tonight: total ≥ 150 and each group's range is printed, so nobody reads a small group as exact |
| AI delay pass 5 / 20 / 35 / 60 s (process D) | **Built** | S10 |
| Lifecycle pass: extension reload with tabs open, 60 s idle before a press (process D) | **Built**, one pass in Prove | Chrome restart mid-application **deferred**: no proven bug behind it |
| Save the user's own answer on its catalog field, sensitive included (matching 1) | **Built** | B4; measured +10.2 points offline, 0 new wrong fills |
| Rules engine sees private boxes, AI does not (matching 2) | **Built**, gated on 0 wrong cards | C3 |
| Question frame with typed slots (matching 3) | **Built for the top families** (work rights, office days, years, pay, how-heard) | C4. Replacing all phrase patterns and adding new catalog fields (pronouns, orientation, visa status) **deferred**: not in Grok's misses, and a catalog change needs its own review |
| Option fitter v2, how-heard taxonomy, learned option aliases (matching 4; competitors 5; ATS 3) | **Built** | C1, C2, B6 |
| Typed answers with comparison: years per subject, pay period, office days (matching 5; ATS 1; competitors 4) | **Built**, cards first | C5–C7, Area I pay flow |
| Company kept with each wording (matching 6) | **Built** | B7 |
| No dead ends: a read question that cannot be written becomes a one-tap card (matching 7; competitors 7) | **Built** | C10, Area I |
| No score-only cards on bare labels; type and scope gates (matching 8; competitors 2; ATS 2) | **Built** | A1–A4, G1 |
| Route tags and route gating (matching 9) | **Built in the scoreboard and pairs track** | Product-side fill telemetry per route **deferred**: needs a schema and a privacy pass |
| Label reading: legend, key-style labels (ATS 4) | **Built** | C8 |
| Widget drivers by behaviour (ATS 6) | **Built** for the five proven cases (button list, hidden rows, phone, masked date, shadow lookups) | Area H. Others when a page proves the need |
| Offline corpus scoreboard on public schemas, tune and held-out (competitors 8; ATS 7) | **Built**, private | S11 |
| Read the form from the ATS's public API inside the product (competitors 3; ATS 5) | **Deferred** | A new network path from the extension to third-party APIs needs host permissions and a privacy decision by the owner. The company name comes from the page instead (D1–D2) |
| Save on leaving the field and on page exit, "Saved for next time · Undo" (competitors 6) | **Partly built** | Non-private answers are already saved at once; tonight adds the missing prompts (B1–B3). Silent auto-save of private answers **deferred**: a private answer is saved on the user's tap |
| Check each box right after writing it (competitors 7) | **Built as** Done-after-rules | G2 |
| Local embeddings that only propose cards (competitors 9) | **Deferred** | Not needed for the listed misses; adds bundle size; similarity may never fill |
| Per-ATS adapters on stable keys (competitors 2) | **Deferred** | The owner's rule is general rules over site code; adapters help seen sites only |

## Live test protocol

Every scoring round, and the final Prove run:

- **Build and stack:** the real built extension (`npm run build`) through `extension/e2e/support/launch.js` `launchExtension` with `apiUrl: http://127.0.0.1:8000`, headed Chrome, local Postgres backend, real sign-in (`ext.bg({type:"login"})`, `local-dev/LOCAL_LOGIN.txt` read at run time, never printed). One tab and one panel for the whole run.
- **Safety:** `context.route` blocks every non-local POST, PUT, PATCH and DELETE. Never Submit or Apply-submit, never create an account, never tick an agree box, never solve a puzzle. A site behind a puzzle or sign-in is skipped and named.
- **Applicant:** made-up, Alex-shaped: non-admin, made before 088 and moved by `migrate.apply_pending`, then edited in the app; 3 made-up saved jobs with their own résumés; old kept answers. Plus one brand-new account with only a résumé (Prove run).
- **Per site, as a person:**
  1. Curl the posting first; skip closed ones and say so.
  2. Open it, press Apply, answer the job question (rotating the three ways).
  3. Press "Fill this page". Screenshot the panel at each step.
  4. Read every box from the page. Tap every right card and read the box back.
  5. Type or pick the remaining repeats with real mouse and keys. Tap "Save for next time".
  6. Open Review: every row's source, and that every row belongs to this page.
  7. Go to the previous site's tab and back: nothing leaked.
- **Groups:** report (Grok's 13, with named stand-ins), more (tuning allowed), unseen (U2 during the night, U3 fresh for Prove). Unseen is never taught on, diagnosed on or tuned against.
- **Judge the screenshots** as a first-time user: is it clear, is there one obvious button, any dead end?
- **Not measured, said so:** SmartRecruiters and Pinpoint behind their walls, Workday, Indeed, ZipRecruiter, iCIMS, parsed uploads, branded Chrome.

Commands (from `extension/`, with `CARRY_PRIVATE`, `CARRY_PYTHON`, `CARRY_PAIRS` set as in the baseline notes):

```
npm run score:carry -- --stack=local --out=$CARRY_PRIVATE/runs/<name>            # live, about 35 min for the full list
npm run score:carry -- --stack=local --only="Chime|Gusto" --out=...              # a narrowed check
node test/carry/run.mjs --rejudge=$CARRY_PRIVATE/runs/<name>                     # judge again, seconds
npm run score:carry -- --recorded=$CARRY_PRIVATE/pages --sites=$CARRY_PRIVATE/sites-recorded.json --out=...
npm run score:carry:pairs                                                        # 28 s
npm run score:carry:corpus                                                       # new, under a minute
npm run score && npm run score:084                                               # question bank, 0 wrong
```

### Round table (filled in as the work goes)

| Round | Build | Report | More | Unseen | Wrong | Pairs carry / wrong | Notes |
|---|---|---|---|---|---|---|---|
| First baseline | 0.98.0 | 56.7% of 60 | 75.0% of 36 | 71.8% of 71 (U1) | 0 | 51.7% / 37 | SQLite, judged from the claim; pairs figure faulty |
| R0 (pairs only) | 0.98.0 | not run | not run | not run | | 62.1% of 441 / 37 wrong cards | pairs track fixed (limiter, refused calls, an account with a profile); the live "before" stays the first baseline row |
| R1 (2026-12-24) | 0.99.0 | 78.0% of 59 | 83.3% of 36 | 82.9% of 70 (U1) | 0 | 72.3% of 441 (95% range 68.0 to 76.3) / 0 wrong | one live run, 45 of 56 sites, all repeats 81.2% of 165 (first baseline 65.9% of 170, 1 wrong). Same harness as the first baseline: SQLite stand-in server, judged partly from the claim, and U1 is the contaminated unseen set (U2 was not picked). One card tap did not fill (Turner "Desired Salary"). |
| R2 (after C + D) | | | | | | | |
| R3 (after E–I) | | | | | | | |
| Prove ×3 | 0.99.0 | | | (U2 + U3) | | | spread, both typing modes |
| Prove (2026-12-25, after the 093 merge) | 0.99.0 | 96.6% of 59 | 94.4% of 36 | 89.1% of 265 (U2 97.0% of 66; U3+U4 85.3% of 109; fresh U5 87.8% of 90, 28 of 34 sites) | 0 | not rerun | one live run, 100 of 121 sites, all repeats 90.8% of 360 (filled 269, cards 58, missed 33). Recorded track 58% of 119, 0 wrong (saved pages have no scripts, so drawn lists do not open). Two misses are 093's nine-digit rule on a tick list whose hidden choice ids are nine digits (Gusto, Twilio "How did you hear"): reported, not loosened. After the run: two jobs on one unknown shared host no longer share a review, and "desired total compensation" wordings get the pay card (checked live on the same pages). |

## Order and delivery

1. **Area S**, then round R0. No product change before R0 and before U2 is frozen.
2. **Area A** (guards) before any recall work, so widening recall cannot add a wrong card.
3. **Area B** (learning). Then round R1 on report + more + unseen.
4. **Area C** (carry), **Area D** (sources). Round R2.
5. **Area F, G** (job question, review, speed), **Area E** (Use AI), **Area H** (boxes), **Area I** (messages). Round R3.
6. Fix what R3 still misses, biggest group first, general rules only. Then the Prove run.
7. Bump to 0.99.0, MANIFESTs, one PR, one review plus one re-check (blockers only), merge when CI is green, then main CI and Render `/health`.

Rules while building:
- See each bug fail first on the live page (or a recording where the page is closed), then show it working the same way.
- One full local suite before the PR, not after every change; narrowed scoreboard runs in between.
- A runner closes only its own browser processes.
- Stage explicit paths. Never `git stash`. No attribution lines.

## Owner actions (not code)

- Set Render `NVIDIA_MODELS` to the new default list (or leave it unset so the new default applies).
- One read of Alex's Socure job "Where it's been" (what marked it applied) and of Alex's `links.linkedin` source, to settle the two unproven items.
- FR-507 (no résumé tap for the usual résumé) is a default taken here; say if the tap should stay.
- A live look at SmartRecruiters (SBT Global) on the owner's own browser: City, Experience and Education, and that "Title" shows no card.
- Decide later: reading forms from the ATS public APIs inside the product.
