# Data model: Find, legal first (082)

Small changes only. No new tables.

## User (existing; add one column, next to `smart_boost`)
- `browser_boards: bool`, default **false**. This is "Job boards in your browser".
  - When false, `start_run` makes no work orders for indeed, ziprecruiter or linkedin, whatever a bot's `sources` say.
  - Changing it doesn't edit any bot. A bot's per-board choices are kept, so turning the extra back on restores them.
- Migration: add the column with default false, for every account, existing ones included (owner's final decision, research R1). Accounts whose bots used the boards get `browser_boards_notice = true`: a one-time note, "Job boards in your browser are now off. Turn them back on in Bots › Sources.", cleared when dismissed or when the switch is touched. Open board work orders end as skipped ("Job boards in your browser are off").

## Bot.sources (existing JSON)
- `DEFAULT_SOURCES` changes: `indeed` and `ziprecruiter` default to **false** for new bots (`models/bots.py` L43-50 and `frontend/src/lib/bots.ts` L844).
- No shape change.

## ScoutFinding / scoring output
- `why_fit: list[str]` keeps only parts of kind `fit`.
- New `gaps: list[str]` (stored in the existing finding JSON detail, so no column is added if it fits there). It holds misses, level above yours and unclear place.
- A new drop reason, `not_your_kind`, goes in `scout_drops.reason`, which is free text today.

## Counts
- `count_new_for_you(user_id) -> int` is the single source of truth: status new, band best or possible, deduped by url_key.
- `attention.scout_review` returns it. The Claude LastRun "waiting" uses the same function, with an optional run filter only on the run page.

## Site health (unchanged)
- `needs_you` / `waiting` / `continue` stay. Only where the buttons show changes.
