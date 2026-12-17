# Eval: Answer anywhere (087)

## 1. The full test set (private, never committed)

Location: `local-dev/eval-087/` (git-ignored via `.git/info/exclude`).

| File | What |
|---|---|
| `questions.jsonl` | 818 questions (670 real, 148 synthetic), 483 distinct wordings, 279 meaning clusters |
| `pairs.jsonl` | 995 pairs: 433 same, 562 not-same (156 hand-listed confusable families + company-specific) |
| `build.py` | clusters, hard negatives, paraphrases, fixed seed 87 |
| `extract_live.py` | reads live-085 step logs, keeps label, kind and choices, drops values |
| `proto/pages.json` | 24 page outlines, 15 labeled (267 boxes) |

Rule for "same": one honest answer to A is exactly the right answer to B.
Same subject, same polarity, same unit, same scope, same company for
company-specific questions.

Splits: dev (tuned on) and held-out. The held-out half has been seen once
(v3 fixes) and is no longer blind.

Scoring per pair, both directions:
- **wrong fill**: a not-same pair filled (must be 0);
- **wrong card**: a not-same pair offered as a card;
- **carried**: a same pair filled or carded;
- **filled**: a same pair filled;
- split by `source`, `category`, `sensitive`.

## 2. Blind set (frozen before any tuning)

- Contents: the Workday, Indeed and ZipRecruiter recordings (owner signs in),
  plus new live runs on postings not in the 38 companies above.
- Frozen by T001: a file list and SHA-256 written here before PR 2 starts.
- Opened once, at the release gate. Pass = 0 wrong fills. If it fails, the
  fix is made and a NEW blind set is frozen; the old one becomes dev data.
- Stays in `local-dev/`. Never committed.

Hash: _to be filled by T001_.

## 3. The committed CI subset (public repo)

File: `backend/tests/data/answer_anywhere_pairs.json`.

What may go in:
- synthetic pairs (written by us, no employer wording);
- real wordings seen at **2 or more companies** (generic, such as "Are you
  legally authorized to work in the United States?").

What never goes in:
- `site`, `ats`, `cluster`, `from` or any other provenance;
- a wording seen at only one company (it would show where the owner applied);
- company names (use `<co>`);
- any value, name, email, phone, address, link or file name.

Checks before commit (a test, `test_answer_anywhere_pairs_clean.py`):
- the repo PII scan passes;
- no field outside `{id, a:{text,type,choices}, b:{...}, same, category, sensitive}`;
- no text matches the owner's live values list (run locally from
  `local-dev`, not committed);
- every real wording appears at 2+ companies in `questions.jsonl` (checked
  locally by `local-dev/eval-087/export_ci.py`, which writes the file).

Expected size: about 300 to 400 pairs. The exact count is recorded when
`export_ci.py` runs.

## 4. How the CI gate works

`backend/tests/test_answer_anywhere_gate.py` runs the rules engine (AI off)
over the committed pairs with a synthetic `past()` and asserts:

| Check | Limit |
|---|---|
| Wrong fills | 0 |
| Sensitive fills (any direction) | 0 |
| Wrong cards | ≤ 8% of negatives |
| Filled, carried | ≥ floors set from the product-chain measurement (T213) |

Other gate tests:
- `test_carry_guard_087.py`: 0 of 127 Path M wrong-fill families pass.
- `test_suggest_never_fills_087.py`: no `"ai"` source fills or checks.
- `test_ai_privacy_087.py`: a planted sensitive past wording never appears in
  `status["sent"]`; no value in any request (recording transport).
- `test_answer_anywhere_speed.py`: p95 ≤ 1 s for 50 × 300 (skippable on slow
  CI runners; always run in the 0.1-CPU container before release).
- `/v1/profile/resolve` p95 ≤ 300 ms.
- Postgres migration tests; delete and export tests; saved jobs and résumés
  unchanged.

The gate is a regression gate, not proof. The rules were tuned on dev.
Proof is the blind set and the live run.

## 5. Product-chain measurement (T213)

The number the owner cares about. Run locally:

1. Path L (today's default) on each box.
2. 087 on what Path L leaves, with `past()` exactly as the product builds it
   (all own answers, catalog included; work-history rows skipped).
3. Report carried, filled, wrong fills, wrong cards, by category and source.

Until this runs, no headline fill rate is claimed.

## 6. Speed measurement

`docker run --cpus=0.1 --memory=512m` with the backend image and a local
Postgres holding synthetic data only. 200 users × 300 past rows, 50 boxes a
page, 100 pages. Report p50, p95 and peak RSS. Render is production and is
never used to measure.

## 7. Live run (release)

- Playwright with the real extension build, local server, local Postgres
  (`DATABASE_URL` override), a test persona. Never production. Never Submit.
- Teach on 5 postings. Check 10 other postings across 10 hiring systems.
- Run AI off, then AI on.
- Pass: ≥ 90% of repeat boxes carried (taps included) and 0 wrong over at
  least 150 repeat boxes. With 0 of 150 wrong, the 95% upper bound on the
  wrong rate is 2%.
- Report by category and by source.
- Workday, Indeed and ZipRecruiter: owner signs in. Recordings stay private.
  Workday may keep a draft on the employer side.
