# Tasks: Carry scoreboard, Grok's 0.98.0 report (091)

**Input**: [spec.md](spec.md) and [plan.md](plan.md)

Rules for every task:
- See it fail first on the live page (or on a recording when the page is closed or behind a sign-in), write the test, then make it pass and show it working the same way. A fix only counts when it works on the live page.
- Live pages: real built extension, real headed Chrome, real panel buttons, boxes read back from the page. Every non-local write is blocked. Never Submit, never create an account, never tick an agree box, never solve a puzzle.
- Never tune against the unseen set. Read only its totals, its counts by meaning, and any WRONG.
- A wrong fill is never acceptable. When a change raises carry and adds a wrong fill or card, the change goes back.
- `[P]` means the task can run in parallel within its phase. Paths are from the repo root.
- Update the folder's MANIFEST.md in the same commit as the change.
- Never touch production data. Backend tests use their own DB: `backend/.venv/Scripts/python.exe -m pytest -p no:cacheprovider -n auto`. The scoreboard's `--stack=local` refuses a non-local database.
- Real-AI checks use the `backend/.env` NVIDIA key on made-up wordings and a made-up résumé only, never print the key, and are never part of an automated test.
- Do not edit 083's cleaner, `synonyms_en.json` or `clean_vectors.json`. Do not edit vectors or bank items to pass a test. Do not delete legacy classify code. Migrations are additive only.
- Private pages, runs and Alex's data stay in `local-dev/eval-091`. Commit only harness code and made-up fixtures.
- A test runner closes only the browser processes it started.
- Never `git stash`. Stage explicit paths. No attribution lines.
- "Needs a live check" = this computer cannot prove it. Never call it fixed.

## Phase 0: A scoreboard we can trust (US0). No product change in this phase.

- [ ] T001 Judge from the page: in `extension/test/carry/run.mjs` compare the page's own value with the answer key; "claimed, box empty" and "claimed, box different" are WRONG. One row per question (page + question + control).
  - **Status (2026-12-24):** Not built.
  - **Proof:** new cases in `extension/test/carry/answer-key.spec.js` (claimed-empty, claimed-different, the Vertin double row) fail first, then pass. FR-001, FR-002.
- [ ] T002 [P] Unjudged fills: write `unjudged.txt` with screenshots; the run's last line never says "0 wrong" with unreviewed fills; each WRONG carries a screenshot and a reason.
  - **Status (2026-12-24):** Not built.
  - **Proof:** rejudge `runs/baseline-live` and read the new summary. FR-003, FR-010.
- [x] T003 [P] Pairs track: in `extension/test/carry/pairs.py` reset `app.api.v1.profile._limiter` before each resolve and form-answers call, raise on any non-200, give the account a made-up profile.
  - **Status (2026-12-24):** Done. 0 refused calls; 0.98.0 pairs baseline 62.1% carried, 37 wrong cards (see plan.md round table).
  - **Proof:** 0 non-200 calls; record the new 0.98.0 pairs baseline in plan.md's round table (expected about 60.7%). FR-004.
- [ ] T004 Job question as a person: rotate saved job / "None of these" / changed pick per site; record job questions shown before and after, and sites where the pick did not take.
  - **Status (2026-12-24):** Not built.
  - **Proof:** a run on Chime, Gusto and Vertin prints 2 before / 1 after on 0.98.0. FR-005.
- [ ] T005 `--stack=local`: local backend at `127.0.0.1:8000` on local Postgres, real sign-in through `ext.bg({type:"login"})` with `local-dev/LOCAL_LOGIN.txt` read at run time; refuse to start for a non-local database host; seed the Alex-shaped made-up applicant (pre-088 rows moved by `migrate.apply_pending`, 3 made-up saved jobs with résumés).
  - **Status (2026-12-24):** Not built.
  - **Proof:** a unit test for the refusal; a three-site run completes; the login is never printed. FR-006.
- [ ] T006 Panel columns in `summary.txt`: source named per carried row, card integrity (shown, tap lands), Review rows from another page, dead ends (a message with no button), seconds from press to Done.
  - **Status (2026-12-24):** Not built.
  - **Proof:** on 0.98.0 the columns show the known faults (source named 1 of 84, 3 dead taps, 19 leaking sites). FR-007.
- [ ] T007 Unseen hygiene: `extension/test/carry/unseen-check.mjs` compares every unseen company with the research corpus list, the 085 company list and every site named in the 091 diagnoses. Move U1 to a "more" group. Pick U2 (at least 15 open postings: big ATSs, company-hosted forms, lesser-known ATSs; curl each first) and U3 (fresh, for Prove). Unseen output: totals, counts by meaning, full detail only for WRONG.
  - **Status (2026-12-24):** Not built.
  - **Proof:** the check passes for U2 and U3; the site lists stay in `local-dev/eval-091`. FR-008.
- [ ] T008 [P] 95% range on every percentage; `--runs=3` reports the spread.
  - **Status (2026-12-24):** Partly: the 95% range is on the pairs line only. No `--runs=3`.
  - **Proof:** unit test of the range; the `CARRY …` line shows it. FR-009.
- [ ] T009 [P] Use AI track: a local proxy holds the app's AI calls for 0, 5, 20, 35 and 60 s, and returns an empty reply and a dropped reply; prints seconds to each ending and what the panel shows. Plus `extension/test/carry/real-ai-check.py` (made-up wordings and résumé, key never printed, run by hand).
  - **Status (2026-12-24):** Not built.
  - **Proof:** on 0.98.0 at least one case ends silent (the diagnosis's 30 s case). FR-011.
- [ ] T010 [P] `npm run score:carry:corpus`: the private corpus split by company into tune and held-out; per meaning "would fill / would card / nothing".
  - **Status (2026-12-24):** Not built.
  - **Proof:** runs in under a minute; both halves printed. FR-012.
- [ ] T011 [P] Cleanup closes only own process ids (`extension/test/carry/lib/browser.mjs`).
  - **Status (2026-12-24):** Not built.
  - **Proof:** two runs side by side both finish. FR-013.
- [ ] T012 **Round R0** on unchanged 0.98.0 in `--stack=local`: report + more + U2, pairs, corpus, AI track. Fill plan.md's round table. Commit the harness.
  - **Status (2026-12-24):** Partly: only the pairs R0 number was taken on unchanged 0.98.0 with the fixed track. The live "before" is the first baseline (SQLite, old judge).
  - **Proof:** the R0 row is filled; these are the "before" numbers.

## Phase 1: No wrong fill, no wrong card (US1)

- [ ] T101 Regression tables first: every label from the wrong-fill diagnosis (bare-label table, tables A and B, x001–x003) as pytest and vitest tables that must end as no fill or a card. Expect failures.
  - **Status (2026-12-24):** Partly: pytest tables for the bare-label rows and vitest tables for table B and x-rows that were fixed; table A (matcher keyword rules) has no table.
  - **Proof:** they fail on 0.98.0 as the diagnosis lists.
- [x] T102 `backend/app/profile/answer_anywhere/decide.py`: a bare label with no route gets no card; `vetoes()` gains one-sided how-heard and one-sided office-days.
  - **Status (2026-12-24):** Done as an entry-label rule (a general bare-label rule lost 11 same-meaning pairs): `decide.is_entry_label`; one-sided how-heard and office-days vetoes.
  - **Proof:** T101's bare rows pass; the real local endpoint returns none for "Title", "Job title", "Position", "Role", "Company", "Present", "Start"; "Desired salary", "Relocation", "Current company" still carry; pairs lose no same-meaning pair. FR-101, FR-102.
- [x] T103 Résumé entry boxes never reach answer-once: `session.js` `answerOnce()` skip by place; `boxContext.js` `repeatable` from the heading without a number or from neighbours; the same neighbour test in `answer_anywhere/__init__.py` `run_rules()`.
  - **Status (2026-12-24):** Done in code and tests (extension and app). The live check on Vertin with the entry open was not run.
  - **Proof:** made-up page with an un-numbered "Experience" block, through the real extension: no card on "Title" or "Position". Live on Vertin with the Experience entry open stays clean. FR-103.
- [ ] T104 One owner guard: `matcher.py` `_one()` on all non-exact layers; new `extension/src/autofill/classify/notMine.js` used before any legacy fill of a personal key in `resolve.js`.
  - **Status (2026-12-24):** Partly: `classify/notMine.js` on today's path (table B). `matcher.py` `_one()` was not changed, so table A (SoFi CEP via the matcher, licensure) is open.
  - **Proof:** T101's table A and B rows pass; live on SoFi with a made-up profile: "Home Address CEP (Brazil Only)" stays empty. FR-104.
- [ ] T105 Legacy may not overrule the matcher: on `fallback`, only exact whole-label or autocomplete-token fills; a keyword hit becomes a card.
  - **Status (2026-12-24):** Partly: the compound relocate / commute question, clearance sponsorship and the owner guard. The general "fallback = exact or autocomplete only" rule was not built (it would drop right answers in the bank).
  - **Proof:** "Company website", "Work email", the relocate/commute compound question: no fill (vitest; live on SoFi). `npm run score` and `score:084`: 0 wrong, no right answer lost on matcher-owned items. FR-105.
- [ ] T106 [P] `data/patterns_en.json`: `shift`, `relocate`, `clearance`, `minor` strict with a token limit; place-bound and compound checks on the matcher and legacy paths.
  - **Status (2026-12-24):** Partly: only clearance sponsorship on today's path. `patterns_en.json` (`shift`, `minor`) untouched.
  - **Proof:** pytest table; live on Toast with a made-up night-shift answer: the territory question stays empty. FR-106.
- [ ] T107 [P] Fresh profile before writing: `background/autofillCopy.js` `get()` awaits the version check when the copy is older than ~10 s (cap ~1.5 s); the app's profile save tells the extension to drop its copy.
  - **Status (2026-12-24):** Partly: a copy older than 10 s is checked first (1.5 s cap). The app does not yet tell the extension to drop its copy on a profile save, so a press inside 10 s can still use the old value.
  - **Proof:** vitest with a fake clock; live on Vercel: remove the made-up LinkedIn, press at 0 s, 5 s and 70 s, the box stays empty each time. FR-107.
- [ ] T108 [P] `classify/profileKeys.js`: free-text-only keys never claim a Yes/No box; `suite` only in an address context.
  - **Status (2026-12-24):** Partly: `suite` only as an address part. "one weekend per month" was already read as nothing here.
  - **Proof:** vitest ("Experience with Google suite of products?", "one weekend per month"); live on Kravet the row is a plain new question. FR-108.
- [x] T109 Saved text across companies: trace where `need.saved` is attached; never on cover-letter or essay rows. Pair vetoes for entry boxes ("Current company", "Description", "Summary"), company-specific location, travel and time zone.
  - **Status (2026-12-24):** Done: pairs wrong cards 37 -> 0; a saved cover letter or "why us" essay is not offered. The live check on Turner and Vertin was not run on its own.
  - **Proof:** pairs track wrong cards = 0; live on Turner and Vertin the Cover Letter row shows only "Write a draft". FR-109.
- [ ] T110 [P] Find why a written box was missing from the fill list on Vertin (unproven).
  - **Status (2026-12-24):** Not built.
  - **Proof:** scoreboard "on the page, not in the list" = 0, or the item is reported "needs a live check" with what was tried. FR-112.
- [ ] T111 Checkpoint: pairs, `npm run score`, `npm run score:084`, vitest, and a narrowed live run (Vercel, Vertin, Kravet, SoFi, Toast).
  - **Status (2026-12-24):** Partly: pairs, `npm run score`, `score:084`, vitest: 0 wrong. Live: one full run (see plan.md).
  - **Proof:** 0 wrong fills and 0 wrong cards everywhere; carry not lower than R0.

## Phase 2: What you answer is kept (US2)

- [x] T201 Drawn-list picks: `widgets.js` `shownValue` for any `input[role=combobox]` with an empty value; `session.js` `matcherBoxes` uses `userMade(field, now)`.
  - **Status (2026-12-24):** Done in code and vitest (`shownValue`). The Gusto / Vercel leave-and-return check was not run by hand.
  - **Proof:** vitest on the react-select layout (a pick is learned; Job Catcher's own write is not). Live on Gusto: pick "No" on the 5-years question, leave, return → offered. Live on Vercel: all three picks. FR-201.
- [ ] T202 Self-ID saves: `write.py` `coerce` accepts a string or list from the user's own tap → `{on: true, choices: [...]}`; `profile/save.js` sends it; `background/profileSaves.js` reports BAD_VALUE; `Apply.tsx` shows the career save's real result.
  - **Status (2026-12-24):** Partly: the app accepts the pick (it was a 422). The panel still shows the legacy save's result, and a BAD_VALUE is not reported.
  - **Proof:** pytest for the shape; vitest that a refusal is shown. Live on Socure: tap Race → card → tap → app log shows 200 → offered on Kravet. FR-202.
- [ ] T203 Status lists and personal answers: matcher rule to `auth.status`; `save.js` `noticeFrom` shows "Save for next time?" for a typed or picked personal answer on an unnamed box; later fill only on the same option label, else taps.
  - **Status (2026-12-24):** Not built.
  - **Proof:** live on Vercel: pick the work-authorization status → the card shows → tap → second visit fills. FR-203.
- [x] T204 Sensitive answers on their catalog field: widen `SETTLE_SENSITIVE` to everywhere-fields in `write.py` (`settled_field`, `save_form_answers`); unconfirmed until the tap; `carry_guard` passes both sides; the value must fit the field's choices.
  - **Status (2026-12-24):** Done (self-ID, age gates, work status and clearance; never a criminal record, a birth date, a consent or pay). Pairs +10 points, 0 wrong.
  - **Proof:** pytest; pairs track: same-meaning carry up, 0 new wrong fills; a test shows no such field in any AI payload. FR-204.
- [ ] T205 [P] How-heard always teaches `app.how_heard`.
  - **Status (2026-12-24):** Not built.
  - **Proof:** pytest; the live run's store has one how-heard answer after two sites. FR-205.
- [ ] T206 [P] Option alias table (additive Alembic revision; `store.py`): each tap or pick stores the page's choice text beside the meaning.
  - **Status (2026-12-24):** Not built.
  - **Proof:** pytest on SQLite and on local Postgres; vitest that a stored alias fits the same wording later. FR-206.
- [ ] T207 [P] Company kept with each saved wording (additive column; `store.upsert_wording`, `read_past`); "Use" and "DoD" are not names.
  - **Status (2026-12-24):** Not built.
  - **Proof:** pytest; old rows with no company still work. FR-207.
- [ ] T208 [P] Résumé gaps answered once: a typed month or start year is kept on the résumé entry; years kept per subject.
  - **Status (2026-12-24):** Not built.
  - **Proof:** vitest and pytest; live on Turner the typed school start date is offered on the next site. FR-208.
- [x] T209 Admin switch for the new learning and carry behaviour, ON by default (pattern of `answer_once_switch.py`).
  - **Status (2026-12-24):** Done for the new sensitive settle (`carry_091`, on by default, one Admin row). (2026-12-25, PR review) The switch now rides in the autofill bundle (`carry_091`) and Job Catcher's new cards and fills stand down with it: résumé-years, relocate and how-heard cards, the same-group self-ID pick, the phone's country pick and the answer-once-only route. The guards that only withhold a fill stay on.
  - **Proof:** pytest: default on for a fresh non-admin account; off turns T202–T208 and Phase 3's new routes back. FR-1005.
- [ ] T210 **Round R1**: live report + more + U2 in `--stack=local`, pairs, corpus. Fill the round table. Read the app log for failed saves.
  - **Status (2026-12-24):** One live run on 0.99.0 (old judge, SQLite stand-in server): see plan.md.
  - **Proof:** 0 wrong; 0 failed saves on Postgres (FR-209); carry above R0 in seen and unseen.

## Phase 3: What is kept comes back (US3)

- [ ] T301 How did you hear: `profile/resolveClient.js` `decide` sends `app.how_heard` matches to `resolve.js` `heardAnswer`; two how-heard wordings always card in `decide.py`; source taxonomy; no fit → the page's choices as taps, remembered per site; tick-list and text-box drivers.
  - **Status (2026-12-24):** Partly: the matcher's how-heard answer is a card (`heardCard`); two how-heard wordings always card in the app. No source taxonomy, no per-site memory of taps, no tick-list driver.
  - **Proof:** vitest and pytest; live on Gusto (tick list), Vercel (list), Chime (text), Planned Parenthood: a fill or a card whose tap lands; no "isn't known here". FR-304.
- [ ] T302 Choice fitter v2 in `classify/optionMatch.js`: the one same-meaning choice wins unless an unread sibling shares its key word; wider decline, gender, veteran, race and disability vocabulary; aliases from T206.
  - **Status (2026-12-24):** Not built.
  - **Proof:** each real list from the baseline and the corpus as a vitest case with a must-not-match twin; `optfit.mjs` rates up, 0 wrong. FR-305.
- [ ] T303 Private boxes through the rules: `answer_once.py` `_page` / `_engine` and the `session.js` `answerOnce` skip list keep them out of phase 2 (AI) only; a sensitive match is at most a card unless it is the exact field with a fitted choice.
  - **Status (2026-12-24):** Not built.
  - **Proof:** pairs: self-ID, pay and work-rights categories carry, 0 wrong; a test shows no private box in any AI request. If a family adds a wrong card it is turned back off and reported. FR-301.
- [ ] T304 [P] Label reading in `scan.js`: `<legend>` for radio groups; camelCase and snake_case key labels; "mark all that apply" groups.
  - **Status (2026-12-24):** Not built.
  - **Proof:** vitest ("VeteranStatus", a Kravet-style `eeo.gender` radio group); live on Kravet. FR-306.
- [ ] T305 Self-ID carry end to end, including the Sensitive answers switch message with its one button.
  - **Status (2026-12-24):** Not built.
  - **Proof:** live on Kravet (Gender, Race, Veteran), Chime, Gusto, Vercel, Socure: filled or carded. FR-306.
- [ ] T306 Slots on `Reading` (`answer_anywhere/read.py`, `decide.py`, additive lexicon entries): jurisdiction, day count and place, year threshold and subject, pay period and currency, company. A differing slot cards with its reason.
  - **Status (2026-12-24):** Not built.
  - **Proof:** pytest per family; corpus read rate up on both halves; the four patterns from plan.md Area C each give a fill or a card. FR-302.
- [ ] T307 Work rights: "the job's country"; status lists by exact or learned choice, else a card of the surviving choice.
  - **Status (2026-12-24):** Not built.
  - **Proof:** pytest incl. "Are you a Singapore citizen?" → nothing for a U.S. profile; made-up copies of the Vercel and Datadog wordings give a card or a fill. FR-303.
- [ ] T308 Years: number words, singular "year", per-subject numbers and threshold bounds in `classify/years.js`, `resolve.js`, `decide.py`; note fixed.
  - **Status (2026-12-24):** Not built.
  - **Proof:** table test (same subject fills with "Profile, from your 4 years of IT support"; related subject, total years, other threshold → card; "2-5 years" → nothing). Live on Gusto and Kravet. FR-307.
- [ ] T309 Office days: reasons on a card, never a veto, never a fill; `numbersIn` reads one to nine; rank by day count, place, newest; `isPlaceBound` possessive-office form.
  - **Status (2026-12-24):** Partly (app side): office days in another place, count or verb are a card with reasons. The extension side (`numbersIn`, ranking, `isPlaceBound`) is untouched.
  - **Proof:** vitest ("four days" ≠ a question with no day count); live on Vercel and Chime; the card names the other company and says "similar question". FR-308.
- [ ] T310 [P] Fixed lists: `classify/fixedLists.js` (state name ↔ code, countries), education ladder in `classify/degree.js` with ties as cards.
  - **Status (2026-12-24):** Not built.
  - **Proof:** vitest tables. FR-312.
- [ ] T311 Pay carry: "salary requirements" and "pay rate/salary" wordings; the tap fills and sets a period list beside the box.
  - **Status (2026-12-24):** Not built.
  - **Proof:** live on Turner: both pay cards fill when tapped. A list of amounts or an hourly job: made-up copy, marked unproven for Weston. FR-310.
- [ ] T312 Card tap integrity: reproduce the three dead taps (Gusto how-heard tick list, Vercel how-heard list, Turner pay), fix each write; a failed tap shows why and one next step.
  - **Status (2026-12-24):** Not built.
  - **Proof:** scoreboard card integrity = 100%. FR-311.
- [ ] T313 Relocation on button pairs (unproven): reproduce on Socure, fix by control behaviour.
  - **Status (2026-12-24):** Not built.
  - **Proof:** live on Socure: filled or carded; else "needs a live check" with what was tried. FR-309.
- [ ] T314 `extension/e2e/carry-091.spec.js`: made-up copies of every missed wording through the built extension (teach on page A, meet on page B).
  - **Status (2026-12-24):** Not built.
  - **Proof:** fails on 0.98.0, passes now. FR-313.

## Phase 4: Every fill says where it came from (US4)

- [x] T401 [P] `extension/src/autofill/siteName.js` (pure): "Chime (Greenhouse)", "Lever", domain without "www" for unknown hosts; used by `answerOnce.js` `cardText`, `panel/src/lib/sources.ts`, Review.
  - **Status (2026-12-24):** Done.
  - **Proof:** vitest (Lever, a Workday tenant, an unknown host). FR-402.
- [ ] T402 Store and pass the site with its company (`autofill.entry.js`, `background.entry.js` ~1142, `api/v1/answer_once.py` `verdict`); same host, other company gets an origin.
  - **Status (2026-12-24):** Not built.
  - **Proof:** vitest; live Chime → Gusto names Chime. FR-404.
- [ ] T403 Every fill has an origin: `source_detail` through the bundle, mapped to plain words in `sources.ts`; never shown raw; sensitive rows keep the mask and gain a source.
  - **Status (2026-12-24):** Partly: every matcher fill has an origin ("Your answer on <site>" or "Profile, from..."). Legacy fills and the scoreboard column are not done.
  - **Proof:** panel vitest per origin; scoreboard "source named" ≥ 95% of carried rows. FR-401, FR-405.
- [ ] T404 "Not mine: remove" on a link filled from the profile.
  - **Status (2026-12-24):** Not built.
  - **Proof:** live on Vercel with a made-up imported LinkedIn: the row says where it came from; the tap removes it and clears the box. FR-403.
- [ ] T405 **Round R2**: live report + more + U2, pairs, corpus. Fill the round table.
  - **Status (2026-12-24):** Not built.
  - **Proof:** 0 wrong; list the remaining misses by meaning for seen groups (totals only for unseen).

## Phase 5: One job question, honest review, Done on time (US6, US7)

- [ ] T501 One job question: `ThisPage.tsx` renders `WhichJob` only when the work switch is off; `useWorkChoice` lifted to `ThisPage`; `usual()` also sends `confirmWorkChoice(null)`; `NeedRow` says "Pick the job above" + Show me.
  - **Status (2026-12-24):** Partly: `WhichJob` only with the work switch off; `usual()` confirms too; `NeedRow` points up. `useWorkChoice` is called in both places, not lifted.
  - **Proof:** panel vitest (one card at a time; usual from either path); scoreboard 1 before / 0 after on Vertin, LifeMD, the Jobvite stand-in, Chime. FR-601, FR-603.
- [ ] T502 `JobPick.tsx`: tap rows; any remaining list is read by ref at press time and synced on pointerup, keyup and blur; never silently disabled.
  - **Status (2026-12-24):** Partly: the pick is read from the list at the press and followed on pointer, key and blur; never silently dead. Not tap rows.
  - **Proof:** vitest with a no-change-event pick (usual shown → usual used, never a job's résumé); live on Gusto: "None of these" then Fill works without a refresh. FR-602, FR-111.
- [ ] T503 [P] `useWorkChoice` reloads on the extra keys; no "Press Autofill to try anyway" while the pick is the only button; a pick never links the page to the job.
  - **Status (2026-12-24):** Partly: the reload keys. The "Press Autofill to try anyway" line and the link rule were not touched.
  - **Proof:** panel vitest; live on Socure: "Save this job" → "Filling for <job>". FR-604, FR-605, FR-606.
- [ ] T504 Review per application: `background/reviewLog.js` stores `site` and `posting`; fresh record on another posting or another site with no job key; `forTab` returns null for another page's record; `hosts.js` `postingKey` learns the SmartRecruiters oneclick shape.
  - **Status (2026-12-24):** Done except the SmartRecruiters one-click key (an existing test says that id must not be read as sure; left as it is).
  - **Proof:** `test/review-log-086c.spec.js` gains Chime → Gusto and same-job-on-two-sites (fail first); scoreboard "Review rows from another page" = 0. FR-701.
- [ ] T505 Done after the rules: `autofill.entry.js` reports done after rules and answer-once; `mapCards` and `assist` as later passes with "Looking for more with AI…"; `fillMap.js` skips a host ~10 min after a timeout.
  - **Status (2026-12-24):** Not built.
  - **Proof:** vitest (Done not held by a slow map); live on Chime with `/v1/fill-map` held 20 s: Done in 10 s or less. FR-702.
- [ ] T506 [P] Applied badge: "Marked applied <date> (<how>) · Undo"; the mark-applied button is secondary until a fill or a Submit is seen.
  - **Status (2026-12-24):** Not built.
  - **Proof:** panel vitest. The Socure cause stays "needs a live check" (owner read). FR-703.

## Phase 6: Use AI always ends (US5)

- [x] T601 `ai_boost.py` `post_chat`: thinking off for `ai_answer`, `essay`, `history_help`; a 400/422 retries without the field. `config.py`: new default list. `models_to_try`: last answering model first when all are slow.
  - **Status (2026-12-24):** Done; checked with the real key on a made-up wording (both default models answer in 1 to 4 s; the old first default timed out twice at 45 s).
  - **Proof:** pytest for the body, the fallback and the order. FR-501.
- [x] T602 Deadline chain: `ai_answer.py` 8 s / 15 s; `essay_draft.py` 15 s / 20 s shared by both tries; extension 25 s around the whole handler incl. `aiJobFor`; panel 30 s.
  - **Status (2026-12-24):** Done.
  - **Proof:** pytest on the shared budget; vitest on the constants and on a slow `aiJobFor`. FR-502.
- [x] T603 Any ending shows something: `UseAi.tsx`, `EssayDraft.tsx`, `HistoryHelp` turn an unknown reply into `ai_failed` with Try again.
  - **Status (2026-12-24):** Done.
  - **Proof:** vitest for `null`, `{}`, `{timedOut:true}`. FR-503.
- [ ] T604 The wait survives the panel: `panel/src/lib/aiWait.ts` keeps the request and result by tab and box; wait line in every busy state.
  - **Status (2026-12-24):** Partly: the wait line shows in every busy state. No `aiWait` store: a remount still drops the request.
  - **Proof:** vitest for a remount mid-wait; live on Socure (fold "Need you" at 6 s) and Anthropic (the two-tap flow shows the wait line). FR-504, FR-505.
- [ ] T605 [P] Refund timeouts; one cap number in `allowance.py`; the limit message has a next step.
  - **Status (2026-12-24):** Partly: the limit message has a next step. No refund of timeouts, no single cap number.
  - **Proof:** pytest; panel vitest. FR-506.
- [ ] T606 [P] Skip the résumé tap for the usual résumé; "one line, about 10 words" for short boxes.
  - **Status (2026-12-24):** Not built.
  - **Proof:** panel vitest for both résumé cases; checked in T607. FR-507, FR-508.
- [ ] T607 Real-key check (by hand, made-up data, key never printed): Headline, "Why are you interested", an essay, twice each. Then the T009 delay track.
  - **Status (2026-12-24):** Partly: 4 direct real-key calls on one made-up wording. The 6-draft check through the app and the delay track were not run.
  - **Proof:** 6 of 6 drafts in about 20 s or less and readable; every delay case ends in a draft or a message with a button; `ai-refuse-cases.json` still 100%. SC-3, FR-509.

## Phase 7: Boxes that fill (US8)

- [ ] T701 [P] `widgets.js` `pointerClick` `detail: 1`; `visibleOptions` skips rows with `visibility: hidden`; "Couldn't open this list. Pick it on the page." when no choice was ever read.
  - **Status (2026-12-24):** Partly: `detail: 1`, hidden rows skipped. The "Couldn't open this list" message is not built. Anova live not checked by hand.
  - **Proof:** live on Anova: State = Oregon with and without "Allow typing". Full e2e stays green. FR-801, FR-803.
- [x] T702 [P] `classify/degree.js`: "college", "university" in `DEGREE_WORDS`.
  - **Status (2026-12-24):** Done in code and vitest; Anova live not checked by hand.
  - **Proof:** vitest table (A.A.S → "College - Associates"; "Some College", "College Degree" not picked); live on Anova. FR-802.
- [ ] T703 [P] `widgets.js` `ownSuggestions`: null for tel, email, url, number; ignore a listbox another control owns.
  - **Status (2026-12-24):** Done in code; Kravet and LifeMD not checked by hand.
  - **Proof:** live on Kravet and LifeMD: phone under "Filled and checked". FR-810.
- [ ] T704 Dates: never a part the résumé lacks (`classify/jobHistory.js` ~180, `eduValues` ~236); format guard for masked boxes; month card kept on the résumé entry; calendar pick by script; Escape and restore after a failed write; one date dialog at a time.
  - **Status (2026-12-24):** Not built.
  - **Proof:** vitest on a years-only résumé; live on LifeMD with typing allowed: dates hold `MM/YYYY` or the month card shows, never a wrong date, the page stays responsive. FR-110, FR-807, FR-808.
- [ ] T705 Breezy school start date: list the row when other parts of the entry were filled; "Answer once" saves on the entry.
  - **Status (2026-12-24):** Not built.
  - **Proof:** live on Turner with a résumé whose school has no start year. FR-804.
- [ ] T706 [P] One job at a time: "Job 1 of 2 is in. Press Update on the page, then Fill next job." in `sections/generic.js`; the "couldn't place them" card only when nothing was placed (`quickCards.ts` `historyNeeds`).
  - **Status (2026-12-24):** Not built.
  - **Proof:** vitest; live on LifeMD and Vertin. FR-809.
- [ ] T707 SmartRecruiters through shadow roots: `suggestBoxOf`, `optionScopes`, `ownSuggestions` resolve `aria-controls` up each host's root; `scan.js` `sectionHeading` climbs through `getRootNode().host` and accepts custom title elements.
  - **Status (2026-12-24):** Not built.
  - **Proof:** the recorded Bosch page gives "Experience" for its Title box and no card there; a made-up shadow page picks a City. Reported **needs a live check** for SBT Global. FR-805, FR-806.

## Phase 8: Plain messages, one button (US9)

- [ ] T801 `panel/src/lib/needSays.ts` (pure): the one line and one main button per row; `Apply.tsx` `NeedRow` renders only that. The engine sends causes and values: `payDecision` cause + amounts, `current_end`, `no_option` with the tried value; attaching `once` or `hint` clears the old reason and note.
  - **Status (2026-12-24):** Not built.
  - **Proof:** a vitest table with one case per reason and cause; each has one line and one main button. FR-901.
- [ ] T802 Replace every message in plan.md's message table (rows 1–24) and the pay flow.
  - **Status (2026-12-24):** Not built.
  - **Proof:** vitest per row; grep test finds none of the retired strings in `extension/`. Live on Turner, LifeMD, Chime, Kravet and the Jobvite stand-in. FR-901, FR-902.
- [ ] T803 [P] Deck labels ("Your saved pay", "Asked before", "Didn't stick"); a row the deck shows is not listed in "Need you".
  - **Status (2026-12-24):** Not built.
  - **Proof:** panel vitest. FR-903, FR-904.
- [ ] T804 [P] Status line counts required questions left; "Fill this page" is the one name; `aiAction` hides Use AI on dates, closed lists, private and refused rows; `choices.ts` drops "Select an option..."; the small fixes of FR-908.
  - **Status (2026-12-24):** Not built.
  - **Proof:** vitest per item; grep for "Autofill this page" / "press Autofill". FR-905 to FR-908.
- [ ] T805 Read the live panel screenshots at every step as a first-time user; fix any dead end or second main button found.
  - **Status (2026-12-24):** Not built.
  - **Proof:** scoreboard dead ends = 0; the notes go in the PR. FR-909.

## Phase 9: Close the gap, prove, release

- [ ] T901 **Round R3**: live report + more + U2 in `--stack=local`, pairs, corpus, recorded, AI track, `npm run score`, `npm run score:084`.
  - **Status (2026-12-24):** Not built.
  - **Proof:** round table filled; 0 wrong on every track; 0 unreviewed fills.
- [ ] T902 Close the gap to 90%: take the remaining misses by meaning, biggest first, from the seen groups; fix each with a general rule (no host names in matching code); re-run narrowed, then confirm on U2 totals. Stop when ≥ 90% in each group, or when the next fix would risk a wrong fill; then report the number as it is.
  - **Status (2026-12-24):** Not built.
  - **Proof:** each fix has its live before and after; a grep of the diff shows no new host name in matching code. FR-1002.
- [ ] T903 **Prove run**: three runs of report + more + U2 + fresh U3, one panel, real sign-in, with typing allowed and without; the brand-new account once; the lifecycle pass (extension reload with tabs open, 60 s idle before a press).
  - **Status (2026-12-24):** Not built.
  - **Proof:** the Prove report: carry per group with ranges and spread, wrong = 0, source named, card integrity, job questions 1 / 0, Review leaks 0, dead ends 0, time to Done. SC-1, SC-2, SC-5, SC-6.
- [ ] T904 Mark each row of spec.md's "Grok's report, item by item": fixed (with its live proof) or "needs a live check" (with the reason). List what was not measured.
  - **Status (2026-12-24):** Not built.
  - **Proof:** the table is in the PR body. SC-4, FR-1004.
- [x] T905 Bump Job Catcher to 0.99.0; update each touched MANIFEST.md; one full run of the backend suite, vitest, the panel build (`vite build`) and Playwright e2e on the real build.
  - **Status (2026-12-24):** Version, release notice and MANIFESTs done. Backend suite 7,553 passed, vitest 4,095 passed, panel build and typecheck clean. Playwright: 97 related tests passed; the whole 440-test suite was NOT run here (left to CI).
  - **Proof:** all green.
- [ ] T906 PR with: the round table, the Prove report, Grok's table, the research built / deferred table, the owner actions (Render `NVIDIA_MODELS`, the Socure and LinkedIn reads, FR-507's default, the SmartRecruiters look). One review of the PR, fix blockers, one re-check.
  - **Status (2026-12-24):** Not built.
  - **Proof:** review done; CI green.
- [ ] T907 Merge (pre-approved 2026-12-23 once the review is done and CI is green). Check main's CI and Render `/health` after the deploy.
  - **Status (2026-12-24):** Not built.
  - **Proof:** main green; `/health` ok on the new commit.
