"""Shared wordings (spec 083, research D9).

A wording becomes everyone's when 3 different people linked the same cleaned
wording to the same catalog field, on a form, with accounts at least 7 days
old and not deleted, and no other field has 2 or more people for that
wording (the meaning votes' rule, ``services/fill_rules/votes.py``). A shared
row identifies a question only: it holds no answer, no site and no user.
Custom fields and wordings typed in the app are never shared, nor (spec
084) a wording that reads its yes/no field's opposite
(``matcher.plain_link``). ``promote`` runs daily and also withdraws rows
that no longer qualify.
"""

import uuid
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select

from app.models.user import User
from app.profile import catalog, matcher, store
from app.profile.models import ProfileWording

MIN_PEOPLE = 3
RIVAL_MIN = 2
MIN_ACCOUNT_AGE = timedelta(days=7)


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


async def promote(db, now: datetime | None = None) -> int:
    """Bring the shared rows in line with D9; how many are shared now."""
    now = now or datetime.now(UTC)
    rows = (
        await db.execute(
            select(
                ProfileWording.cleaned,
                ProfileWording.field_key,
                ProfileWording.user_id,
                ProfileWording.original,
                ProfileWording.lang,
                User.created_at,
            )
            .join(User, User.id == ProfileWording.user_id)
            .where(
                ProfileWording.user_id.is_not(None),
                ProfileWording.from_form.is_(True),
                User.deleted_at.is_(None),
            )
        )
    ).all()
    people: dict[str, dict[str, set]] = defaultdict(lambda: defaultdict(set))
    texts: dict[tuple[str, str], Counter] = defaultdict(Counter)
    langs: dict[tuple[str, str], Counter] = defaultdict(Counter)
    for cleaned, key, uid, original, lang, created in rows:
        if catalog.field(key) is None:  # a custom field: never shared
            continue
        if not matcher.plain_link(cleaned, key):  # reads the opposite (084)
            continue
        created = _aware(created)
        if created is None or now - created < MIN_ACCOUNT_AGE:
            continue
        people[cleaned][key].add(uid)
        texts[(cleaned, key)][original] += 1
        langs[(cleaned, key)][lang or "en"] += 1

    wanted: dict[str, tuple[str, int]] = {}
    for cleaned, by_field in people.items():
        counts = {k: len(v) for k, v in by_field.items()}
        winners = [k for k, n in counts.items() if n >= MIN_PEOPLE]
        if len(winners) != 1:
            continue
        key = winners[0]
        if any(n >= RIVAL_MIN for k, n in counts.items() if k != key):
            continue  # disputed
        built_in = catalog.example_field(cleaned)
        if built_in is not None and built_in != key:
            continue  # never over the catalog's own wording of another field
        wanted[cleaned] = (key, counts[key])

    current = {w.cleaned: w for w in await store.shared_wordings(db)}
    gone = [w.id for c, w in current.items() if c not in wanted]
    if gone:
        await db.execute(delete(ProfileWording).where(ProfileWording.id.in_(gone)))
    for cleaned, (key, n) in wanted.items():
        original = _most_common(texts[(cleaned, key)])
        lang = _most_common(langs[(cleaned, key)])
        row = current.get(cleaned)
        if row is None:
            db.add(
                ProfileWording(
                    id=uuid.uuid4(),
                    user_id=None,
                    cleaned=cleaned,
                    original=original[:500],
                    field_key=key,
                    lang=lang,
                    linked_by="shared",
                    from_form=True,
                    sites_seen=[],
                    times_seen=n,
                    people=n,
                    created_at=now,
                    updated_at=now,
                )
            )
        else:
            row.field_key, row.people, row.times_seen = key, n, n
            row.original = original[:500]
            row.updated_at = now
    await db.flush()
    return len(wanted)


def _most_common(counter: Counter) -> str:
    """The most common; a tie goes to the first in order (stable day to day)."""
    top = max(counter.values())
    return sorted(k for k, n in counter.items() if n == top)[0]


async def promote_daily(session_factory) -> None:
    """The daily job: its own session and commit."""
    async with session_factory() as db:
        await promote(db)
        await db.commit()
