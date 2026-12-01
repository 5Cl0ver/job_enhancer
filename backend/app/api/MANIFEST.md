# API Manifest (`backend/app/api/`)

FastAPI routers. Assembled in `v1/router.py` and mounted in `app/main.py`.
Base path: **`/v1`**. All routes require auth (`CurrentUser`) unless noted.

| Module | Prefix | Key endpoints |
|---|---|---|
| `v1/jobs.py` | `/jobs` | `GET /jobs/?q=…` (search + dedupe), `GET /jobs/{id}` |
| `v1/saved_jobs.py` | `/saved-jobs` | list / create / `PATCH` / `DELETE` (filters: collection, stage, archived); `PUT /saved-jobs/{id}/cover-letter` (the job's cover letter or none, spec 031) |
| `v1/collections.py` | `/collections` | full CRUD; `DELETE` blocked for `is_default` |
| `v1/tracker.py` | `/pipeline-stages` | stage CRUD + `POST /move` (Kanban) |
| `v1/saved_searches.py` | `/saved-searches` | save/list/delete searches, new-matches feed, mark-seen (FR-024) |
| `v1/analytics.py` | `/analytics` | `GET /analytics/summary` (totals + 8-week activity) |
| `v1/email.py` (job emails) | `/email` | `POST/GET /email/recheck` (re-check N days in the background), `POST /email/job-emails/seen`, `GET /email/job-emails/unseen`, `GET /email/new`, `GET /email/looked-at`, `POST /email/events/{id}/keep` (spec 027);  `GET /email/job-emails?job_listing_id=` (one job's emails) · `GET /email/job-emails/latest` (for every saved job with emails, the one behind its stage: one request for the whole board). Each event carries `mail_link` (the message itself in webmail when it can be named) and `mail_search_link` |
| `v1/ai.py` (resumes) | `/ai` | `GET /ai/resumes/{id}/file` (view one of your resumes in the browser) · `GET /ai/resumes/{id}/skills` (skills the resume names, as it writes them, to pre-fill a resume type; word list, no AI) |
| `v1/attention.py` | `/attention` | `GET /attention` (counts for the nav badges: email updates to review, Scout picks, and `bugs_new` for the owner (spec 032); to-do counts reserved) |
| `v1/bots.py` | `/bots` | Job Bots (spec 046): `GET/POST /bots`, `PATCH/DELETE /bots/{id}`, `POST /bots/{id}/runs` (start), `POST /bots/runs/{id}/stop`, `GET /bots/runs/{id}` (stats, drops by reason, needs you), `GET /bots/runs/{id}/drops?reason=`, `GET /bots/health`, `POST /bots/health/{site}/continue`, `GET/POST/DELETE /bots/companies`, `GET /bots/sources`; Job Catcher's work orders (pass or session): `GET /bots/work`, `POST /bots/work/{order}/rows|posting|problem|done` |
| `v1/scout.py` | `/scout` | Claude Scout: `GET/POST /scout/tracks`, `PATCH/DELETE /scout/tracks/{id}`; `GET/POST /scout/missions`, `PATCH/DELETE /scout/missions/{id}`, `POST /scout/missions/{id}/runs` (Start); `GET /scout/runs`, `GET /scout/runs/active` (extension), `GET /scout/runs/{id}`, `POST /scout/runs/{id}/stop`; `POST /scout/captures` (extension page copy) |
| `v1/ai.py` | `/ai` | `POST /ai/resumes` (upload; `?make_active=false` keeps the main resume), `GET /ai/resumes`, `POST /ai/generate` (5/min), `GET /ai/documents` (list, optional `?job_listing_id=`), `GET/PATCH /ai/documents/{id}`, `GET /ai/documents/{id}/pdf` (a cover letter: its letter PDF, spec 031), `GET /ai/cover-letters` (the user's letters with their jobs) |
| `v1/users.py` | `/users` | `GET/PATCH /users/me`, `GET /users/me/export` (includes the sites to skip), `DELETE /users/me` |
| `v1/resume_builder.py` | `/saved-jobs` | Résumé builder (spec 047 B), owner only, no AI: `POST /{id}/resume/build {on?, order?}` → preview (Markdown, `pdf_base64`, pages, match `before`/`after`, `groups`, `picks` with on/off and reasons, `file_name`, `layout_problem`, `notes`; 40/min); `POST /{id}/resume/build/approve {on?, order?}` → the job's résumé via `apply_resume.save_for_job` (pieces read again first when the master changed; `model_used="builder"`, file named by the job's title; approving again updates the same résumé; 10/min). 400 no master, 404 not yours, 422 too short to be a résumé or the no-invention check failed (nothing saved) |
| `v1/resume_pieces.py` | `/resume-pieces` | Résumé pieces (spec 047 A), owner only: `GET` (the master's pieces in résumé order + `master` + `stale`; reads the master the first time), `POST /import` (read it again: edits, skills, on/off and order kept; `result` {added, kept, removed, set_aside}; 400 no master), `DELETE /{id}` (only a piece set aside as not in the master anymore; else 400), `PATCH /{id} {text?, tags?, default_on?, move?: up\|down}` (all-or-nothing; 400 new text or off on a locked fact, skills on a piece that has none, empty or too long; 404 not yours) |
| `v1/skipped_sites.py` | `/skipped-sites` | Sites to skip (spec 024), owner only: `GET` (newest first), `POST {site, confirm?}` (201 added, 200 already there, 400 not a site / over 100, 409 `needs_confirm` for a site Scout searches), `DELETE /{id}`, `GET /suggestions` |
| `v1/admin.py` | `/admin` | `GET /admin/{stats,health,users}`, allowances — requires `role=admin` |
| `v1/admin_bugs.py` | `/admin/bugs` | Bugs & ideas (spec 032), owner only (403 for anyone else): `GET` (one tab, filters, search, priority order, counts), `POST` (add), `POST /bulk`, `GET/PATCH/DELETE /{id}`, `POST /{id}/notes`, `POST/DELETE /{id}/links[/{other_id}]`, `POST /{id}/merge`, `POST /{id}/split/{event_id}`. Replaced spec 030's `/admin/apply-problems`; `POST` also returns `similar` (up to 3 open reports with a close title, part B); screenshots: `POST /{id}/shots` (raw JPEG/PNG/WebP, magic bytes checked, ≤1 MB → 413, wrong type → 415, 3 a report → 409), `GET /shots/{shot_id}` (`Cache-Control: private, no-store`), `DELETE /shots/{shot_id}` |
| `v1/bugs.py` | `/bugs` | `POST /bugs/caught` (spec 032 part B): a crash or Job Catcher failure from anyone signed in or a Job Catcher pass; 20/minute per person; `202 {kept}`; never stores who, never returns the report; new ones capped apart from the server's (20 an hour in all, 5 per sender), then only the "too many" report counts them. `POST /bugs/report` (spec 044): anyone's "Report a problem" (app or Job Catcher pass), scrubbed, 5/minute and 10/hour per person, kept as source `user` with the reporter's id in its context; `201 {sent}`, nothing read back |
| `v1/auth.py` | — | auth helpers/routes (see file) |
| `v1/router.py` | — | aggregates all routers under `/v1` |
| `v1/apply.py` | `/v1/apply/*` (the app: start (with a picked résumé, spec 025), open, runs for a job, one run, answers, help-done, resume-decision, decision, sent, stop, photos; Job Catcher with its pass: active, claim, photo, result, event, live (spec 026); spec 033: fixes (add, `PATCH` / `DELETE fixes/{id}`, `fixes/send` = Send now), continue (Page by page), `PATCH mode`; start takes `mode`; spec 036: a 409 on start also carries `open_title` / `open_company`) and `/v1/profile-facts` (list, edit, delete) — spec 022 |

## Auth pattern (`middleware/auth.py`)
- **`CurrentUser`** — verifies the Supabase **ES256** token via the project **JWKS**; lazy-creates the User on first login.
- **`AdminUser`** — `CurrentUser` + `role == "admin"` (else 403).

## Rate limits (slowapi)
- Default **60/min**; `POST /ai/generate` **5/min**.

**How this folder connects:** routers validate with `schemas/*`, call
`services/*` for logic, depend on `middleware/auth.py`.
