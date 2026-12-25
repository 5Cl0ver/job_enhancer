"""The master profile Claude writes from (spec 022).

One grounded text block: the application profile, saved answers, the things
the user told Claude, and the **master résumé** (the big "everything I've
done" one the user picked in Settings › Résumés; none picked = the usual one).
Claude must tailor ONLY from this — never invent facts.
"""

import logging
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.application_profile import ApplicationProfile
from app.models.apply import ProfileFact
from app.models.custom_answer import CustomAnswer
from app.models.resume import Resume
from app.models.ssn_events import ssn_removed
from app.models.user import User
from app.services.effective_settings import (
    default_currency,
    my_skills,
    pay_words,
    resolve,
    where_words,
    years_from_history,
)
from app.services.personal_answers import without_personal
from app.services.secret_answers import without_secrets
from app.services.ssn_guard import is_ssn_value, scrub_ssn

MAX_FACTS = 200


async def master_resume(db: AsyncSession, user_id: uuid.UUID) -> Resume | None:
    """The master résumé, else the usual (active) one."""
    rows = list(
        await db.scalars(
            select(Resume).where(
                Resume.user_id == user_id,
                (Resume.is_master.is_(True)) | (Resume.is_active.is_(True)),
            )
        )
    )
    master = next((r for r in rows if r.is_master), None)
    return master or next((r for r in rows if r.is_active), None)


async def facts(
    db: AsyncSession, user_id: uuid.UUID, limit: int | None = MAX_FACTS
) -> list[ProfileFact]:
    """Oldest first. With a limit, the newest ``limit`` (so fresh answers are
    never the ones left out); Settings asks for all of them."""
    q = select(ProfileFact).where(ProfileFact.user_id == user_id)

    def kept(rows) -> list[ProfileFact]:
        # Spec 092: never a Social Security number an older version kept.
        return [
            f
            for f in rows
            if not ssn_removed(f) and not is_ssn_value(f.answer, f.question)
        ]

    if limit is None:
        return kept(await db.scalars(q.order_by(ProfileFact.created_at)))
    newest = kept(
        await db.scalars(q.order_by(ProfileFact.created_at.desc()).limit(limit))
    )
    return newest[::-1]


def _labels(text: str) -> dict[str, int]:
    """A profile text's line labels ("Email", a question…), for shadow mode:
    which lines differ, never their values."""
    out: dict[str, int] = {}
    for line in text.splitlines():
        label = line.split(":", 1)[0].split(" -> ", 1)[0].strip()[:80]
        if label:
            out[label] = out.get(label, 0) + 1
    return out


async def profile_text(db: AsyncSession, user: User) -> str:
    """The grounded text Claude writes from. From the career profile store
    when it serves the user (spec 083, R6); in shadow mode the store's text
    is worked out too and the differing line labels are logged.

    Whatever built it, the text leaves through one last check (spec 092):
    anything shaped like a Social Security number says "[removed]"."""
    return scrub_ssn(await _profile_text(db, user))


async def _profile_text(db: AsyncSession, user: User) -> str:
    from app.profile import read as profile_read
    from app.profile import switch

    if await switch.uses_store(db, user):
        return await profile_read.master_profile_text(db, user)
    text = await _legacy_profile_text(db, user)
    if await switch.shadowing(db, user):
        try:
            mine = await profile_read.master_profile_text(db, user)
            switch.compare("master_profile", user.id, _labels(text), _labels(mine))
        except Exception:  # noqa: BLE001 — shadow never breaks the real one
            logging.getLogger(__name__).warning(
                "profile shadow master text failed", exc_info=True
            )
    return text


async def _legacy_profile_text(db: AsyncSession, user: User) -> str:
    p = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user.id)
    )
    # Never a one-time code, password… an older Job Catcher stored (spec 055).
    # Never the user's own self-identification, health or legal answers
    # (spec 060): those go to their own Job Catcher only.
    answers = without_personal(
        without_secrets(
            await db.scalars(
                select(CustomAnswer).where(CustomAnswer.user_id == user.id)
            )
        )
    )
    resume = await master_resume(db, user.id)
    told = await facts(db, user.id)
    # Pay, place, avoid words and skills from their one place (spec 049 D).
    eff = resolve(
        p,
        skills=await my_skills(db, user.id),
        years=years_from_history(resume.parsed_history) if resume else None,
    )
    currency = default_currency(p)

    tri = lambda v: "Yes" if v is True else "No" if v is False else None  # noqa: E731
    pairs = [
        (
            "Name",
            " ".join(x for x in [p and p.first_name, p and p.last_name] if x) or None,
        ),
        ("Email", user.email),
        ("Phone", p and p.phone),
        ("Location", ", ".join(x for x in [p and p.city, p and p.state] if x) or None),
        ("LinkedIn", p and p.linkedin_url),
        ("GitHub", p and p.github_url),
        ("Portfolio", p and p.portfolio_url),
        ("Authorized to work", tri(p and p.authorized_to_work)),
        ("Needs visa sponsorship", tri(p and p.requires_sponsorship)),
        ("Willing to relocate", tri(p and p.willing_to_relocate)),
        ("Citizen of their country", tri(p and p.citizen)),
        ("Lives in their country", tri(p and p.based_in_country)),
        (
            f"Desired salary ({currency} a year)",
            f"{p.desired_salary:,}" if p and p.desired_salary else None,
        ),
        ("Minimum pay", pay_words(eff.min_pay)),
        ("Where I want to work", where_words(eff)),
        ("Years of experience (from résumé dates)", eff.years),
        ("Skills I have", ", ".join(eff.skills) or None),
        ("Jobs to avoid (words)", ", ".join(eff.avoid_words) or None),
        ("Companies to skip", ", ".join(eff.skip_companies) or None),
        ("Earliest start / notice", p and p.notice_period),
    ]
    lines = [f"- {k}: {v}" for k, v in pairs if v not in (None, "")]
    if answers:
        lines.append("\nPreviously answered application questions:")
        lines += [f'- "{a.question_text}" -> {a.answer}' for a in answers]
    if told:
        lines.append(
            "\nThings I told Claude that my résumé doesn't say (true, use them):"
        )
        lines += [f'- "{f.question}" -> {f.answer}' for f in told]
    text = resume.extracted_text if resume else None
    if text and text.strip():
        lines.append(
            "\nRésumé (source of truth — job titles, employers, dates, "
            "education, skills):"
        )
        lines.append(text.strip())
    return "\n".join(lines) or "(no profile or résumé saved yet)"
