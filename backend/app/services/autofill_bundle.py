"""Everything Job Catcher's autofill needs, in one answer (spec 015).

The extension keeps a copy of this bundle so pressing Autofill never waits on
the server (a free server sleeps). It asks again with the version it holds; an
unchanged account answers ``{"changed": false}`` after reading only a few
timestamps, never the answers themselves.

The bundle: profile, email, remembered answers, and the active résumé's name
(its bytes come from ``GET /v1/ai/resumes/active/file`` only when it changes),
and the résumé read into work history + education (services/resume_history.py;
``history_pending`` while that reading hasn't happened yet).
"""

import hashlib
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer

from app.models.application_profile import ApplicationProfile
from app.models.custom_answer import CustomAnswer
from app.models.resume import Resume
from app.models.ssn_events import ssn_removed
from app.models.taught_field import TaughtField
from app.schemas.user import ApplicationProfileSchema
from app.services.effective_settings import years_from_history
from app.services.resume_reader import has_page_break_words
from app.services.secret_answers import is_secret_answer, taught_never_keep
from app.services.ssn_guard import REMOVED, is_ssn_value

BUNDLE_SHAPE = "060"


def _junk(answer: object) -> bool:
    """A remembered answer that's a résumé's page-break line ("Northwind
    Labs (continued)", "page 1 of 2"): saved before Job Catcher knew better,
    never filled again (spec 053). It stays in Autofill memory to delete."""
    return isinstance(answer, str) and has_page_break_words(answer)


async def bundle_version(db: AsyncSession, user_id: uuid.UUID, email: str) -> str:
    """A short hash of what the bundle is made of — reads only timestamps."""
    profile_at = await db.scalar(
        select(ApplicationProfile.updated_at).where(
            ApplicationProfile.user_id == user_id
        )
    )
    count, answers_at = (
        await db.execute(
            select(func.count(), func.max(CustomAnswer.updated_at)).where(
                CustomAnswer.user_id == user_id
            )
        )
    ).one()
    taught_count, taught_at = (
        await db.execute(
            select(func.count(), func.max(TaughtField.updated_at)).where(
                TaughtField.user_id == user_id
            )
        )
    ).one()
    resume = (
        await db.execute(
            select(
                Resume.id, Resume.created_at, Resume.parsed_history_at, Resume.filename
            )
            .where(Resume.user_id == user_id, Resume.is_active.is_(True))
            .order_by(Resume.created_at.desc())
            .limit(1)
        )
    ).first()
    parts = [
        # What the bundle leaves out changed (spec 053: page-break answers):
        # a copy kept before then is fetched again.
        BUNDLE_SHAPE,
        email,
        profile_at,
        count,
        answers_at,
        taught_count,
        taught_at,
        *(resume or (None, None, None, None)),
    ]
    raw = "|".join("" if p is None else str(p) for p in parts)
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def _no_ssn(profile: dict) -> dict:
    """The profile without any value shaped like a Social Security number
    (spec 092): such a field goes out empty, never filled anywhere."""
    return {
        # The field's own name says what it is ("phone", "postal_code"): only
        # those may hold nine digits (spec 093).
        k: (
            None
            if is_ssn_value(v, kind=k) or (isinstance(v, str) and REMOVED in v)
            else v
        )
        for k, v in profile.items()
    }


async def build_bundle(db: AsyncSession, user_id: uuid.UUID, email: str) -> dict:
    profile = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user_id)
    )
    answers = list(
        await db.scalars(
            select(CustomAnswer)
            .where(CustomAnswer.user_id == user_id)
            .order_by(CustomAnswer.question_key)
        )
    )
    taught = list(
        await db.scalars(
            select(TaughtField)
            .where(TaughtField.user_id == user_id)
            .order_by(TaughtField.site, TaughtField.created_at)
        )
    )
    resume = await db.scalar(
        select(Resume)
        .options(defer(Resume.file_data))  # never load the file itself here
        .where(Resume.user_id == user_id, Resume.is_active.is_(True))
        .order_by(Resume.created_at.desc())
        .limit(1)
    )
    read = resume is not None and resume.parsed_history_at is not None
    from app.models.user import User

    promoted_at = await db.scalar(
        select(User.learn_promoted_at).where(User.id == user_id)
    )
    return {
        "changed": True,
        "version": await bundle_version(db, user_id, email),
        "email": email,
        "profile": _no_ssn(
            (
                ApplicationProfileSchema.model_validate(profile)
                if profile is not None
                else ApplicationProfileSchema()
            ).model_dump()
        ),
        "answers": [
            {
                "question_key": a.question_key,
                "question_text": a.question_text,
                "answer": a.answer,
                # Spec 060, only when there is something to say: the list it
                # was chosen from (Job Catcher maps it to another site's
                # choices) and whose answer it is ("claude": never used for a
                # personal question).
                **({"options": a.options} if a.options else {}),
                **({"source": a.source} if a.source else {}),
                # When it last changed (071 C-2): an answer waiting on a
                # browser that is older never fills over it.
                **({"updated_at": a.updated_at.isoformat()} if a.updated_at else {}),
            }
            for a in answers
            # Never a one-time code, password, PIN, card or SSN, even one an
            # older Job Catcher stored (spec 055): never filled again.
            # Nor a Social Security number, whatever its box was called
            # (spec 092: refused by the answer's own shape).
            if not _junk(a.answer)
            and not ssn_removed(a)
            and not is_secret_answer(a.question_key, a.question_text, a.answer)
        ],
        # Boxes the user pointed at and taught (spec 017), per site.
        "taught": [
            {
                "id": str(t.id),
                "site": t.site,
                "fingerprint": t.fingerprint,
                "profile_key": t.profile_key,
                "answer": t.answer,
                # The most recent wins when site answers become everywhere
                # answers (spec 020).
                "updated_at": t.updated_at.isoformat() if t.updated_at else None,
            }
            for t in taught
            if not _junk(t.answer)
            and not ssn_removed(t)
            and not taught_never_keep(t.fingerprint, t.answer)
        ],
        # Job Catcher already turned this account's one-site answers into
        # answers for every site (spec 020): never again.
        "promoted": promoted_at is not None,
        # (Without the reading's own marks, spec 029.)
        "history": (
            {
                k: v
                for k, v in (resume.parsed_history or {}).items()
                if k not in ("reader", "edited")
            }
            or None
        )
        if read
        else None,
        # Whole years worked from the résumé's dated jobs (the app's one
        # years value, 050 C): "How many years of experience?" (spec 052).
        "years_experience": years_from_history(resume.parsed_history) if read else None,
        "history_pending": resume is not None
        and not read
        and bool(resume.extracted_text),
        "resume_id": resume.id if resume is not None else None,
        "resume": (
            {
                "id": str(resume.id),
                "filename": resume.filename,
                "mime": resume.mime_type,
                # The file's name is part of its stamp (spec 059): a renamed
                # résumé is fetched again, so it's uploaded under its new name.
                "updated_at": f"{resume.created_at.isoformat()}|{resume.filename}",
            }
            if resume
            else None
        ),
    }
