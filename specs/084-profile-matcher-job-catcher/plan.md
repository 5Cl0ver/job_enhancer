# Implementation Plan: Career profile, step two: the answer matcher and Job Catcher's rebuild

**Branch**: `084-profile-matcher-job-catcher` (not created yet; four stacked branches, below) | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)
**Status**: Ready for the owner's approval. Not built. Starts once 083 is merged.

## Summary

Add a rules matcher to the profile service (`backend/app/profile/matcher.py`) that runs eight layers over six reviewed data files and gives every form question a field, a score and a decision. Put an AI fallback behind 083's `FieldSuggester` seam that uses the owner's NVIDIA key, sends only wordings and choice labels, and ships switched off. Widen `POST /v1/profile/resolve`, add a per-user match index, a batch save for new form answers and a shadow report.

Rebuild Job Catcher's matching, values and saving in a new folder (`extension/src/autofill/profile/`) and route fills through it only when the user's mode is `on`, keeping scan, drivers, option matching, the gate, fill records and Undo as they are. A switch (`off` / `shadow` / `pilot` / `on`, plus `ai`) makes every part reversible, and shadow mode measures the new path against the old one before anyone uses it.

## Technical Context

- **Language/Version**: Python 3.11 (backend); JavaScript ES modules (extension, built by `extension/build.mjs`); TypeScript and React (the panel in `extension/panel`, the Admin card in `frontend`).
- **Primary Dependencies**: no new packages. The backend uses SQLAlchemy 2 async, Alembic, Pydantic v2, httpx (already used by `ai_boost`), slowapi, APScheduler. The extension uses only what it has.
- **Storage**:
  - 1 new table: `profile_matcher_shadow`.
  - 2 new columns: `fill_box_outcomes.field_key`, `fill_box_outcomes.match_layer`.
  - 1 new `AppSetting` row (`profile_matcher`) and one new key in `ai_model_health` (`match_breaker`).
  - 1 new allowance kind (`boost_match`) and one new AI cache helper (`match`), both in existing tables.
  - 6 data files in `backend/app/profile/data/`.
  - Extension: `je_match_index`, `je_resolve_cache`, new queue key prefixes.
- **Testing**:
  - pytest on in-memory SQLite: the 112 match vectors, Job Catcher's question bank (`test_profile_matcher_bank.py`: no wrong answer), data-file validation, resolve v2, match index, form answers, the suggester with a fake transport (`ai_boost._transport`, no test reaches NVIDIA), the breaker, the switch, shadow, the migration.
  - vitest: the JS cleaner against `clean_vectors.json`, the local matcher against the exact cases in `match_vectors.json`, `values.js` per type and box kind (and the gate's legacy keys, D51), the legacy last layer (D52), the queue's new prefixes, the panel reasons.
  - `npm run score` (spec 057's question-bank scorer) with the switch on: no wrong answer and no fewer right answers than `test/questions/score.json`.
  - Playwright: `e2e/real-pages.spec.js` with the switch on and a fixture profile, against `test/real/baseline.json`; a new `e2e/profile-matcher-084.spec.js` for the "Which is this?" flow and shadow mode.
  - The Chrome test by hand ([quickstart.md](quickstart.md)).
- **Target Platform**: the backend, the Job Catcher MV3 extension, and one Admin card in the web app.
- **Project Type**: web application (backend, frontend and extension).
- **Performance Goals**:
  - `POST /v1/profile/resolve`, 100 questions, no AI: under 300 ms at p95.
  - With AI: under 7 seconds (5 second AI deadline on the server; Job Catcher waits 8 seconds).
  - `GET /v1/profile/match-index`: under 150 ms cold, 304 in under 30 ms.
  - Exact boxes on a page fill no slower than today (no network call before them).
- **Constraints**:
  - $0 hosting; NVIDIA free trial until O1 (so AI ships off).
  - No answer value, profile value or custom field label goes to any AI. No sensitive wording either.
  - With the switch `off`, every endpoint and Job Catcher behave exactly as today.
  - 083's cleaner, synonyms and stored wordings are not changed.
- **Scale/Scope**: the owner plus friends (fewer than 100 users). About 8 new backend modules, 7 new extension modules, 1 migration, 1 Admin card, about 12 changed call sites.

## Constitution Check

| Principle | Check | Status |
|---|---|---|
| I. Portfolio quality | A layered, explainable matcher with scored decisions, a shared test-vector file run in two languages, a strangler cutover with shadow measurement, and a breaker around a paid API | Pass |
| II. User-centric | Fixes the owner's core problem (one answer, many wordings) and shows every box left with a plain reason. Nothing changes until switched on for the owner. | Pass |
| III. AI | AI only where rules can't decide, never trusted to fill alone, cached for all users, limited, and off by default until the owner has a paid plan (O1). | Pass |
| IV. Security and privacy | The AI sees wordings and choice labels only, never answers, profile values, custom labels or sensitive questions; a recording test proves it. Shadow reports hold no values and no sensitive wordings, and expire after 30 days. The new table is deleted with the account (CASCADE) and included in the data export. | Pass |
| V. Tests | Every task starts with a failing test. The 112 vectors are the matcher's specification, and Job Catcher's 490-question bank is its safety test. Real-page replay compares against the baseline. A migration test is included. | Pass |
| VI. Clean architecture | The matcher lives in `app/profile` behind 083's protocol; routers call it; Job Catcher's new code is one folder with pure modules (no `chrome.*` in `clean.js`, `match.js`, `values.js`). | Pass |
| VII. Simplicity | One server matcher, not two. Rules are data files, not code. The extension only does exact lookups. One switch. No new packages. | Pass |

No violations, so Complexity Tracking stays empty.

## Project Structure

### Documentation
```
specs/084-profile-matcher-job-catcher/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md  tasks.md  handoff.md
├── contracts/api.md  contracts/extension-messages.md
├── data/                      (six files copied to backend/app/profile/data/, plus match_vectors.json)
│   concepts_en.json  patterns_en.json  attributes.json  option_sets_en.json
│   type_compat.json  seed_wordings_en.json  match_vectors.json
└── tools/proto.py  tools/bank.py   (reference prototype and bank scorer; not product code)
```

### Source code
```
backend/app/profile/data/*.json           NEW  six data files (copied from the spec's data/)
backend/app/profile/matcher.py            NEW  RulesMatcher, MatchData, load(), fits(), decide()
backend/app/profile/suggest.py            NEW  NvidiaSuggester, breaker, build_messages, cache_key
backend/app/profile/matcher_switch.py     NEW  profile_matcher setting, mode_for, ai_for
backend/app/profile/shadow.py             NEW  record, summary, purge
backend/app/profile/interfaces.py         Layer/Decision/AiStatus literals; Question, Match, Suggestion; suggest_many
backend/app/profile/write.py              + save_form_answers
backend/app/profile/read.py               autofill_bundle: derived fields, job_fields, needs_confirm, matcher part
backend/app/profile/models.py             + ProfileMatcherShadow
backend/app/profile/MANIFEST.md           new rows
backend/app/api/v1/profile.py             resolve v2; match-index; form-answers; matcher-shadow
backend/app/api/v1/admin.py               profile-matcher routes
backend/app/api/v1/autofill.py            bundle: matcher part on every reply
backend/app/api/v1/fill_records.py        accept field_key, match_layer
backend/app/schemas/profile.py            QuestionIn (kind, attrs, system), ResolveIn (ai), MatchOut, ResolveOut, MatchIndexOut, FormAnswersIn/Out, ShadowIn
backend/app/models/fill_record.py         + field_key, match_layer
backend/app/services/ai_boost.py          HELPERS["match"]; post_chat (public alias of _post)
backend/app/services/allowance.py         + boost_match kind (40/day)
backend/app/services/fill_records*.py     verified_rate by match_layer in the admin view
backend/app/api/v1/users.py               export_data: + profile_matcher_shadow in the data export
backend/app/config.py                     + ai_match_rpm (AI_MATCH_RPM, default 30)
backend/app/main.py                       daily job profile_matcher_shadow_purge
backend/alembic/versions/h084a1b2c3d4_profile_matcher.py   NEW
backend/tests/test_profile_matcher.py, test_profile_matcher_data.py, test_profile_resolve_v2.py,
  test_profile_match_index.py, test_profile_form_answers.py, test_profile_suggest.py,
  test_profile_matcher_switch.py, test_profile_shadow.py, test_profile_matcher_bank.py,
  test_migration_profile_matcher.py, tests/data/match_vectors.json, tests/support/matcher_stub.py   NEW

extension/src/autofill/profile/clean.js        NEW  mirror of 083 clean_question (pure)
extension/src/autofill/profile/matchIndex.js   NEW  index shape, lookups, fit check (pure)
extension/src/autofill/profile/match.js        NEW  matchLocal (pure)
extension/src/autofill/profile/resolveClient.js NEW frame side of resolveQuestions (sends the page's company)
extension/src/autofill/profile/values.js       NEW  valueFor per type and box kind; gate keys (D51) (pure)
extension/src/autofill/profile/save.js         NEW  builds profileAnswersNoticed
extension/src/autofill/profile/shadow.js       NEW  shadow run and report
extension/src/autofill/profile/MANIFEST.md     NEW
extension/src/autofill.entry.js                 fill(): branch on copy.matcher.mode; legacy last layer (D52)
extension/src/background.entry.js               getMatchIndex, resolveQuestions, profileAnswersNoticed, matcherShadow, fillChosen relay
extension/src/background/answerQueue.js         field:, wording:, form: prefixes
extension/src/background/autofillCopy.js        keep matcher, fields, job_fields, needs_confirm
extension/src/autofill/fillRecord.js            field_key, match_layer per box
extension/panel/src/views/Apply.tsx             new WHY reasons; "Which is this?" chooser
extension/release-notices.txt, manifest.json    0.83.0
extension/test/profile-*.spec.js                NEW vitest files
extension/e2e/profile-matcher-084.spec.js       NEW
extension/test/fixtures/look-alikes-084.html    NEW  look-alike questions from the bank, all to be left
extension/e2e/support/fake-api.js               + match-index and resolve, replayed from test/real/resolve_084.json
extension/test/real/resolve_084.json            NEW  recorded server answers for the real pages (REAL_RESOLVE=update)
extension/test/questions/score.mjs              + --path=084 (npm run score:084), using resolve_084.json beside it
extension/test/questions/resolve_084.json       NEW  written by test_profile_matcher_bank.py
extension/test/real/baseline.json               + new-path counts

frontend/src/components/admin/ProfileMatcherCard.tsx   NEW (in the style of FillRulesCard.tsx)
frontend/src/routes/AdminPage.tsx                       mount the card
```

## Delivery: four stacked pull requests

Each branch is cut from the one before it, starting from `main` once 083 is merged (or from `083-d-shared-codemap` if 083 is still open, then rebased). Each is a working state on its own.

| PR | Branch | Contents | Switch after merge |
|---|---|---|---|
| 1. Rules matcher | `084-a-rules-matcher` | Data files and their validation; `matcher.py`; widened interfaces; resolve v2; match index; form-answers; `linked_by` on wordings; the bundle's `matcher`, derived fields, `job_fields`, `needs_confirm`; `matcher_switch.py`; admin GET/PUT; the 112 vectors and the question bank as tests | `off`. Old clients see the same resolve shape plus new keys. |
| 2. AI fallback | `084-b-ai-fallback` | `suggest.py`, `ai_boost` helper and public `post_chat`, `boost_match` allowance, breaker and outage report, `AI_MATCH_RPM`, the recording privacy test | `off`, `ai: off` |
| 3. Job Catcher's new path | `084-c-job-catcher` | `extension/src/autofill/profile/*`, `fill()` branch with the legacy last layer, the gate's legacy keys, background messages, queue prefixes, panel reasons and chooser, vitest, `npm run score` and Playwright tests, release notice | `off`. Owner may set `pilot` with only their id. |
| 4. Shadow, records, rollout | `084-d-shadow-rollout` | Migration (`profile_matcher_shadow`, two `fill_box_outcomes` columns), `shadow.py` and its endpoint, shadow purge job, fill-record fields and the admin breakdown, the Admin card, data export, the code map, `baseline.json` update | `shadow`, then `pilot` |

Each PR is opened as a **draft**, reviewed with `/code-review`, and fixed until its tests are green, then marked ready. None is merged until the owner says okay (handoff.md).

Note on the order: the migration sits in PR 4 because nothing in PRs 1 to 3 writes the new table or columns. PR 3 widens `fill_records.BoxIn` (today `extra="forbid"`) to accept `field_key` and `match_layer` and ignore them, so its records are not refused; PR 4 stores them.

## Intended differences (switch `on` vs today)

These are the only differences the tests and the Chrome test allow for a user whose mode is `on`. With `off` or `shadow`, nothing may differ.

1. A box asked in a wording no legacy rule knew, which the matcher fills from the user's answer (the point of the step).
2. A box the legacy path filled but the matcher leaves, **only** when the matcher's reason is a safety one: `unsure_match`, `confirm_sensitive`, `never_fill`, or a layer-7 veto. Each one is listed in the Chrome test notes.
3. The panel's reasons for boxes left use the new wording (contracts/extension-messages.md section 4).
4. Saves go to `/v1/profile/*` instead of `custom-answers` and `application-profile`. The stored result is the same answer (083's adapters already write the same store).
5. Kept fills from layers 3 to 6 and the AI add user wordings, which later fill at layer 1.
6. The bundle carries `matcher`, derived fields, `job_fields` and `needs_confirm`.
7. A box the legacy path fills after the new path returned `fallback` (D52) is filled exactly as today, but its fill record says `match_layer: legacy`, and a kept one links the wording to the catalog field.

## Rollout

1. Merge PR 1 and PR 2 with the switch `off`. Deploy. Nothing changes for users.
2. Merge PR 3 and PR 4. Deploy, and publish the extension version (0.83.0).
3. Set mode `shadow` for a week. Read the Admin card's shadow summary per system:
   - agreement should be high on standard boxes (name, email, phone, address);
   - every disagreement on a top-20 wording gets looked at: either the legacy path was wrong (fine), or a pattern or vector needs fixing (fix in a follow-up PR, data files only, with a new vector, and the bank test still at no wrong answers).
4. Set mode `pilot` with only the owner's id. Run the Chrome test ([quickstart.md](quickstart.md)). Use it for real applications for a few days. Compare the owner's `verified_rate` by `match_layer` with the legacy week before.
5. After the owner's okay, set mode `on`.
6. AI: only after O1 is settled, set `ai: on` (first in `pilot` for the owner, then for everyone). Watch the Admin card's AI count, cache hits and the breaker.
7. A later spec deletes the legacy classify code, one release after step 5.

## Rollback

Three levels. None needs a deploy, and none loses data.

1. **AI only**: `PUT /v1/admin/profile-matcher {ai: "off"}`. Questions the AI would have taken show "New question". Takes effect at the next resolve call.
2. **Job Catcher's new path**: `PUT /v1/admin/profile-matcher {mode: "off"}` (or `shadow`). Every browser goes back to the legacy path at its next bundle check (60 seconds at most). Wordings and answers saved through the new path stay in the 083 store, which the legacy path's adapters already read.
3. **The schema**: `alembic downgrade g083a1b2c3d4` drops `profile_matcher_shadow` and the two columns. Run it only after level 2. It loses shadow reports and the per-layer fill breakdown, nothing else.

A bad data file is fixed by a PR to the data file alone; the vectors in `match_vectors.json` and the question-bank test must keep passing, with a new vector added for the case that was wrong.

## Code map update (part of PR 4; the exact text to add)

**`backend/app/profile/MANIFEST.md`**: add rows:
- `| matcher.py | The rules matcher (spec 084): eight layers over data/*.json, scores and decisions. RulesMatcher implements interfaces.Matcher. |`
- `| suggest.py | The AI fallback (spec 084): NvidiaSuggester, the owner's key, wordings and labels only, shared cache, rate limit, breaker. |`
- `| matcher_switch.py | The profile_matcher switch (off/shadow/pilot/on, ai) and each user's mode. |`
- `| shadow.py | Shadow reports from Job Catcher: record, summary, 30-day purge. No values. |`
- `| data/ | The matcher's rules as reviewed data: concepts, patterns, attributes, option sets, type compatibility, seed wordings. Validated at load. |`

**`backend/app/models/MANIFEST.md`**: add `profile_matcher_shadow` and the two `fill_box_outcomes` columns.

**`backend/app/api/MANIFEST.md`**: add `GET /v1/profile/match-index`, `POST /v1/profile/form-answers`, `POST /v1/profile/matcher-shadow`, the changed `POST /v1/profile/resolve`, and the admin `profile-matcher` routes.

**`backend/app/services/MANIFEST.md`**: in the `ai_boost` row add "(084: helper `match` and `post_chat` used by `app/profile/suggest.py`)"; in the `allowance` row add "`boost_match`".

**`extension/MANIFEST.md`**: add the row "`src/autofill/profile/` (spec 084): the profile matcher's client: cleaner mirror, exact index, server resolve, values per type, saves, shadow. Used when the bundle's `matcher.mode` is `on`; the classify/ modules it replaces stay for `off`." And in the rows for `classify/profileKeys.js`, `classify/meaningLibrary.js`, `classify/learnMeaning.js` and `resolve.js` add "(legacy path since 084; removed in a later spec)".

**New `extension/src/autofill/profile/MANIFEST.md`**: one row per module from the source tree above, with the rule "`clean.js`, `matchIndex.js`, `match.js` and `values.js` are pure: no `chrome.*`, no DOM, unit-tested."

**`frontend` code map** (`frontend/src/MANIFEST.md` or the components list it keeps): add `components/admin/ProfileMatcherCard.tsx`.

**`docs/architecture.md`**:
- In section 4 (data flow), add: "Matching (spec 084): Job Catcher fills exact wordings from a per-user index at once, and sends every other box on the page to `POST /v1/profile/resolve`, where the rules matcher (attributes, word patterns, near wordings, choices, type checks) decides. Only questions the rules can't place go to the AI, with the wording and choices only. Matches the user keeps become their wordings, and 083's daily job shares them."
- In section 8 (key decisions), add: "**Rules first, AI last, one matcher on the server** → one place to fix a bad match; the AI never fills on its own and never sees an answer."

The coding chat keeps these current with Serena as it edits (handoff.md).
