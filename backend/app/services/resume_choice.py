"""Which résumé is the main one (spec 050 B).

Two flags on a résumé: ``is_active`` (the file sent with applications) and
``is_master`` (the full one titles, scores, pieces and Claude read; none
picked = the sent one). For most people they are the same résumé, so a
change of the sent one carries the main one with it when they were the same.
They only part when the person picked a different main résumé on purpose:
then the app asks before moving it.

``successor`` and ``same_file`` are pure; the rest works on a session.
"""

import hashlib
import logging
import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer

from app.models.resume import Resume
from app.services import master_profile
from app.services import resume_blocks as blocks_svc
from app.services.bots import engine
from app.services.resume_history import MAX_ATTEMPTS as MAX_READS

logger = logging.getLogger(__name__)


def file_hash(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def same_file(rows: Sequence[Resume], content: bytes) -> Resume | None:
    """The user's résumé that is this very file (same bytes), if any. Résumés
    made for one job are never a match: they belong to that job."""
    want = file_hash(content)
    for r in rows:
        if r.document_id is None and r.file_data and file_hash(r.file_data) == want:
            return r
    return None


def successor(rows: Sequence[Resume], leaving: Resume) -> Resume | None:
    """The résumé that takes over when ``leaving`` is deleted: the newest of
    the user's own (not made for a job), a Settings upload before one made on
    a job's page. None = it's the only one."""
    own = [r for r in rows if r.id != leaving.id and r.document_id is None]
    own.sort(key=lambda r: r.created_at, reverse=True)
    return next((r for r in own if not r.uploaded_for_job), None) or next(
        iter(own), None
    )


@dataclass
class UsualChange:
    #: The main résumé is a different one the person picked: ask before moving it.
    ask_master: bool = False


async def own_rows(db: AsyncSession, user_id: uuid.UUID) -> list[Resume]:
    """The user's résumés, files left unloaded."""
    return list(
        await db.scalars(
            select(Resume)
            .options(defer(Resume.file_data))
            .where(Resume.user_id == user_id)
        )
    )


async def find_same_file(
    db: AsyncSession, user_id: uuid.UUID, content: bytes
) -> Resume | None:
    """The user's résumé that is this very file: only same-size files are
    loaded to compare. One added on a job's page is never a match: Replace
    there changes it in place (spec 042)."""
    rows = list(
        await db.scalars(
            select(Resume).where(
                Resume.user_id == user_id,
                Resume.file_size_bytes == len(content),
                Resume.document_id.is_(None),
                Resume.uploaded_for_job.is_(False),
            )
        )
    )
    return same_file(rows, content)


def still_reading(resume: Resume) -> bool:
    """Its first reading (work history, after the upload) hasn't run yet:
    pieces read now would miss which lines name a job. ``follow_master``
    runs after that reading."""
    return (
        resume.parsed_history is None
        and resume.parsed_history_at is None
        and resume.read_attempts < MAX_READS
    )


def _for_everything(resume: Resume) -> None:
    """A résumé taking over as sent or main is no longer one job's: Replace
    on that job's page must never change it in place."""
    resume.uploaded_for_job = False


def make_usual(rows: Sequence[Resume], resume: Resume) -> UsualChange:
    """Make ``resume`` the one sent with applications. The main résumé moves
    with it when it was the old sent one (or none was picked)."""
    master = next((r for r in rows if r.is_master), None)
    was_usual = [r for r in rows if r.is_active and r.id != resume.id]
    for r in was_usual:
        r.is_active = False
    resume.is_active = True
    _for_everything(resume)
    if master is None or master.id == resume.id:
        return UsualChange()
    if any(r.id == master.id for r in was_usual):
        master.is_master = False
        resume.is_master = True
        return UsualChange()
    return UsualChange(ask_master=True)


class OnlyResume(ValueError):
    """The last résumé that could be sent: replace it instead."""


def take_over(rows: Sequence[Resume], leaving: Resume) -> None:
    """Before ``leaving`` is deleted, its roles go to the successor: the sent
    one's to it, and the main one's too when they were the same résumé. A
    main résumé picked apart from the sent one just goes: the sent one is the
    main one again. Raises ``OnlyResume`` when nobody could take over."""
    others_sent = any(r.is_active and r.id != leaving.id for r in rows)
    if not (leaving.is_active or (leaving.is_master and not others_sent)):
        return
    nxt = successor(rows, leaving)
    if nxt is None:
        raise OnlyResume("This is your only résumé. Upload a new one to replace it.")
    nxt.is_active = True
    _for_everything(nxt)
    if leaving.is_master:
        nxt.is_master = True


async def main_id(db: AsyncSession, user_id: uuid.UUID) -> uuid.UUID | None:
    m = await master_profile.master_resume(db, user_id)
    return m.id if m else None


def _sessions():
    """Sessions of its own (tests point it at the test database)."""
    return engine.session_factory()


async def follow_master(user_id: uuid.UUID, *, sessions=None) -> None:
    """After the main résumé changed: read the new one into the pieces
    (edits and skills kept), run after the response in its own session.
    Nothing to do when there are no pieces yet: they're read the first time
    they're opened."""
    try:
        async with (sessions or _sessions())() as db:
            master = await master_profile.master_resume(db, user_id)
            rows = await blocks_svc.list_blocks(db, user_id)
            if master is None or not rows:
                return
            if all(b.source_resume_id == master.id for b in rows if b.in_master):
                return
            await blocks_svc.import_master(db, user_id, master)
            await db.commit()
    except blocks_svc.NoMaster:
        return
    except Exception:  # noqa: BLE001 — a background task never fails the save
        logger.exception("pieces didn't follow the new main résumé user=%s", user_id)
