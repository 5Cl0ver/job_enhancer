# Research and decisions: Answer anywhere (087)

**Spec**: [spec.md](spec.md) | **Date**: 2026-12-17 | **Repo read at**: origin/main `34eda328` (research), `be99f807` (spec base); PR #264 at `a0c56d44`

All numbers below come from the git-ignored test set in
`local-dev/eval-087/` (see [eval.md](eval.md)) and the prototypes in
`local-dev/eval-087/proto/`. Nothing here was run against production.

## 1. The test set

- 995 pairs, 818 questions (670 real, 148 synthetic), 433 same and 562
  not-same. 307 pairs (31%) have a synthetic side.
- Every pair is scored both ways: 866 positive and 1,124 negative directions.
- Real questions: live 085 runs at 38 companies on 14 hiring systems, plus 7
  real Workday questions from 2 recorded fixtures.
- 0 real Indeed or ZipRecruiter questions. Synthetic: 29 Workday, 36 Indeed,
  16 ZipRecruiter.
- Page mapping: 24 page outlines, 15 hand-labeled (267 boxes).

## 2. Methods compared (AI off unless stated)

Source files: `proto/out/baseline_summary.json`, `pathL.json`, `pathM.json`,
`ao264.json`, `ao264_ai*.json`, `retrieval.json`, `proto/results_v1.json` to
`results_v3.json`, `proto/b/out/`.

| Setup | Carried | Filled | Wrong fills | Wrong cards |
|---|---|---|---|---|
| Main Path L (today's default) | 47.3% | 46.0% | **51 / 1,124 (4.5%)** | 2 |
| Main Path M (084 matcher on) | 63.3% | 62.2% | **127 / 1,124 (11.3%)**, 69 sensitive | 3 |
| #264, AI off | 15.4% | 0% | 0 | 56 |
| #264, AI on (60 s timeout, not the 4 s product deadline) | 31.4% | 25.6% | **103 (9.2%)**; AI fills 68% right | 167 |
| Exact cleaned wording | 7.0% (held out) | 7.0% | 0 | 0 |
| Prototype B, bge-small embedding (other split, 402 positives) | 58.7% | 10.0% | 0 / 548 | 76 / 548 |
| **Prototype A v3, rules only** | **75.3%** (held out, seen once) | **46.7%** | **8 / 540 blind v1** (one family, fixed); 0 / 540 v3 | 52 / 540 (9.6%) |

How to read A's numbers honestly:
- v1 was blind and made 8 wrong fills out of 540. v3 made 0, but v3 was fixed
  after seeing the held-out half. The held-out half is no longer blind. The
  honest rate is about one wrong family per 500 unseen pairs.
- A vs B is indicative only: different held-out splits (454 vs 402
  positives).
- A's 46.7% fill includes 76 work-history fills (085 owns those boxes now) and
  96 contact and links fills the product reaches by other paths. Without the
  work-history fills, held-out fill is 136 / 370 = **36.8%**.
- "Tap learning can turn up to 28.6% into fills" is an upper bound: it assumes
  every right card is tapped and no wrong card is. Wrong cards are 9.6%.
- Misses: 112 of 454 held-out positives (24.7%).

## 3. Finding the right past question

`retrieval.json`, 609 queries:

| Method | Top 1 | Top 5 | Hard (206) top 5 |
|---|---|---|---|
| Jaccard over cleaned tokens | 552 (90.6%) | 583 (95.7%) | 180 (87.4%) |
| 084 near | 541 | 567 | 164 |
| #264 score | 556 | 586 | 183 |
| #264 short list | 372 | 391 | 96 |

Finding the candidate is solved. Deciding is the hard part.

## 4. What AI and embeddings can and cannot do

- The AI said "sure, same" on 26% of hard negatives. No AI score opens a fill.
- bge-small scored "willing" vs "unwilling" at 0.939 cosine. No embedding
  score opens a fill.
- Strict `json_schema` replies: 0 of 70 broken, **in prototypes only**.
  Product `post_chat` today sends temperature 0.2 and no `response_format`.
- Injection tests on page mapping: 0 values written, 0 actions taken; keys
  moved on 20 of 157 boxes. The card-only rule contains that.

## 5. AI page mapping (unseen sites)

15 labeled pages, 267 boxes:

| Step | Boxes read right |
|---|---|
| Rules only | 183 (69%) |
| Rules → AI map → local checks | 221 (83%) |

After local checks: wrong AI cards 2 of 66, AI fills 0, over-blocks 18.
Median 12.6 s per page. Repeat-match rate of a kind + label fingerprint: 95%
(will drop once options and neighbour hints are added; re-measure).

## 6. How other products do it (outside sources)

- **Chrome Autofill** gives every form and field a hash signature, used "for
  query and voting purposes". A server model returns a field type, and Chrome
  combines it with local heuristics, preferring heuristics for some newer
  types. Each prediction records its source (heuristic, server, override).
  Sources: [forms_classifications.proto](https://chromium.googlesource.com/chromium/src.git/+/main/components/optimization_guide/proto/features/forms_classifications.proto),
  [autofill_field.h](https://chromium.googlesource.com/chromium/src/+/HEAD/components/autofill/core/browser/autofill_field.h),
  [autofill_field.cc](https://chromium.googlesource.com/chromium/src/+/main/components/autofill/core/browser/autofill_field.cc).
- A Google patent describes crowdsourcing plus machine learning to label
  form elements: [US 11080597](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/11080597).
  Design intent, not confirmed deployed behavior.
- Research prototype: server-side field-label prediction from HTML features,
  [arXiv 1912.08809](https://arxiv.org/pdf/1912.08809).
- **Simplify Copilot** says it reads the questions, matches them to profile
  data, uses AI to draft job-specific answers, and saves unique answers for
  reuse when "the same question" appears. On unsupported pages users send an
  autofill request with the URL. No technical detail is public.
  Sources: [simplify.jobs/md/copilot](https://simplify.jobs/md/copilot),
  [help: using Copilot](https://help.simplify.jobs/articles/2415391-using-copilot-to-autofill-applications),
  [help: autofill not supported](https://help.simplify.jobs/articles/8717287-autofill-not-supported).

What 087 takes from this: signatures per field and form (our fingerprint),
local heuristics first with a remote suggestion on top (rules then AI map),
the source of every prediction kept (fillRecord SOURCES), and crowd agreement
before sharing (k ≥ 3). What 087 does not copy: a server model that fills on
its own. At our scale (owner plus friends) there is not enough crowd data,
so the user's own confirmation and owner promotion stand in for votes.

## 7. Decisions

**D1. Hard vetoes decide; scores only rank.** A carries the most and fills
the most because of vetoes. Neither AI nor embeddings separate polarity,
company, level or tense reliably (section 4).

**D2. AI never fills.** It raises misses to cards and ranks cards. #264 with
AI on is 9.2% wrong; 084's sure-AI `check` path is closed too
(`suggest.py:_ai_match`).

**D3. Four fill routes only** (spec FR-4). Route (d), the user's own link, is
new: #264 never consulted a confirmed pair in `decide(v=None)`.

**D4. Second confirmation for weak links.** One careless tap must not become a
permanent wrong fill. Wrong cards are 9.6% (A) and 167 (#264 AI on).

**D5. No embedding model ships.** B is no safer than A for fills (10.0%
filled) and needs memory Render free does not have (512 MB).

**D6. Static IDF table.** Built from catalog examples, synthetic and generic
public wordings. Never from users' data or the eval set, so it cannot leak
and cannot overfit the gate.

**D7. Matching on the server, with a fallback.** Values stay on the server.
If p95 > 1 s on 0.1 CPU, the matching moves to the extension (wordings only).

**D8. Two-phase API.** The extension waits 5 s; AI needs about 8 s. Rules
return in under 1 s; AI cards arrive after.

**D9. One shared AI bucket, one cap unit per page.** Groups of 3 meant about 7
calls a page and 7 cap units. All helpers share one 40-a-minute key; 3 to 4
pages a minute would hit 429.

**D10. Work-history rows are 085's.** One value per field key would put job
1's title into row 2.

**D11. Company key, never host.** boards.greenhouse.io and jobs.lever.co
host every company under one name.

**D12. Read-back learns only what the user did.** Otherwise it learns site
defaults and launders Job Catcher's own wrong fills into "typed" answers.

**D13. The rules engine is pilot until the release gate.** The AI checker
follows Smart boost (on by default per #261), cards only.

**D14. Sharing will rarely fire.** k ≥ 3 users with 7-day accounts on the same
wording or layout is uncommon at our scale. Personal learning is the lever.

## 8. Not measured yet (targets, not results)

- The product chain: Path L, then 087 on what is left, with the product's
  `past()`. This sets the headline number and the CI floors.
- AI on top of A (PR 1, T110). Ships off if < 3 points carried or wrong cards
  > 10%.
- "BM25 makes it about 10x faster" and "groups of 3 × 3": targets.
- Any timing on 0.1 CPU. Laptop timings: 11 ms per cold box read, 1.4 s for
  50 boxes before caching.
- The fingerprint repeat rate with options and neighbour hints.

## 9. Carry guard (PR 3, measured 2026-12-17)

`backend/app/profile/carry_guard.py`, run on both sides as the product does
(a box the guard stops never names its field at `resolve`, and its typed
answer never settles into that field). Same Path M model as section 2,
local only (`local-dev/eval-087/pr3/pathM_guard.py`, counts only):

| | Before | With the guard |
|---|---|---|
| Wrong fills (of 1,124 negatives) | 127 | **0** |
| Right carries (of 866 positives) | 539 | 531 (**-8**) |
| Cards (pos / neg) | 9 / 3 | 9 / 2 |

The 127 by family (first side that stops it): pay period 4, pay total 10,
pay currency 8, clearance yes/no vs level 8, clearance now vs ever held 8,
clearance willing vs eligible 4, commercial licence 6, licence and a car 6,
sponsorship now only 5, sponsorship to stay where you live 4, authorized in
another country 6, military vs protected veteran 8, home or other phone 8,
current vs most recent company 8, one language's level 4, degree level 4,
bare "Start date" 6, travel yes/no vs percentage 4, can pass vs willing
(drug test) 2, background check plus drug screen 2, a company's own question
kept for everywhere 10, a near match of the user's own question that
differs by a word 2. The 10 named families of T002 hold 97; the other 30
are the last six.

The 8 right carries lost (the limit T301 sets): a work-rights wording
"without sponsorship" with no future word, read as now only (2), the same degree level asked twice (2), military experience
asked twice (2), a long optional-summary wording that differs by a word (2).
None was a fill the guard could keep without also keeping a measured wrong
one.

The synthetic families (`tests/data/carry_guard_families.json`, 57 pairs)
are the CI gate: every wrong pair stopped by its named family, every right
pair still carried both ways.

Speed: the guard is about 2 ms for 100 questions (p95, laptop; 17 ms cold).
`/v1/profile/resolve` for 100 questions: p95 40 ms on the laptop. In
`docker --cpus=0.1 --memory=512m`: whole route p95 about 390 ms, the same
with and without the guard (origin/main 395 / 301 ms, this branch 393 /
389 ms, two runs each). The 300 ms budget at 0.1 CPU was already missed
before this PR; the matcher, not the guard, is the cost.

Review (same day): made-up wordings the matcher still named a field for and
the guard let through, each now stopped and tested
(`test_review_gaps_are_stopped`): pay by the hour written short or in a
note ("per hr", "(hr)", "/h", "p/h", "Note: hourly"), a past job's pay
("previous salary" as today's pay, "salary at your most recent job" as the
pay you want), someone else's LinkedIn or contact (a reference's, a
manager's), a detail of the current employer (its phone, email, location)
given the company name, and the job's city or state given your home one.
The private set is unchanged: wrong 0, right carries 531.

