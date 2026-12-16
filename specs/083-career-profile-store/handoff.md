# Hand-off brief for the coding chat: build spec 083, career profile step one

Start this in a fresh session (`/clear` first), in the job_enhancer repo on `main`.

## What to build

Spec 083, "Career profile, step one: one profile and one answer store". All the files are in `specs/083-career-profile-store/`. Copy them in from this folder if they aren't in the repo yet.

Read them in this order: spec.md → research.md (decisions D1 to D22; they are final, don't reopen them) → data-model.md → contracts/api.md → readers-writers.md → plan.md → tasks.md → quickstart.md.

In short: one fixed field catalog, one answer store (five tables), a lossless import with a dry run and a write-back rollback, every backend reader and writer behind a profile service, the old endpoints kept as adapters, `/v1/profile` search-and-fix routes, and the interfaces for steps 2 to 4. No frontend or extension code changes in this step.

## How to work

1. **Spec Kit**: build from tasks.md in order, one phase at a time. Tick each task (`[X]`) as it lands. If something in the code contradicts the spec, follow the decisions in research.md, write down what you found in the spec's research.md under "Notes from the build", and carry on with the closest choice that keeps the decision's intent.
2. **Tests first**: each task starts with its failing test. Backend tests run on in-memory SQLite, so use the JSON type, and give partial indexes both `sqlite_where` and `postgresql_where`.
3. **Serena**: use it to find symbols and references and to make edits. Before changing a reader or writer, check its row in readers-writers.md against the code (line numbers may have moved since commit `aaae2d4`). Keep the code map current as you go: every folder `MANIFEST.md` you touch, the new `backend/app/profile/MANIFEST.md`, and `docs/architecture.md`, with the exact text in plan.md "Code map update".
4. **Context7**: look up current docs before using SQLAlchemy 2 async, Alembic (partial indexes, batch mode on SQLite), FastAPI or Pydantic v2 APIs you haven't already used in this repo.
5. **Chrome (Claude in Chrome)**: run quickstart.md section 3 (Job Catcher filling from the store, and the Me pages) and section 4 (the rollback drill) on a local or staging server. Record a GIF of each, and attach the GIFs and screenshots to the PR.
6. **Pull requests**: deliver the four PRs in plan.md, "Delivery". For each one:
   - open it as a draft, with Before/After in the description;
   - review it with `/code-review`, and fix every real finding;
   - make CI green;
   - fix merge conflicts by rebasing on `main`;
   - mark it ready.

   **Do not merge any PR until the owner says okay.**
7. **Safety rails**:
   - Never run `apply` or switch `profile_store` to `on` on production. Only the owner does that, after the dry-run review (plan.md, Rollout).
   - Never delete or empty a legacy table.
   - Never send a sensitive field, a forgotten answer or a secret to any AI, log or report.

## Done means

- Every task in tasks.md is ticked.
- All suites pass with the switch off and on.
- The Chrome test passes (SC-004), with GIFs on PR 3.
- The code map is updated.
- Four reviewed PRs are open and waiting for the owner's okay.

## Open item, not yours to settle

The owner's NVIDIA plan (research.md O1) matters only for the AI fallback in step 2. Step one sends nothing to any AI, so it doesn't block this build.
