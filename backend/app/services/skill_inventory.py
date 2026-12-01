"""Skills I have (spec 047 C): answered once, kept, used only as the user said.

A posting's skills the master résumé doesn't show (``match.match_resume``'s
``missing``) are asked as quick cards: **Have it / A little / No**. The
answers live in ``skill_inventory``; a skill answered once is never asked
again (on any job). Only "have" skills reach a built résumé — and "A little"
ones the user chooses to add to one résumé (spec 050 C) — and only as items
in one of the user's own skills rows (``resume_builder``).

Skills are kept by their lowercase word-list name ("kubernetes", "ci/cd").
"""

import re
import uuid
from collections.abc import Iterable, Sequence

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.skill_inventory import LEVELS, SkillInventory
from app.services import match

MAX_SKILLS = 300
MAX_SKILL_LEN = 40
#: How many cards one job shows at most (the posting's order).
MAX_ASK = 8
_OK = re.compile(r"^[a-z0-9][a-z0-9 +#./&-]*$")


class TooMany(ValueError):
    pass


def clean_skill(skill: str) -> str:
    """The skill as it's kept: lowercase, single spaces. ValueError when it
    isn't a short skill name."""
    s = " ".join((skill or "").lower().split())
    if not s or len(s) > MAX_SKILL_LEN or not _OK.match(s):
        raise ValueError("Write a short skill name, like “Kubernetes”.")
    return s


def clean_level(level: str) -> str:
    if level not in LEVELS:
        raise ValueError("Pick Have it, A little or No.")
    return level


def label(skill: str, *texts: str) -> str:
    """How to show a skill: as the posting (or another text) writes it
    ("Active Directory"), else its own name with a capital first letter."""
    for t in texts:
        if t and (written := match.written_as(t, skill)):
            return written
    return skill[:1].upper() + skill[1:]


def to_ask(missing: Sequence[str], answered: Iterable[str]) -> list[str]:
    """The posting's missing skills not answered yet, in its order."""
    done = {a.lower() for a in answered}
    return [k for k in missing if k.lower() not in done][:MAX_ASK]


def have(rows: Iterable[SkillInventory]) -> list[str]:
    """The skills the user said they have."""
    return [r.skill for r in rows if r.level == "have"]


def for_resume(rows: Iterable[SkillInventory], chosen: Iterable[str]) -> list[str]:
    """The skills one résumé may add (spec 050 C): the ones the user has,
    plus "A little" ones they chose to add to it. Never a "No"."""
    rows = list(rows)
    picked = {" ".join((c or "").lower().split()) for c in chosen}
    some = [r.skill for r in rows if r.level == "some" and r.skill in picked]
    return have(rows) + some


def answered(
    missing: Sequence[str], rows: Iterable[SkillInventory]
) -> list[tuple[str, str]]:
    """(skill, level) of the posting's missing skills already answered "A
    little" or "No", in its order: not asked again, so shown with the answer
    (spec 050 C)."""
    level = {r.skill: r.level for r in rows}
    return [
        (k, level[k.lower()]) for k in missing if level.get(k.lower()) in ("some", "no")
    ]


# --------------------------------------------------------------------------- #
# Database
# --------------------------------------------------------------------------- #
async def list_skills(db: AsyncSession, user_id: uuid.UUID) -> list[SkillInventory]:
    return list(
        await db.scalars(
            select(SkillInventory)
            .where(SkillInventory.user_id == user_id)
            .order_by(SkillInventory.skill)
        )
    )


async def set_level(
    db: AsyncSession, user_id: uuid.UUID, skill: str, level: str
) -> SkillInventory:
    """Keep (or change) the answer for one skill."""
    skill, level = clean_skill(skill), clean_level(level)
    row = await db.scalar(
        select(SkillInventory).where(
            SkillInventory.user_id == user_id, SkillInventory.skill == skill
        )
    )
    if row is None:
        count = len(await list_skills(db, user_id))
        if count >= MAX_SKILLS:
            raise TooMany(f"You can keep up to {MAX_SKILLS} skills.")
        row = SkillInventory(user_id=user_id, skill=skill, level=level)
        db.add(row)
    else:
        row.level = level
    await db.flush()
    return row


async def remove(db: AsyncSession, user_id: uuid.UUID, skill: str) -> bool:
    """Forget one answer (it will be asked again). False when there was none."""
    try:
        skill = clean_skill(skill)
    except ValueError:
        return False
    res = await db.execute(
        delete(SkillInventory).where(
            SkillInventory.user_id == user_id, SkillInventory.skill == skill
        )
    )
    return bool(res.rowcount)
