# Tasks: Answer anywhere (087)

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [eval.md](eval.md)

Rules for every task:
- Write the failing test first, then make it pass.
- Paths are from the repo root. `[P]` = can run in parallel within its phase.
  `[US#]` = the user story in spec.md.
- Update the folder's `MANIFEST.md` in the same commit when a module changes.
- Never edit `clean.py`, `clean.js`, `synonyms_en.json`, `clean_vectors.json`,
  or existing vectors and bank items. Never delete legacy code.
- Never run anything against production. Live runs set `DATABASE_URL` to a
  local Postgres.
- No test reaches NVIDIA. One real-key check per AI change, with a script that
  never prints the key and sends only employer wordings.
- With the switch off, nothing a user sees may change.

## Phase 0: Before any build (owner's machine, local-dev only)

- [ ] T000 Delete or regenerate `local-dev/eval-087/proto/out/outlines.json`,
  `ai_bolt.json`, `ai_test1.json` and `ai_inject_*.json` (they hold a résumé
  file-name fragment). Re-scan the folder for profile values: 0 hits.
- [ ] T001 Freeze a blind set before any tuning (eval.md "Blind set"): the
  Workday, Indeed and Zip recordings plus new live runs. Hash it, record the
  hash in eval.md, do not open it until the release gate.
- [x] T002 List all 127 Path M wrong fills by family
  (`local-dev/eval-087/proto/out/pathM.json`). 97 are in 10 named families;
  name the other 30. Write `carry_guard_families.json` (synthetic forms only).

## PR 1: Safe #264 (`087-1-safe-264`, on top of `086-answer-once`)

- [ ] T101 [US4] Test: no match with source `"ai"` ever has decision `fill` or
  `check` (answer-once and `suggest.py`). Then change `suggest.py`
  `_ai_match`: sure → `ask`.
- [ ] T102 [US4] Test: with AI on, the answer-once AI step only returns cards.
  Then remove the AI fill route in `answer_once.py`.
- [ ] T103 [US4] Test (SC-8): plant "Are you a US citizen?" as a past row;
  assert it never appears in `status["sent"]`. Then drop sensitive and private
  boxes and candidates from AI shortlists; a box with any sensitive candidate
  is not sent.
- [ ] T104 [P] Test: `post_chat` sends `response_format` and `temperature`
  only when a helper asks; essay and suggest requests are byte-identical to
  today. Then add the opt-in arguments in `ai_boost.py`.
- [ ] T105 [P] Test: one exception in `ask()` logs its type name only. Then fix
  the `logger.warning(..., exc_info=True)` call.
- [ ] T106 Test: `ai_bucket` gives priority map > checker > suggest, stays
  under 40 a minute, opens the breaker on 403/429. Then write
  `backend/app/services/ai_bucket.py` and route every helper through it.
- [ ] T107 Test: a page costs one daily-cap unit; at most 2 checker calls a
  page. Then change the cap counting.
- [ ] T108 [US4] Test: `POST /v1/answers/answer-once` returns in under 1 s with
  a fake slow AI; `POST /v1/answers/answer-once/ai` returns the cards. Then
  split the route. Extension: `background/answerOnce.js` calls both; the panel
  adds cards as they arrive (vitest).
- [ ] T109 [P] Guard fixes with tests: Family Name; Singapore citizen / PR;
  visa words; how-heard stays job-relative unless the job's source is known.
- [ ] T110 Measure AI on top of prototype A on held-out and on the blind set
  (blind set run once, numbers only). Record in research.md. If it adds < 3
  points carried or wrong cards > 10%, the AI checker ships off.
- [ ] T111 One real-key run of `backend/scripts/check_answer_once.py`
  (employer wordings only, no production database).

## PR 2: Rules engine (`087-2-rules-engine`)

- [ ] T201 [US1] Copy the committed pair set to
  `backend/tests/data/answer_anywhere_pairs.json` (eval.md rules: synthetic or
  seen at 2+ companies, no site or ATS fields, passes the PII scan). Write
  `test_answer_anywhere_gate.py`: 0 wrong fills, 0 sensitive fills, wrong
  cards ≤ 8%. It fails now.
- [ ] T202 [US1] Tests for reading: each slot (number, currency, time zone,
  place, skill, verb, level, name, subject, polarity, qualifiers, time,
  sponsorship tense, company intent, jurisdiction) with 3 positive and 3
  negative wordings. Then `answer_anywhere/read.py` and
  `data/lexicon_087_en.json`.
- [ ] T203 Test: the IDF file is built only from allowed sources and its
  version is in the cache key. Then `scripts/build_idf_087.py` and
  `data/idf_087_en.json`.
- [ ] T204 Tests for score and BM25 shortlist (right past question in top 5 on
  ≥ 95% of the committed positives). Then `score.py`, `shortlist.py`.
- [ ] T205 [US1] [US2] Tests per veto, per block, per route, the bare-label
  rule (the "Country" vs "Country" dial-code case), different-values card,
  precedence. Then `decide.py`.
- [ ] T206 [US1] Test: a `("same","you")` pair fills (route d); a pair from an
  AI card or similarity < 0.50 fills only after a second confirmation on
  another company; a sensitive pair follows FR-9.
- [ ] T207 [US1] Test: `past()` returns all own answers, catalog ones included,
  with sensitive and secret rows marked; `need_to_know` still filters what may
  go to AI. Then widen `past()`.
- [ ] T208 Test: `_PAST_CACHE` stays ≤ 40 MB with 200 synthetic users × 300
  rows; the reading LRU stays ≤ 20k entries and holds no value. Then cap by
  bytes and store readings and BM25 index in the cache.
- [ ] T209 [US6] Extension `boxContext.js` with vitest: section heading, row
  index, autocomplete, "+1" flag, neighbour labels sanitized. Server skips
  repeatable-section and hidden boxes (test).
- [ ] T210 Test: stale value and past date in a date box never fill;
  how-heard uses the saved job's source. Then wire `guard.stale`.
- [ ] T211 Hook `answer_anywhere.run_rules` into `decide(v=None)`. All #264
  tests stay green or are replaced with a written reason.
- [ ] T212 Speed: `scripts/bench_answer_anywhere.py` in
  `docker --cpus=0.1 --memory=512m`, synthetic data: p95 ≤ 1 s. Record it. If
  missed, stop and write the extension fallback plan.
- [ ] T213 Product-chain eval (local-dev): Path L, then 087 on what is left,
  `past()` exactly as the product. Record carried, filled, wrong. Set the CI
  floors from it (SC-5).

## PR 3: Carry guard (`087-3-carry-guard`)

- [x] T301 Write `test_carry_guard_087.py` from `carry_guard_families.json`:
  all 127 families are vetoed; the 539 right Path M carries drop by no more
  than the number recorded in research.md.
- [x] T302 Test: with no slot reader importable, every catalog fill becomes a
  card (fail closed). Then `carry_guard.py`.
- [x] T303 Wire it into `/v1/profile/resolve`. Speed test p95 ≤ 300 ms on CI
  and in the 0.1-CPU container. (Laptop 40 ms. 0.1 CPU: about 390 ms with
  or without the guard; main was already over, see research.md section 9.)

## PR 3b: Path L (`087-3b-path-l`)

- [ ] T351 Write `extension/test/path-l-section-087.spec.js`: the 995 pairs
  through Path L with section context. Record wrong fills by family.
- [ ] T352 If any remain: port the veto subset to
  `classify/carryVeto.js`, call it from `classify/answers.js`. Legacy branches
  stay. `npm run score` shows 0 wrong and no fewer right.

## PR 4: Learning (`087-4-learning`)

- [ ] T401 [US3] Migration test on Postgres and SQLite: new pair columns,
  `shared_meaning_pairs`; one alembic head.
- [ ] T402 [US3] vitest: read-back skips untouched boxes, site defaults, Job
  Catcher's own fills, hidden and secret boxes. Then `readBack.js` with a
  page-load snapshot.
- [ ] T403 vitest: learnings survive an orphaned content script (written to
  `chrome.storage.session`, flushed by the background). Then `learnQueue.js`
  with `safeSend` and the orphan check.
- [ ] T404 [US3] Tests: Use it → `("same","you")`; Not the same → blocked and a
  new custom answer; edit after fill → card_only and "Use this new answer
  everywhere?"; implicit soft link (non-trivial, > 3 characters, not Yes/No).
- [ ] T405 Test: read-back never overwrites a profile value; a difference
  becomes "Update your profile?" in the review list.
- [ ] T406 [US7] Panel tests: Review.tsx shows "filled because you said same
  on <date>" with Undo; Right / Not the same from 086 C call the verdict
  route; rows carry pair id, box fingerprint, source.
- [ ] T407 Test: shared pairs need 3+ users, sanitized wording, 0 rejects, and
  only raise a miss to a card; a planted value in a wording is never shared.
- [ ] T408 Test: `fillRecord.js` keeps `answer_anywhere`, `pair`, `ai_map`.
- [ ] T409 Test: account delete removes and data export includes every new
  per-user row.
- [ ] T410 Test: row counts and hashes of `saved_jobs` and `resumes` are the
  same before and after a full teach-and-fill run.

## PR 5: Coverage (`087-5-coverage`)

- [ ] T501 [P] [US6] `fitChoice.js` tests from the BambooHR, Paylocity and
  Pinpoint recordings: country then state, wait for the child list.
- [ ] T502 [P] Dial code from the profile, tests.
- [ ] T503 [P] Group labels on Lever, Breezy, Rippling, JazzHR recordings;
  weak labels never learned.
- [ ] T504 [P] Hidden-box exclusion (a recorded honeypot page).
- [ ] T505 Frames: Playwright check that Indeed Apply in `smartapply.indeed.com`
  and embedded boards are scanned.
- [ ] T506 [US7] Every filled box appears in the review list (e2e).

## PR 6: AI mapping (`087-6-ai-mapping`)

- [ ] T601 [US5] Tests: `mapPacket.js` drops text holding a value, file name,
  email or number; cuts drawn-list button text. Same test on the server
  sanitizer.
- [ ] T602 [US5] Tests for local checks: rules win; `type=email` and
  autocomplete win; options must fit the key; Yes/No never takes place or
  list keys; one résumé box per page; never-classes one-way; file roles are
  cards; read-back after writing.
- [ ] T603 [US5] Test: AI map output is always a card; it fills only after this
  user confirms or owner promotion to `FieldRule`.
- [ ] T604 Fingerprint = kind + label + options signature + neighbour hint,
  scoped by ATS id or hashed host. Re-measure the repeat-match rate (95% was
  kind + label only); record it.
- [ ] T605 Cache: 30 days; a verified map replays with the switch off and
  sends nothing; 2 write failures turn the recipe off.
- [ ] T606 Shared maps: stored after 2 agreeing maps, offered as cards at 3+
  people, never fill before promotion. Admin card to promote.
- [ ] T607 Injection test set: 0 values, 0 actions; moved keys stay cards.
- [ ] T608 One real-key run on the 15 labeled pages: boxes read right ≥ 80%,
  0 AI fills, wrong AI cards ≤ 5%.

## PR 7: Use AI on any question + résumé entry help (`087-7-use-ai-anywhere`)

- [ ] T701 Add US8, US9, FR-23 to FR-28 and SC-11, SC-12 to spec.md.
- [ ] T702 [US8] Tests: every refused family (pay, work rights, background,
  age, self-ID, health, secrets, contact details, signatures, a refused
  choice list) gets `refused` with 0 AI calls. Then `refuse_reason` in
  `services/ai_answer.py`.
- [ ] T703 [US8] Tests: the AI sees this job's posting, its confirmed
  résumé and need-to-know facts, never the main résumé, another job's
  posting, the name, email, phone or address. A pick not among the choices
  is `ai_failed`. A made-up employer is `ai_failed`. Switch off: `off`, 0
  calls. Then `ai_answer.suggest` and `POST /v1/answers/ai-answer`.
- [ ] T704 [US9] Tests: the outline sent holds labels, kinds and sections
  only (no choices, no values); proposals for unknown boxes, unknown parts,
  a part used twice or a value no choice fits are dropped; every value is
  built from `parsed_history`; no reading means `no_history` with 0 calls.
  Then `services/history_help.py` and `POST /v1/answers/history-help`.
- [ ] T705 [US8] [US9] vitest: the background clients (`background/aiAnswer.js`)
  never send a refused question, send no values in the outline, and return a
  status on every failure. Panel tests: Use AI on a short row, Use it is the
  only write; Place my résumé with AI lists proposals, Use and Use all write.
- [ ] T706 Session: a left box in a job or school block says its section and
  block on its row; `useText` keeps the AI origins (vitest).
- [ ] T707 e2e on a recorded page: Use AI fills only after Use it; never on
  the pay box.
- [ ] T708 One real-key check (`scripts/check_ai_answer.py`): employer
  wordings and a made-up résumé only, never the production database.

## Release

- [ ] T900 Run the blind set once. 0 wrong fills.
- [ ] T901 Live run (eval.md): Playwright real build, local server, local
  Postgres, test persona. Teach on 5 postings, check 10 others across 10
  systems, AI off then on. ≥ 90% carried, 0 wrong, ≥ 150 repeats. Never
  submit.
- [ ] T902 Workday, Indeed, ZipRecruiter with the owner signed in. Never
  submit. Note that Workday may keep a draft.
