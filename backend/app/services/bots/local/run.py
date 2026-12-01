"""The engine's "local_companies" step (spec 046 D, FR-023, SC-009).

Runs after company feeds and job APIs when the bot has it on:

1. finds employers near the bot's place (``discover``) and the user's own;
2. picks this run's companies with Claude Scout's memory of checked companies
   (``scout_companies``: one row per user and website, the 7-day rule, "never
   check" honoured): new ones first, then up to ``MAX_RECHECKS`` due again;
3. for each, finds its careers page and applicant system (``careers``). A job
   list the bots can read becomes a company feed (``found_from="local"``) and
   is read now, so this run already has its jobs; postings written into the
   company's own pages are read directly;
4. every job goes through the same brain as the other sources (row rules,
   repeats and seen-before, posting rules, score) and lands as a Scout finding.

Its counts are one ``by_source`` entry, ``local_companies``, with
``companies``: how many were found and checked, where they came from, and per
company what it had. Server logs carry counts only.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bots import LOCAL
from app.models.scout import (
    COMPANY_NONE,
    COMPANY_NOT_CHECKED,
    COMPANY_OPENINGS,
    ScoutCompany,
)
from app.services import scout_companies as memory
from app.services.bots import engine as eng
from app.services.bots import feeds as feeds_svc
from app.services.bots import health
from app.services.bots.local import careers, discover, fetch
from app.services.bots.sources import Source, SourceError
from app.services.scout_dedupe import is_job_site

logger = logging.getLogger(__name__)

# Seconds one company may take, all its pages together.
COMPANY_TIMEOUT = 90.0
# Companies checked before that a run looks at again.
MAX_RECHECKS = 3
# Job lists read per company (a company rarely has two).
MAX_FEEDS_PER_COMPANY = 2
# Companies listed in the run's counts.
MAX_LISTED = 30


def _now() -> datetime:
    return datetime.now(UTC)


def _utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


async def pick(
    db: AsyncSession,
    user_id,
    companies: list[discover.Company],
    limit: int,
    *,
    now: datetime | None = None,
) -> tuple[list[tuple[discover.Company, ScoutCompany | None]], dict[str, int]]:
    """This run's companies (each with its memory row when it has one) and
    how many were left out, by reason."""
    now = now or _now()
    skipped: dict[str, int] = {}

    def skip(why: str) -> None:
        skipped[why] = skipped.get(why, 0) + 1

    by_key: dict[str, discover.Company] = {}
    for co in companies:
        if not co.website:
            skip("no_website")
            continue
        if is_job_site(co.website) and careers.ats_of(co.website) is None:
            skip("job_site")
            continue
        key = co.key
        if key and key not in by_key:
            by_key[key] = co  # the first source to list it is kept
    known = await memory._by_keys(db, user_id, set(by_key))
    new: list[tuple[discover.Company, ScoutCompany | None]] = []
    again: list[tuple[discover.Company, ScoutCompany]] = []
    for key, co in by_key.items():
        row = known.get(key)
        if row is None:
            new.append((co, None))
        elif row.never_check:
            skip("skipped_by_you")
        elif not memory._due(row, now):
            skip("checked_recently")
        else:
            again.append((co, row))
    # Ones that had openings first (they hire more), then the longest unseen.
    again.sort(
        key=lambda pair: (
            pair[1].last_result != COMPANY_OPENINGS,
            _utc(pair[1].last_checked_at) or datetime.min.replace(tzinfo=UTC),
        )
    )
    rechecks = again[:MAX_RECHECKS]
    if len(again) > MAX_RECHECKS:
        skipped["checked_recently"] = skipped.get("checked_recently", 0) + (
            len(again) - MAX_RECHECKS
        )
    both = new + list(rechecks)
    if len(both) > limit:
        skipped["over_the_limit"] = len(both) - limit
    return both[:limit], skipped


def _per_run(c: dict) -> int:
    from app.services.bots import config

    lim = (c.get("limits") or {}).get(LOCAL) or {}
    default = config.LOCAL_RANGES["companies_per_run"][0]
    return int(lim.get("companies_per_run") or default)


async def _skip(db: AsyncSession, run, why: str) -> None:
    await eng.write_source(db, run, LOCAL, eng._tally(), skipped=why)
    await eng._log(db, run, f"Local companies: skipped ({why})", {"source": LOCAL})
    await db.commit()


async def _read_feed(
    db: AsyncSession,
    ctx: eng.Ctx,
    client: httpx.AsyncClient,
    source: Source,
    feed,
    tally: dict,
) -> None:
    before = tally["found"]
    query = replace(eng.query_of(ctx.c), board=feed.board, company=feed.company)
    try:
        await eng._read(db, ctx, client, source, query, tally, by_company=True)
    except SourceError as exc:
        feed.last_status = "not_found" if exc.status in (404, 410) else "error"
        if exc.retry:
            await health.mark_problem(
                db, ctx.run.user_id, feed.ats, f"{source.label} {exc}"
            )
    else:
        feed.last_status = "ok" if tally["found"] > before else "empty"
        await health.mark_ok(db, ctx.run.user_id, feed.ats)
    feed.last_fetched_at = _now()


async def run_local(
    db: AsyncSession,
    ctx: eng.Ctx,
    client: httpx.AsyncClient,
    feed_sources: dict[str, Source],
) -> None:
    run = ctx.run
    c = ctx.c
    user_id = run.user_id
    place = c.get("where") or c.get("location")
    if c.get("remote") == "remote_only":
        return await _skip(db, run, "this bot looks for remote jobs only")
    if not place:
        return await _skip(db, run, "no place set")

    titles = eng.search_titles(c)
    found, notes = await discover.nearby(
        db,
        client,
        place=str(place),
        country=c.get("country"),
        titles=titles,
        radius_miles=c.get("radius_miles"),
    )
    own = await discover.own_companies(db, user_id)
    picked, skipped = await pick(db, user_id, found + own, _per_run(c))
    info: dict[str, Any] = {
        "found": {**notes, "yours": len(own)},
        "skipped": skipped,
        "checked": 0,
        "with_jobs": 0,
        "new_feeds": 0,
        "list": [],
    }
    tally = eng._tally()
    await eng.write_source(db, run, LOCAL, tally, companies=info)
    await eng._log(
        db,
        run,
        f"Local companies: {len(found) + len(own)} found near you and in your "
        f"jobs, checking {len(picked)}",
        {"source": LOCAL, **{k: v for k, v in info.items() if k != "list"}},
    )
    await db.commit()
    logger.info(
        "bot local run=%s found=%s picked=%s",
        run.id,
        len(found) + len(own),
        len(picked),
    )
    out = {h.site: health.skip_reason(h) for h in await health.all_sites(db, user_id)}

    # Company sites are read with their own client: no kept connections
    # (see ``fetch.open_client``).
    async with fetch.open_client() as sites:
        for co, row in picked:
            now = _now()
            key = co.key
            if row is None:
                row = ScoutCompany(
                    user_id=user_id,
                    key=key,
                    name=co.name,
                    website=memory._website(co.website or "", key),
                    times_checked=0,
                    never_check=False,
                )
                db.add(row)
            before_result = row.last_result
            row.name = co.name
            row.last_checked_at = now
            row.times_checked = (row.times_checked or 0) + 1
            await db.flush()

            fetcher = fetch.Fetcher(sites)
            try:
                checked = await asyncio.wait_for(
                    careers.check_company(fetcher, co.name, co.website or ""),
                    COMPANY_TIMEOUT,
                )
            except TimeoutError:
                checked = careers.Checked(COMPANY_NOT_CHECKED, why="took too long")
            except Exception:  # noqa: BLE001 — one company never stops the run
                logger.exception("bot local company broke run=%s", run.id)
                checked = careers.Checked(COMPANY_NOT_CHECKED, why="couldn't be read")

            start_found, start_kept = tally["found"], tally["kept"]
            added_feeds = 0
            for ats, board in checked.feeds[:MAX_FEEDS_PER_COMPANY]:
                try:
                    feed, added = await feeds_svc.add(
                        db,
                        user_id,
                        company=co.name,
                        ats=ats,
                        board=board,
                        found_from="local",
                    )
                except HTTPException:  # the user's feed limit: still named below
                    continue
                added_feeds += int(added)
                source = feed_sources.get(ats)
                read_now = _utc(feed.last_fetched_at)
                if source is None or out.get(ats):
                    continue
                if read_now is not None and read_now >= (_utc(run.started_at) or now):
                    continue  # the feeds step read it in this run already
                await _read_feed(db, ctx, client, source, feed, tally)
            if checked.postings:
                staying = await eng.judge_rows(
                    db, ctx, checked.postings, tally, by_company=True
                )
                for _, item in staying:
                    await eng.judge_posting(db, ctx, item, tally)

            jobs = tally["found"] - start_found
            result = checked.result
            if result == COMPANY_OPENINGS and not jobs:
                result = COMPANY_NONE  # its job list was empty
            row.last_result = result
            if checked.careers_url and not is_job_site(checked.careers_url):
                row.careers_url = checked.careers_url[:2000]
            if result == COMPANY_OPENINGS:
                row.last_openings = memory.clean_openings(
                    [{"title": i.title, "url": i.url} for i in checked.postings]
                )
            elif result != COMPANY_NOT_CHECKED:
                row.last_openings = []
            if result == COMPANY_NOT_CHECKED and before_result != COMPANY_NOT_CHECKED:
                # Due again next run; twice in a row, it waits the usual week.
                row.last_checked_at = None

            info["checked"] += 1
            info["with_jobs"] += int(bool(jobs))
            info["new_feeds"] += added_feeds
            if len(info["list"]) < MAX_LISTED:
                info["list"].append(
                    {
                        "name": co.name[:120],
                        "from": co.source,
                        "result": result,
                        "jobs": jobs,
                        "kept": tally["kept"] - start_kept,
                        "systems": checked.systems[:3],
                    }
                )
            await eng.write_source(db, run, LOCAL, tally, companies=info)
            said = _words(checked, result, jobs, tally["kept"] - start_kept)
            await eng._log(
                db,
                run,
                f"Local companies · {co.name}: {said}",
                {"source": LOCAL, "from": co.source, "result": result},
                ok=result != COMPANY_NOT_CHECKED,
            )
            await db.commit()
            if not await eng._still_running(db, run):
                return
    logger.info(
        "bot local done run=%s checked=%s with_jobs=%s",
        run.id,
        info["checked"],
        info["with_jobs"],
    )


def _words(checked: careers.Checked, result: str, jobs: int, kept: int) -> str:
    if result == COMPANY_NOT_CHECKED:
        return f"couldn't check ({checked.why})"
    if jobs:
        where = (
            f"its job list on {checked.systems[0]}"
            if checked.feeds and checked.systems
            else "its own site"
        )
        return f"{jobs} read from {where}, {kept} kept"
    return checked.why or "no openings"
