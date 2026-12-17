# Implementation Plan: Answer anywhere (087)

**Branch**: `087-answer-anywhere` (spec only) | **Date**: 2026-12-17 | **Spec**: [spec.md](spec.md)
**Status**: Ready for the owner's go. Not built. Base: origin/main `be99f807`, plus PR #264 (`086-answer-once`, `a0c56d44`).

## Summary

Make #264 safe (PR 1), then put a rules-first engine with hard vetoes behind
its `decide` step (PR 2). Close the two existing wrong-fill paths: a carry
guard on 084 fills (PR 3) and a section-aware check on today's default path
(PR 3b). Add touched-only learning (PR 4), coverage for every site (PR 5) and
AI page mapping for unseen sites as cards only (PR 6).

AI never fills. Rules fill only through four routes with no veto. Everything
else is a card or nothing.

## Technical context

- **Languages**: Python 3.11 (backend), JavaScript ES modules (extension),
  TypeScript and React (panel, Admin).
- **New packages**: none. BM25, IDF cosine and trigram cosine are about 150
  lines of plain Python. No embedding model ships (research D5).
- **Hosting**: Render free, about 0.1 CPU and 512 MB. All speed budgets are
  checked in `docker --cpus=0.1 --memory=512m` with synthetic data. Render
  is production; it is never used to measure.
- **AI**: `nvidia/nemotron-3.5-bolt-e4b` only, no backup model. Strict
  `json_schema` reply, temperature 0.
- **Scale**: owner plus friends (under 100 users). Personal learning is the
  main lever. Shared links and maps will rarely reach 3 people.

## Architecture

```
extension                                 server
---------                                 ------
scan page -> box context                  POST /v1/profile/resolve (084)
 (kind, choices, section, row,              + carry_guard (PR 3)
  autocomplete, dial flag,
  sanitized neighbour labels)
       |                                  POST /v1/answers/answer-once  (rules, <1 s)
       +------------------------------->    past() (all own answers, marked)
       |                                    answer_anywhere.read  (LRU)
       |                                    answer_anywhere.shortlist (BM25 top 20)
       |                                    answer_anywhere.decide (veto/block/route)
       |                                    read.own_values (values, last)
       |   fills + cards  <-------------+
       |                                  POST /v1/answers/answer-once/ai (cards, 8 s)
       +------------------------------->    misses + cards only, non-sensitive
       |   more cards     <-------------+    shared bucket, 1 cap unit/page
       |
 review list (086 C): every box + source + Undo
 read-back (touched only) -> storage.session -> background flush
       |                                  POST /v1/answers/answer-once/verdict
       +------------------------------->    pairs: same/different, by you/ai,
                                            confirmations, soft, card_only
unseen site (PR 6):
 mapPacket (sanitized outline) -------->  POST /v1/fill-map (sanitize again,
   cards <------------------------------    AI, local checks, cards only)
```

### Decide, in order

1. Skip: hidden box, repeatable section (085 owns it), secret.
2. For each shortlisted past answer: any veto (spec FR-5) drops it.
3. Remaining candidates with different values → card showing both.
4. Block (FR-6) → card at most.
5. Bare label rule (FR-7), even on exact wording.
6. Fill route (a)–(d) → fill. Second-confirmation (FR-8) and strict
   sensitive (FR-9) rules apply to (d).
7. Similarity ≥ 0.50 → card. Else nothing.
8. Precedence across sources (FR-10). Disagreement → card.

## Files

### Backend
| File | New or changed | What |
|---|---|---|
| `backend/app/profile/answer_anywhere/__init__.py` | new | `run_rules(boxes, past, ctx)` |
| `backend/app/profile/answer_anywhere/read.py` | new | concept tokens, slots, process-wide LRU (≤ 20k, employer text only) |
| `backend/app/profile/answer_anywhere/score.py` | new | IDF cosine, trigram cosine, choice overlap |
| `backend/app/profile/answer_anywhere/shortlist.py` | new | BM25 top 20 |
| `backend/app/profile/answer_anywhere/decide.py` | new | vetoes, blocks, routes, bare labels, precedence |
| `backend/app/profile/data/lexicon_087_en.json` | new | phrases to concept tokens, slot words (adds to `concepts_en.json`, read only) |
| `backend/app/profile/data/idf_087_en.json` | new | static IDF table, versioned |
| `backend/scripts/build_idf_087.py` | new | builds the IDF from catalog examples, synthetic and generic public wordings only |
| `backend/app/profile/answer_once.py` (#264) | changed | AI card-only, two-phase, sensitive out of shortlists, widened `past()`, byte-capped `_PAST_CACHE` with readings and BM25 index, hook to `answer_anywhere` |
| `backend/app/profile/answer_once_guard.py` (#264) | changed | Family Name; Singapore citizen / PR; visa words; how-heard rule |
| `backend/app/api/v1/answer_once.py` (#264) | changed | `POST /answer-once/ai`; verdict gains second-confirm, soft, card_only |
| `backend/app/profile/suggest.py` | changed | sure AI answer → `ask`, never `check` |
| `backend/app/services/ai_boost.py` | changed | `post_chat(..., response_format=None, temperature=None)` opt-in; exception logged by type name only |
| `backend/app/services/ai_bucket.py` | new | one shared token bucket (< 40/min), priority map > checker > suggest; breaker on 403/429 |
| `backend/app/profile/carry_guard.py` | new | vetoes on 084 fills; fails closed without the slot reader |
| `backend/app/profile/shared_pairs.py` | new | k ≥ 3 users, 0 rejects, `votes.py` ages |
| `backend/app/profile/fill_map.py`, `map_sanitize.py` | new | AI page map, server sanitizer, local checks |
| `backend/app/api/v1/fill_map.py` | new | `POST /v1/fill-map`, admin promote to `FieldRule` |
| `backend/alembic/versions/<new>_answer_anywhere.py` | new | additive only (below) |
| `backend/app/api/v1/users.py` | changed | delete and export include new tables |

### Extension
| File | New or changed | What |
|---|---|---|
| `extension/src/autofill/boxContext.js` | new | section heading, row index, autocomplete, dial flag, sanitized neighbour labels |
| `extension/src/autofill/answerOnce.js`, `extension/src/background/answerOnce.js` (#264) | changed | two-phase calls; cards added as they arrive |
| `extension/src/autofill/readBack.js` | new | touched-only read-back with page-load snapshot |
| `extension/src/background/learnQueue.js` | new | `chrome.storage.session` queue, flush, `safeSend` + orphan check |
| `extension/src/autofill/fillRecord.js` | changed | SOURCES add `answer_anywhere`, `pair`, `ai_map` |
| `extension/src/autofill/classify/answers.js` | changed (PR 3b, only if needed) | veto subset |
| `extension/src/autofill/classify/carryVeto.js` | new (PR 3b) | JS port of the veto subset |
| `extension/src/autofill/fitChoice.js` | new | value to choice, parent lists first |
| `extension/src/autofill/classify/dial.js`, `visible.js`, `drivers/*` | changed | dial code, hidden boxes, group labels |
| `extension/src/autofill/mapPacket.js` | new | page outline, sanitized |
| `extension/panel/src/views/Review.tsx`, `lib/sources.ts` | changed | "filled because you said same", Undo, "Update your profile?" |
| `extension/panel/src/components/AnswerOnceCard.tsx` (#264) | changed | both wordings, differing words highlighted |

## Data (one additive migration per PR that needs it)

- `profile_meaning_pairs` (#264) gains: `confirmations int default 0`,
  `confirm_sites text[]` (hashed company keys), `soft bool default false`,
  `card_only bool default false`, `from_ai bool default false`.
- `shared_meaning_pairs` (PR 4): `cleaned_a`, `cleaned_b`, `users int`,
  `rejects int`. No user id. No value.
- `fill_maps` (PR 6): `user_id` (nullable for shared), `scope` (ATS id or
  hashed host), `fingerprint`, `key`, `widget`, `confirmed bool`,
  `agree int`, `fails int`, `expires_at`.
- All per-user rows: `ON DELETE CASCADE` and in the data export.
- One alembic head after rebasing on 086 B and C. Migration tests run on
  Postgres, not only SQLite.

## Switches

- `answer_once_switch.py` (#264): the rules engine is `pilot` (owner only)
  until the release gate.
- AI checker: follows the user's Smart boost (on by default, #261), card only,
  with an admin global kill.
- AI mapping: its own `fill_map` key in the same switch, `pilot`.
- The switch is read again at call time, not only at page start.

## Security rules

- To AI: wordings, choice labels, handles only. `<company>`, `strip_pii` and
  `sealed` run on everything.
- Sensitive and private wordings are filtered locally before sending,
  including citizen, permanent resident and visa words. A box is not sent at
  all if it or any candidate is sensitive.
- The AI reply must pick a handle from that question's own shortlist.
  Anything else becomes none.
- Logs: counts, model, milliseconds, outcome. Exceptions by type name only.
- Map packets: sanitized in the extension and again on the server. Text
  holding a value, file name, email or number is dropped.
- Shared wordings: sanitized on the server, shared only after 3+ distinct
  users saw that exact text.
- Live runs override `DATABASE_URL` to a local Postgres. `backend/.env` points
  at production and is never used for runs.

## Performance budgets

| What | Budget | Where measured |
|---|---|---|
| Rules phase, 50 boxes × 300 past | p95 ≤ 1 s | docker 0.1 CPU, 512 MB, synthetic |
| Same, laptop | ≤ 400 ms | laptop |
| `/v1/profile/resolve` with carry guard | p95 ≤ 300 ms | CI and docker 0.1 CPU |
| AI phase | 8 s deadline, ≤ 2 checker calls | fake transport in CI |
| AI map | 20 s deadline, median 12.6 s measured | real key, local |
| `_PAST_CACHE` | ≤ 40 MB | 200 synthetic users × 300 rows, peak RSS |

If the rules phase misses 1 s on 0.1 CPU, the matching moves into the
extension (wordings only); the server only reads values for the picks.

## PR split

| PR | Branch | Scope | Depends on |
|---|---|---|---|
| 1 | `087-1-safe-264` (on `086-answer-once`) | AI card-only; two-phase API; `post_chat` schema and temperature; cap per page; shared bucket; guard fixes; `suggest.py` AI → ask; sensitive out of AI shortlists; measure AI on top of A | — |
| 2 | `087-2-rules-engine` | `answer_anywhere/`, lexicon, static IDF, bare labels, route (d), widened `past()`, reading LRU, section and row skip, stale and value-conflict blocks, `boxContext.js`, CI gate, product-chain eval | 1 |
| 3 | `087-3-carry-guard` | `carry_guard.py`, all 127, fails closed | 2 |
| 3b | `087-3b-path-l` | section-aware Path L eval; port vetoes if any wrong fill | 2 |
| 4 | `087-4-learning` | read-back, learn queue, Use it / Not the same / edit / implicit link, 086 C buttons, shared pairs, SOURCES, delete and export | 1 |
| 5 | `087-5-coverage` | `fitChoice.js`, dial code, hidden boxes, group labels, frames, every box in review | — |
| 6 | `087-6-ai-mapping` | `mapPacket.js`, server sanitizer, `fill_map.py`, fingerprints with options, owner promotion, `ai_map` source | 1 |

### Files each PR owns (no two PRs edit the same file in parallel)

- **PR 1**: `answer_once.py` (AI part only), `answer_once_guard.py`,
  `api/v1/answer_once.py`, `suggest.py`, `ai_boost.py`, `ai_bucket.py`,
  `extension/src/background/answerOnce.js`, `extension/src/autofill/answerOnce.js`,
  `backend/scripts/check_answer_once.py`, tests `test_answer_once_safe_087.py`,
  `test_ai_bucket_087.py`, `test_suggest_never_fills_087.py`,
  `test_ai_privacy_087.py`.
- **PR 2**: `backend/app/profile/answer_anywhere/*`, `data/lexicon_087_en.json`,
  `data/idf_087_en.json`, `scripts/build_idf_087.py`,
  `scripts/bench_answer_anywhere.py`, `answer_once.py` (`past()`, cache,
  decide hook), `extension/src/autofill/boxContext.js`, tests
  `test_answer_anywhere_*.py`, `tests/data/answer_anywhere_pairs.json`.
- **PR 3**: `carry_guard.py`, the call in `api/v1/profile.py` resolve,
  `tests/test_carry_guard_087.py`, `tests/data/carry_guard_families.json`.
- **PR 3b**: `extension/test/path-l-section-087.spec.js`,
  `extension/src/autofill/classify/carryVeto.js`, `classify/answers.js`.
- **PR 4**: `readBack.js`, `background/learnQueue.js`, `fillRecord.js`,
  `shared_pairs.py`, verdict route in `api/v1/answer_once.py` (after PR 1
  merges), `users.py`, panel `Review.tsx`, `lib/sources.ts`,
  `AnswerOnceCard.tsx`, `background/reviewLog.js`, migration A.
- **PR 5**: `fitChoice.js`, `classify/dial.js`, `visible.js`, `drivers/*`,
  `manifest.json` (frames only), `autofill/review.js`.
- **PR 6**: `mapPacket.js`, `fill_map.py`, `map_sanitize.py`,
  `api/v1/fill_map.py`, migration B, Admin promote card
  `frontend/src/components/admin/FillMapsCard.tsx`.

## Release gate

- CI green (gate tests in [eval.md](eval.md)).
- 0 wrong fills on the new blind set.
- Live run ≥ 90% carried, 0 wrong over ≥ 150 repeats, AI off and on.
- Speed inside budget in the 0.1-CPU container.

Only then do the 084, 086 A and 087 switches leave the owner pilot.

## Constitution check

| Principle | Check | Status |
|---|---|---|
| Portfolio quality | Measured design: 995-pair eval, blind set, CI gate, speed in a constrained container | Pass |
| User-centric | The owner's own goal; one-tap cards; review before Submit | Pass |
| AI | Optional; cards only; shared bucket; app works without it | Pass |
| Security and privacy | No value or sensitive wording to AI; planted-value tests; delete and export | Pass |
| Tests | Every task test-first; Postgres migration tests | Pass |
| Clean architecture | One engine package; extension sends context, server decides | Pass |
| Simplicity | No new packages, no embedding model, data files for word knowledge | Pass |
