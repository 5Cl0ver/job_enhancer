# Contract: Bots API (app ↔ server)

All routes need the user's session; everything is scoped to the user.

| Method | Path | Body / result |
|---|---|---|
| GET | /v1/bots | list of bots with next run time and last run summary |
| POST | /v1/bots | create (fields in data-model) → bot |
| PATCH | /v1/bots/{id} | edit / pause |
| DELETE | /v1/bots/{id} | delete (runs kept in history) |
| POST | /v1/bots/{id}/runs | start now → run (driver bot) |
| POST | /v1/bots/runs/{run_id}/stop | stop |
| GET | /v1/bots/runs/{run_id} | run with stats, drops by reason, needs-you items |
| GET | /v1/bots/runs/{run_id}/drops?reason= | dropped jobs with reasons |
| GET | /v1/bots/health | site health per site |
| POST | /v1/bots/health/{site}/continue | user cleared a check → resume that site |
| GET/POST/DELETE | /v1/bots/companies | company feeds the user follows |

Validation: lengths capped; limits clamped to safe ranges; LinkedIn can only be turned on by the user; schedule times validated per time zone. Rate limits per user on start/stop.

# Contract: Work orders (server ↔ Job Catcher)

Job Catcher (pass or session auth) polls while Chrome is open and a bot run is active.

| Method | Path | Notes |
|---|---|---|
| GET | /v1/bots/work | next work order for this user, or none (queued, or taken but not reported on or asked about for 5 min) |
| GET | /v1/bots/work/{order} | `{going, run_going}`: is the search still open, and its run still going (Job Catcher asks every 5 s while it works, which also keeps the search from being handed out again; run_going false = a Stop: close the tab; only going false = end that search, the run goes on) |
| POST | /v1/bots/work/{order}/rows | `{page_url, rows:[{title, company, url, place, pay, posted, level}], next_url, total}` → `{open:[i…], dropped:[{i, reason, why}]}` |
| POST | /v1/bots/work/{order}/posting | `{url, capture}` (Job Catcher's extractJob capture) → `{kept, score, flags}` or `{dropped, why}` |
| POST | /v1/bots/work/{order}/problem | `{kind: check|not_reading|error, site, page_shape}` → site health updated; check → needs_you |
| POST | /v1/bots/work/{order}/done | counts read (`pages, rows, postings, unread`; `limit_reached: 1` when the site's daily limit stopped it); ends the order |

Job Catcher's bot card also calls `POST /v1/bots/runs/{run_id}/stop` (Stop) and `POST /v1/bots/health/{site}/continue` (Continue after a check), so those two accept the pass too (046 C).

The extension never decides keep/drop itself; it only reads, paces, detects checks and reports.
