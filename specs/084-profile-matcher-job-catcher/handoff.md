# Hand-off brief for the coding chat: build spec 084, career profile step two

Start this in a fresh session (`/clear` first), in the job_enhancer repo on `main`, once spec 083's pull requests are merged. If 083 is still open, branch from its last branch (`083-d-shared-codemap`) and rebase when it merges.

## What to build

Spec 084, "Career profile, step two: the answer matcher and Job Catcher's rebuild". All the files are in `specs/084-profile-matcher-job-catcher/`. Copy them in from this folder if they aren't in the repo yet, `data/` and `tools/` included.

Read them in this order: spec.md → research.md (decisions D23 to D52; they are final, don't reopen them) → data-model.md (section 2 is the matcher, step by step) → contracts/api.md → contracts/extension-messages.md → plan.md → tasks.md → quickstart.md.

In short:
- A rules matcher on the server (`backend/app/profile/matcher.py`): eight layers over six reviewed data files, a score and a decision for every question, and strict rules for work authorization, age and location questions.
- An AI fallback (`suggest.py`) with the owner's NVIDIA key, for questions the rules can't place. It sends only the wording and the choice labels, never fills on its own, and ships switched off.
- A wider `POST /v1/profile/resolve`, a per-user match index, a batch save for new form answers, and shadow reports.
- Job Catcher's matching, values and saving rebuilt in `extension/src/autofill/profile/`, used only when the user's mode is `on`. Scan, drivers, option matching, the gate, fill records and Undo stay as they are. Today's classify path stays as the last layer (D52).
- One switch (`off`, `shadow`, `pilot`, `on`, plus `ai`), one migration, one Admin card.

## How to work

1. **Spec Kit**: build from tasks.md in order, one phase at a time. Tick each task (`[X]`) as it lands. If the code contradicts the spec, follow the decisions in research.md, write what you found in research.md under "Notes from the build", and carry on with the closest choice that keeps the decision's intent.
2. **Tests first**: each task starts with its failing test. `data/match_vectors.json` is the matcher's specification and Job Catcher's question bank is its safety test. Never edit a vector or a bank item to make a test pass. When one seems wrong, `tools/proto.py` shows what the spec means; if it still looks wrong, note it and ask the owner. Backend tests run on in-memory SQLite, as in 083. No test may reach NVIDIA: use the fake transport (`ai_boost._transport`).
3. **Serena**: use it to find symbols and references and to make edits. Before changing a call site, check it against the code (research.md "Facts this rests on" was read at commit `c64eb8c`; line numbers may have moved). Keep the code map current as you go: every folder `MANIFEST.md` you touch, the new `extension/src/autofill/profile/MANIFEST.md`, and `docs/architecture.md`, with the exact text in plan.md "Code map update".
4. **Context7**: look up current docs before using an API you haven't already used in this repo: SQLAlchemy 2 async, Alembic, FastAPI, Pydantic v2, httpx, Playwright, vitest, and Chrome extension (MV3) APIs.
5. **Chrome (Claude in Chrome)**: run quickstart.md section 3 (the Chrome test, with the owner in `pilot`) and section 4 (the rollback drill) on a local or staging server. Record a GIF of each page, and attach the GIFs and the list of boxes left to PR 4. Never press a final Submit or Apply, never create an account on a hiring site, and never tick a box that agrees, certifies or signs.
6. **Pull requests**: deliver the four stacked PRs in plan.md, "Delivery" (`084-a-rules-matcher`, `084-b-ai-fallback`, `084-c-job-catcher`, `084-d-shadow-rollout`), each branch cut from the one before. For each one:
   - open it as a draft, with Before/After in the description;
   - review it with `/code-review`, and fix every real finding;
   - make CI green;
   - fix merge conflicts by rebasing on the branch below it;
   - mark it ready.

   **Do not merge any PR until the owner says okay.**
7. **Safety rails**:
   - Never set the `profile_matcher` switch to `pilot` for anyone but the owner, or to `on`, on production. Only the owner does that, after the shadow week and the Chrome test (plan.md, Rollout).
   - Never set `ai` to `on` on production. That waits for the owner and for O1.
   - Never send an answer value, a profile value, a custom field's label, the page's company name or a sensitive question's wording to any AI, log or report. The recording test (T020) must stay green.
   - Never change 083's cleaner, `synonyms_en.json` or `clean_vectors.json` (D23), and never delete the legacy classify code in this spec.

## Done means

- Every task in tasks.md is ticked.
- All 112 vectors pass in Python, and the exact ones in JavaScript.
- The question bank gives no wrong answer (`test_profile_matcher_bank.py` and `npm run score:084`), and `npm run score` is unchanged.
- All suites pass with the switch `off`, `shadow` and `on`.
- The real-page replay fills at least the baseline with no wrong sensitive fill (SC-002).
- The Chrome test passes (SC-007), with GIFs on PR 4.
- The code map is updated.
- Four reviewed PRs are open and waiting for the owner's okay.

## Open item, not yours to settle

O1 (research.md): the owner's NVIDIA key appears to be on the free trial. Before the AI is turned on for anyone but the owner, they need a paid NVIDIA plan, or a decision to keep the fallback off. The build doesn't wait on it: the AI ships switched off, and every test uses a fake transport.
