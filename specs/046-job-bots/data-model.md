# Data Model: Job Bots (046)

## Bot (`bots`)
| field | type | notes |
|---|---|---|
| id, user_id | uuid | owner only |
| name | text ≤80 | |
| resume_track_id | uuid → resume_tracks | brain uses its titles, skills, levels, years, skip rules, level_words |
| titles | json [text] | empty → the type's titles |
| place | json | {text, country, region, city} |
| radius | int | with `radius_unit` (`km`/`mi`) |
| remote | text | `any` / `only` / `no` |
| min_pay | json | {amount, currency, period} |
| posted_within_days | int | |
| sources | json | {feeds: on, apis: on, indeed: on, ziprecruiter: on, linkedin: off} |
| limits | json | per site: {postings_per_day, pages_per_run}; defaults set in code |
| schedule | json | {mode: off/daily/weekdays, time, tz} |
| paused | bool | |
| created_at, updated_at | timestamptz | |

## Bot run
Reuses `scout_runs` with `driver` = `bot` and `bot_id`; `stats` gains `{found, dropped:{reason:n}, opened, kept, by_source:{…}}`.

## ScoutDrop (`scout_drops`)
run_id, user_id, source, stage (`row`/`posting`), reason, detail json, title, company, place, pay_text, url, created_at. Index (run_id, reason). Kept 90 days.

## ScoutFinding (changed)
- `score_parts` json: {title, skills, level, years, pay, place, recency, total}
- `flags` json: e.g. {"kind":"years","asked":8,"have":5}
- `source` text

## SiteHealth (`site_health`)
user_id, site, status (`ok` / `needs_you` / `not_reading` / `limit_reached` / `off`), last_ok_at, last_problem_at, problem (short text), failures_in_row, waiting_since. Unique (user_id, site).

## CompanyFeed (`company_feeds`)
user_id, company, ats (`greenhouse`/`lever`/`ashby`/`smartrecruiters`/`recruitee`/`workday`), board (slug/tenant/site), found_from (`saved_job`/`scout`/`user`), last_fetched_at, last_status. Unique (user_id, ats, board).

## ResumeTrack (changed)
- `level_words` json: {"too_senior": [...], "fine": [...]}

## Work order (no table; API payload)
{run_id, site, search_url, page_limit, posting_limit, min_wait_ms_page, min_wait_ms_posting, read: ["rows","postings"]}

## State: SiteHealth
ok → needs_you (check page) → ok (user pressed Continue and next page read)
ok → not_reading (reader found nothing on a page with results, 2 in a row) → ok (next good read)
ok → limit_reached (daily limit) → ok (next day)
