"""Smart boost's four helpers (spec 049 US9, FR-013..FR-019).

Each one is optional (the person's Smart boost switch), a suggestion the
person taps to accept, and asks the AI only through ``ai_boost.ask`` with a
strict schema. Any failure (off, no key, over a cap, a junk reply, a reply
that breaks a rule) gives nothing: the screen shows its rules-only result.

1. ``title_ideas``: titles from the résumé, after the rule ideas, never a
   repeat, never licensed work the user hasn't shown (``bots.titles``).
2. ``second_look``: after a bot run, a short note and a nudge (-1..+1) on
   its top results. The nudge moves a result in the order only: the rule
   score shown never changes and nothing is dropped. Runs in the
   background after the run ends, never holding it up; ``look_now`` runs
   it on demand on the results on screen (any run, Claude's too, and one
   the background look missed: a cap, a restart; 050 F).
3. ``answer_draft``: a draft for a question the answer bank doesn't know.
   Never for self-ID, consent, legal facts, age or pay (the profile's own
   answer is reused when it has one).
4. ``reword``: one résumé bullet reworded toward the posting, dropped
   unless it adds no fact (``boost_rules.reword_ok``).

What the AI sees is trimmed to what the helper needs, and ``ai_boost``
strips the person's name, email, phone, address and links from it.
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import settings
from app.models.apply import ApplyRun
from app.models.custom_answer import CustomAnswer
from app.models.job_listing import JobListing
from app.models.resume_block import ResumeBlock
from app.models.saved_job import SavedJob
from app.models.scout import (
    BELOW_BAR,
    DRIVER_BOT,
    PICKED,
    RUN_DONE,
    ScoutCapture,
    ScoutFinding,
    ScoutRun,
)
from app.models.user import User
from app.services import about_me, ai_boost, apply_learn, boost_rules
from app.services.about_me import AboutMe
from app.services.bots import titles as bot_titles
from app.services.field_data import lookup
from app.services.scout_results import POSSIBLE_GAP

logger = logging.getLogger(__name__)

# Unavailable reasons (the screen shows nothing for any of them).
OFF, PRIVATE, KNOWN, NONE = "off", "private", "known", "unavailable"
# Title ideas (050 F): nothing read from the résumé (no titles, no skills);
# every idea was a repeat or licensed work.
NOTHING_READ, NONE_NEW = "nothing_read", "none_new"
# A second look on demand (050 F): every one asked about already has a note
# (or is a long shot, which never gets one).
ALL_NOTED = "all_noted"
# …and some are left for the next press (the per-press count or time).
MORE = "more"
LOOKS_PER_PRESS = 5
LOOK_BUDGET_S = 25.0

MAX_TITLE_IDEAS = 6
MAX_LOOKS = 10
POSTING_CHARS = 3000
ANSWER_POSTING_CHARS = 1500
MAX_ROLES = 3
MAX_SKILLS = 40
MAX_CERTS = 10
# Second looks running in the background (kept so they aren't collected).
_tasks: set[asyncio.Task] = set()


# --------------------------------------------------------------------------- #
# What the AI reads about the person (trimmed, FR-019)
# --------------------------------------------------------------------------- #
def resume_summary(about: AboutMe) -> str:
    """The last few titles with their years, skills and certifications. No
    employers, no contact details, no résumé body."""
    lines: list[str] = []
    for p in about.past_titles[:MAX_ROLES]:
        years = ""
        if p.start:
            end = "now" if p.current or not p.end else str(p.end[0])
            years = f" ({p.start[0]}–{end})"
        lines.append(f"- {p.title}{years}")
    out = []
    if lines:
        out.append("Recent work (most recent first):\n" + "\n".join(lines))
    if about.years_total:
        out.append(f"Years worked: about {round(about.years_total)}")
    if about.skills:
        out.append("Skills: " + ", ".join(about.skills[:MAX_SKILLS]))
    if about.certifications:
        out.append("Certifications: " + ", ".join(about.certifications[:MAX_CERTS]))
    return "\n".join(out)


def _clip(text: str | None, limit: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + " …"


# --------------------------------------------------------------------------- #
# 1. Titles I'd be good at
# --------------------------------------------------------------------------- #
class TitleIdea(BaseModel):
    title: str = Field(min_length=2, max_length=80)
    why: str = Field(default="", max_length=200)


class TitleIdeas(BaseModel):
    titles: list[TitleIdea] = Field(max_length=12)


@dataclass(frozen=True)
class Idea:
    title: str
    why: str


def keep_ideas(
    ideas: Sequence[TitleIdea], about: AboutMe, taken: Sequence[str]
) -> list[Idea]:
    """The AI's titles that aren't already suggested (or each other), and
    pass the licence rule."""
    seen = {lookup.normalize(t) for t in taken}
    out: list[Idea] = []
    for idea in ideas:
        title = " ".join(idea.title.split()).strip(" .,-")
        key = lookup.normalize(title)
        if not key or key in seen or not bot_titles.allowed(title, about):
            continue
        seen.add(key)
        out.append(Idea(title=title, why=_clip(idea.why, 160)))
        if len(out) >= MAX_TITLE_IDEAS:
            break
    return out


@dataclass(frozen=True)
class IdeasOut:
    ideas: list[Idea]
    # With none: why (OFF, NOTHING_READ, NONE_NEW or NONE), for the screen.
    reason: str | None = None


async def title_ideas(db: AsyncSession, user: User, track=None) -> IdeasOut:
    """AI title ideas for the person (or one résumé type), or why there are
    none: off, nothing read from the résumé, all repeats or licensed work,
    or the AI gave nothing."""
    if not ai_boost.is_on(user):
        return IdeasOut([], OFF)
    about = await about_me.about_me(db, user.id, track)
    if not about.past_titles and not about.skills:
        return IdeasOut([], NOTHING_READ)
    rules = [s.title for s in bot_titles.suggest(about)]
    messages = [
        {
            "role": "system",
            "content": (
                "You suggest job titles a person could apply for now, from "
                "their recent work and skills. Only titles they qualify for "
                "today: no step that needs a licence or degree they don't "
                "list. Up to 8 titles, plain and searchable, each with a "
                "short why (under 15 words)."
            ),
        },
        {
            "role": "user",
            "content": resume_summary(about)
            + (
                "\nAlready suggested (don't repeat): " + ", ".join(rules)
                if rules
                else ""
            ),
        },
    ]
    answer = await ai_boost.ask(user, "titles", messages, TitleIdeas)
    if answer is None:
        return IdeasOut([], NONE)
    ideas = keep_ideas(answer.titles, about, rules)
    return IdeasOut(ideas, None if ideas else NONE_NEW)


# --------------------------------------------------------------------------- #
# 2. A second look at a bot run's top results
# --------------------------------------------------------------------------- #
class Look(BaseModel):
    note: str = Field(min_length=3, max_length=240)
    nudge: int = Field(ge=-1, le=1)


async def _look_findings(db: AsyncSession, run: ScoutRun) -> list[ScoutFinding]:
    min_fit = int((run.criteria or {}).get("min_fit") or 6)
    floor = max(1, min_fit - POSSIBLE_GAP)
    rows = await db.scalars(
        select(ScoutFinding)
        .where(
            ScoutFinding.run_id == run.id,
            ScoutFinding.outcome.in_((PICKED, BELOW_BAR)),
            ScoutFinding.fit_score >= floor,
        )
        .order_by(ScoutFinding.fit_score.desc(), ScoutFinding.created_at)
        .limit(MAX_LOOKS)
    )
    # The top ones only, each once (a second run picks up what a cap left).
    return [f for f in rows if f.ai_note is None]


async def second_look(
    run_id: uuid.UUID, sessions: async_sessionmaker[AsyncSession] | None = None
) -> int:
    """Notes on a finished bot run's top results (≤10, not long shots).
    Stops at the first answer that doesn't come (off, cap, failure).
    Returns how many got a note. Never raises."""
    from app.services.bots import engine

    factory = sessions or engine.session_factory()
    done = 0
    try:
        async with factory() as db:
            run = await db.get(ScoutRun, run_id)
            if run is None or run.driver != DRIVER_BOT or run.status != RUN_DONE:
                return 0
            user = await db.get(User, run.user_id)
            if user is None or not ai_boost.is_on(user):
                return 0
            findings = await _look_findings(db, run)
            if not findings:
                return 0
            done, _ = await _note(db, user, findings)
    except Exception:  # noqa: BLE001 — a second look never breaks anything
        logger.warning("second look failed run=%s", run_id, exc_info=True)
    logger.info("second look run=%s notes=%d", run_id, done)
    return done


async def _look_asks(
    db: AsyncSession, user: User, findings: Sequence[ScoutFinding]
) -> list[tuple[uuid.UUID, list[dict]]]:
    """What to ask about each finding: the résumé its run read (each run's
    own résumé type) and the posting the run captured."""
    run_ids = {f.run_id for f in findings}
    runs = {
        r.id: r
        for r in await db.scalars(select(ScoutRun).where(ScoutRun.id.in_(run_ids)))
    }
    texts = {
        (rid, key): text
        for rid, key, text in (
            await db.execute(
                select(
                    ScoutCapture.run_id, ScoutCapture.url_key, ScoutCapture.description
                ).where(
                    ScoutCapture.run_id.in_(run_ids),
                    ScoutCapture.url_key.in_([f.url_key for f in findings]),
                )
            )
        ).all()
    }
    summaries: dict[uuid.UUID | None, str] = {}
    asks = []
    for f in findings:
        run = runs.get(f.run_id)
        track_id = run.track_id if run is not None else None
        if track_id not in summaries:
            track = await _track(db, run) if run is not None else None
            summaries[track_id] = resume_summary(
                await about_me.about_me(db, user.id, track)
            )
        posting = texts.get((f.run_id, f.url_key))
        asks.append((f.id, _look_messages(summaries[track_id], f, posting)))
    return asks


async def _note(
    db: AsyncSession,
    user: User,
    findings: Sequence[ScoutFinding],
    budget_s: float | None = None,
) -> tuple[int, str | None]:
    """A note on each finding, top first. Stops at the first answer that
    doesn't come (off, a cap, a failure: "failed") or, with a time budget,
    once it's spent after at least one ("time"). Returns (notes added, why
    it stopped early or None)."""
    asks = await _look_asks(db, user, findings)
    await db.commit()  # nothing held open while the AI answers
    done = 0
    start = time.monotonic()
    for finding_id, messages in asks:
        if done and budget_s is not None and time.monotonic() - start >= budget_s:
            return done, "time"
        look = await ai_boost.ask(user, "look", messages, Look)
        if look is None:
            return done, "failed"
        # Only the note and the nudge: the score, the outcome and the rest
        # stay exactly as the rules set them.
        await db.execute(
            update(ScoutFinding)
            .where(ScoutFinding.id == finding_id)
            .values(ai_note=_clip(look.note, 300), ai_nudge=look.nudge)
            .execution_options(synchronize_session=False)
        )
        await db.commit()
        done += 1
    return done, None


@dataclass(frozen=True)
class LookOut:
    available: bool
    noted: int = 0
    # Why none (or not all): OFF, ALL_NOTED, MORE (press again) or NONE (a
    # cap or a failure).
    reason: str | None = None


async def look_now(
    db: AsyncSession, user: User, finding_ids: Sequence[uuid.UUID]
) -> LookOut:
    """A second look on demand (050 F) at the results on screen: any run,
    the bots' and Claude's alike, and a look the run's own one missed (a
    cap, a restart). The person's own findings only, ≤10 a press, top
    first, never a long shot; the same daily cap as the run's look. One
    press asks about ≤5 and stops after ~25 s, saying there's more."""
    if not ai_boost.is_on(user):
        return LookOut(False, reason=OFF)
    rows = list(
        await db.scalars(
            select(ScoutFinding)
            .where(
                ScoutFinding.user_id == user.id,
                ScoutFinding.id.in_(list(finding_ids)[:50]),
                ScoutFinding.outcome.in_((PICKED, BELOW_BAR)),
                ScoutFinding.ai_note.is_(None),
            )
            .order_by(ScoutFinding.fit_score.desc(), ScoutFinding.created_at)
        )
    )
    bars = dict(
        (
            await db.execute(
                select(ScoutRun.id, ScoutRun.criteria).where(
                    ScoutRun.id.in_({f.run_id for f in rows})
                )
            )
        ).all()
    )
    findings = [
        f
        for f in rows
        if (f.fit_score or 0)
        >= max(1, int((bars.get(f.run_id) or {}).get("min_fit") or 6) - POSSIBLE_GAP)
    ]
    if not findings:
        return LookOut(True, 0, ALL_NOTED)
    done, stopped = await _note(
        db, user, findings[:LOOKS_PER_PRESS], budget_s=LOOK_BUDGET_S
    )
    logger.info("second look on demand notes=%d stopped=%s", done, stopped)
    if done == 0:
        return LookOut(False, reason=NONE)
    if stopped == "failed":
        return LookOut(True, done, NONE)
    more = stopped == "time" or len(findings) > LOOKS_PER_PRESS
    return LookOut(True, done, MORE if more else None)


async def _track(db: AsyncSession, run: ScoutRun):
    from app.models.resume_track import ResumeTrack

    return await db.get(ResumeTrack, run.track_id) if run.track_id else None


def _look_messages(summary: str, f: ScoutFinding, posting: str | None) -> list[dict]:
    return [
        {
            "role": "system",
            "content": (
                "You take a second look at one job for a person. In one short "
                "sentence (under 25 words), say how well it fits their résumé: "
                "name skills they have that it asks for, and the main thing it "
                "asks that they lack. nudge: 1 = a stronger fit than its score, "
                "0 = about right, -1 = weaker than its score. Use only what is "
                "written below."
            ),
        },
        {
            "role": "user",
            "content": (
                f"Résumé:\n{summary}\n\n"
                f"Job: {f.title}\n"
                f"Score from the app's rules: {f.fit_score}/10\n"
                f"Posting:\n{_clip(posting or f.why_fit, POSTING_CHARS)}"
            ),
        },
    ]


async def look_wanted(db: AsyncSession, run: ScoutRun) -> bool:
    """Would a second look run for this finished bot run (its person's switch
    on, a key set)? Cheap: read before anything is scheduled."""
    if run.driver != DRIVER_BOT or not settings.nvidia_api_key.strip():
        return False
    return bool(await db.scalar(select(User.smart_boost).where(User.id == run.user_id)))


def launch_look(run_id: uuid.UUID) -> None:
    """Start the second look in the background (its own session)."""
    task = asyncio.get_running_loop().create_task(second_look(run_id))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


# --------------------------------------------------------------------------- #
# 3. A draft for a question the answer bank doesn't know
# --------------------------------------------------------------------------- #
class Draft(BaseModel):
    draft: str = Field(min_length=1, max_length=1000)
    why: str = Field(default="", max_length=240)


@dataclass(frozen=True)
class DraftOut:
    available: bool
    draft: str = ""
    why: str = ""
    reason: str | None = None
    from_profile: bool = False


def _choice(draft: str, choices: Sequence[str]) -> str | None:
    """The site's choice the draft is (exactly, any case), or None."""
    want = draft.strip().casefold()
    return next((c for c in choices if c.strip().casefold() == want), None)


async def _job_for(
    db: AsyncSession,
    user_id: uuid.UUID,
    run_id: uuid.UUID | None,
    job_id: uuid.UUID | None,
) -> JobListing | None:
    """The job the question is for (the user's own, or 404), if any."""
    if run_id is not None:
        run = await db.scalar(
            select(ApplyRun).where(ApplyRun.id == run_id, ApplyRun.user_id == user_id)
        )
        if run is None:
            raise HTTPException(status_code=404, detail="That application isn't yours.")
        job_id = run.saved_job_id
    if job_id is None:
        return None
    sj = await db.scalar(
        select(SavedJob).where(SavedJob.id == job_id, SavedJob.user_id == user_id)
    )
    if sj is None:
        raise HTTPException(status_code=404, detail="That job isn't yours.")
    return await db.get(JobListing, sj.job_listing_id)


async def answer_draft(
    db: AsyncSession,
    user: User,
    question: str,
    choices: Sequence[str] = (),
    *,
    run_id: uuid.UUID | None = None,
    job_id: uuid.UUID | None = None,
) -> DraftOut:
    listing = await _job_for(db, user.id, run_id, job_id)
    if not ai_boost.is_on(user):
        return DraftOut(False, reason=OFF)
    question = " ".join((question or "").split())[:500]
    choices = [" ".join(str(c).split())[:200] for c in choices if str(c).strip()][:50]
    kind = boost_rules.private_kind(question)
    if kind is not None:
        from app.profile.read import legacy_profile  # spec 083, R14

        profile = await legacy_profile(db, user)
        mine = boost_rules.profile_answer(kind, question, profile, choices)
        if mine:
            return DraftOut(True, mine, "From your profile.", from_profile=True)
        return DraftOut(False, reason=PRIVATE)
    key = apply_learn.normalize(question)
    if not key:
        return DraftOut(False, reason=NONE)
    from app.profile import legacy as profile_legacy
    from app.profile import switch as profile_switch

    if await profile_switch.uses_store(db, user):  # spec 083, R14
        a = (await profile_legacy.keyed_answers(db, user.id)).get(key)
        known = key if a is not None and a.forgotten_at is None else None
    else:
        known = await db.scalar(
            select(CustomAnswer.question_key).where(
                CustomAnswer.user_id == user.id, CustomAnswer.question_key == key
            )
        )
    if known is not None:
        return DraftOut(False, reason=KNOWN)
    about = await about_me.about_me(db, user.id)
    job = ""
    if listing is not None:
        job = (
            f"\n\nJob: {listing.title}\n"
            f"Posting:\n{_clip(listing.description, ANSWER_POSTING_CHARS)}"
        )
    ask_choices = (
        "\nAnswer with exactly one of these choices: " + " | ".join(choices)
        if choices
        else ""
    )
    messages = [
        {
            "role": "system",
            "content": (
                "You draft the person's answer to one job application "
                "question, only from their résumé and the job below. Never "
                "invent experience, numbers, employers or dates. Short and "
                "plain; for a yes/no or a number, just that. why: in under "
                "15 words, what in the résumé the answer rests on."
            ),
        },
        {
            "role": "user",
            "content": f"Résumé:\n{resume_summary(about)}{job}\n\n"
            f"Question: {question}{ask_choices}",
        },
    ]
    answer = await ai_boost.ask(user, "answer", messages, Draft)
    if answer is None:
        return DraftOut(False, reason=NONE)
    draft = answer.draft.strip()
    if choices:
        picked = _choice(draft, choices)
        if picked is None:
            return DraftOut(False, reason=NONE)
        draft = picked
    return DraftOut(True, draft, _clip(answer.why, 200))


# --------------------------------------------------------------------------- #
# 4. Reword this bullet
# --------------------------------------------------------------------------- #
class Reworded(BaseModel):
    text: str = Field(min_length=3, max_length=600)


@dataclass(frozen=True)
class RewordOut:
    available: bool
    text: str = ""
    reason: str | None = None


def master_text(blocks: Sequence[ResumeBlock]) -> str:
    """The master résumé's lines, from its pieces (what a rewording may
    draw skills from)."""
    return "\n".join(b.text for b in blocks if b.in_master is not False)


async def reword(
    db: AsyncSession, user: User, saved_job_id: uuid.UUID, piece_id: str
) -> RewordOut:
    from app.services.actions.prepare import own_job

    _, listing = await own_job(db, user.id, saved_job_id)
    blocks = list(
        await db.scalars(
            select(ResumeBlock)
            .where(ResumeBlock.user_id == user.id)
            .order_by(ResumeBlock.position)
        )
    )
    piece = next((b for b in blocks if b.text_hash == piece_id), None)
    if piece is None:
        raise HTTPException(status_code=404, detail="That line isn't in your résumé.")
    if piece.kind != "bullet" or piece.locked:
        raise HTTPException(status_code=422, detail="Only a bullet can be reworded.")
    if not ai_boost.is_on(user):
        return RewordOut(False, reason=OFF)
    posting = _clip(listing.description, POSTING_CHARS)
    messages = [
        {
            "role": "system",
            "content": (
                "You reword one résumé bullet so it speaks to the job posting. "
                "Keep every fact exactly as it is: no new skill, tool, number, "
                "date, name, employer or title, nothing the bullet doesn't "
                "say. Use the posting's words for what the bullet already "
                "says. One line, no longer than the bullet plus a few words."
            ),
        },
        {
            "role": "user",
            "content": f"Job: {listing.title}\nPosting:\n{posting}\n\n"
            f"Bullet: {piece.text}",
        },
    ]
    answer = await ai_boost.ask(user, "reword", messages, Reworded)
    if answer is None:
        return RewordOut(False, reason=NONE)
    text = " ".join(answer.text.split()).lstrip("-•* ").strip()
    if not boost_rules.reword_ok(
        piece.text,
        text,
        master_text(blocks),
        posting=listing.description or "",
        title=listing.title or "",
        company=listing.company or "",
    ):
        logger.info("Smart boost reword: dropped (a new fact)")
        return RewordOut(False, reason=NONE)
    return RewordOut(True, text)
