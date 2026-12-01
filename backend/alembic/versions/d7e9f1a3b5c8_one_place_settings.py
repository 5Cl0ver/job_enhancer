"""Knows you: each setting in one place (spec 049 D)

Revision ID: d7e9f1a3b5c8
Revises: c4e5f6a7b8d0
Create Date: 2026-12-01

The profile owns minimum pay, where I want to work (place, radius, remote),
avoid words and skipped companies. Résumé types and bots keep only
overrides (null = use the profile).

- application_profiles: min_pay, search_place, search_radius,
  search_radius_unit, remote_rule, avoid_words, skip_companies (all nullable).
- bots.remote: nullable (null = the profile's).
- Data: each user's values are COPIED into the profile — the most used bot
  first (latest run, then latest edit), a résumé type's minimum when no bot
  has one. Every override that now equals what it would fall back to is
  cleared; one that differs is kept. Where the old "nothing" would now pick
  up the profile's value, an explicit "none here" override keeps today's
  behaviour (bot place {"anywhere": true}, bot radius 0, type min_pay 0).
  Avoid words every résumé type has, and companies every bot skips, move to
  the profile. Nothing is dropped.
- Downgrade puts the profile's values back on the types and bots, then drops
  the columns.

The planning is pure (``plan_up`` / ``plan_down``: plain dicts in, changes
out) so the copy rules are tested on fixtures without a database.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

import sqlalchemy as sa

from alembic import context, op

revision = "d7e9f1a3b5c8"
down_revision = "c4e5f6a7b8d0"
branch_labels = None
depends_on = None

PER_YEAR = {"hour": 2080, "day": 260, "week": 52, "month": 12, "year": 1}
REMOTE_DEFAULT = "any"
_COUNTRY = {
    "united states": "US",
    "united states of america": "US",
    "usa": "US",
    "canada": "CA",
    "united kingdom": "GB",
    "germany": "DE",
    "france": "FR",
    "australia": "AU",
    "india": "IN",
    "mexico": "MX",
}

PROFILE_COLUMNS = (
    ("min_pay", sa.JSON(none_as_null=True)),
    ("search_place", sa.JSON(none_as_null=True)),
    ("search_radius", sa.Integer()),
    ("search_radius_unit", sa.String(2)),
    ("remote_rule", sa.String(4)),
    ("avoid_words", sa.JSON(none_as_null=True)),
    ("skip_companies", sa.JSON(none_as_null=True)),
)


# --------------------------------------------------------------------------- #
# Pure planning
# --------------------------------------------------------------------------- #
def _fold(text: Any) -> str:
    return " ".join(str(text or "").casefold().split())


def _yearly(pay: Any) -> tuple[float, str] | None:
    if not isinstance(pay, dict):
        return None
    try:
        amount = float(pay.get("amount") or 0)
    except (TypeError, ValueError):
        return None
    if amount <= 0:
        return None
    per = PER_YEAR.get(str(pay.get("period") or "year"), 1)
    return round(amount * per), str(pay.get("currency") or "USD").upper()


def _track_pay(value: Any) -> tuple[float, str] | None:
    return (float(value), "USD") if value else None


def _place_key(place: Any) -> tuple[str, str] | None:
    if not isinstance(place, dict) or place.get("anywhere"):
        return None
    text = _fold(place.get("text")) or _fold(
        ", ".join(str(place[k]) for k in ("city", "region") if place.get(k))
    )
    country = str(place.get("country") or "").strip().upper()
    return (text, country) if text or country else None


def _address(profile: dict) -> dict | None:
    text = ", ".join(
        " ".join(str(profile[k]).split())
        for k in ("city", "state")
        if profile.get(k) and str(profile[k]).strip()
    )
    raw = " ".join(str(profile.get("country") or "").split())
    # Any country kept (a name not in the short table stays as written, so
    # it never matches a bot's code by accident and the bot keeps its own).
    country = (
        raw.upper() if len(raw) == 2 else _COUNTRY.get(raw.casefold(), raw) or None
    )
    out = {k: v for k, v in (("text", text), ("country", country)) if v}
    return out or None


def _same_place(a: Any, b: Any) -> bool:
    ka, kb = _place_key(a), _place_key(b)
    if ka is None or kb is None:
        return ka is kb
    # Same text AND same country (a missing one differs: clearing the bot's
    # would add or drop a country filter).
    return ka == kb


def _common(lists: list[list]) -> list[str]:
    """Words in every list (any case), in the first list's order."""
    if not lists or any(not ls for ls in lists):
        return []
    rest = [{_fold(w) for w in ls} for ls in lists[1:]]
    out, seen = [], set()
    for w in lists[0]:
        key = _fold(w)
        if key and key not in seen and all(key in r for r in rest):
            seen.add(key)
            out.append(" ".join(str(w).split()))
    return out


def _without(items: Any, drop: list[str]) -> list[str]:
    gone = {_fold(w) for w in drop}
    return [w for w in items or [] if _fold(w) not in gone]


def _when(value: Any) -> float:
    if isinstance(value, datetime):
        return value.timestamp()
    if isinstance(value, str) and value:
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
        except ValueError:
            return 0.0
    return 0.0


def most_used_first(bots: list[dict]) -> list[dict]:
    """Latest run first (never run: last), then latest edit."""
    return sorted(
        bots,
        key=lambda b: (_when(b.get("last_run_at")), _when(b.get("updated_at"))),
        reverse=True,
    )


def plan_up(
    profile: dict | None, tracks: list[dict], bots: list[dict]
) -> tuple[dict, dict[Any, dict], dict[Any, dict]]:
    """One user's copy: (profile changes, {track id: changes}, {bot id:
    changes}). Rows are plain dicts; only changed keys are returned."""
    profile = dict(profile or {})
    prof: dict = {}
    track_ch: dict[Any, dict] = {}
    bot_ch: dict[Any, dict] = {}
    ordered = most_used_first(bots)
    seed = ordered[0] if ordered else None

    def bot_set(b: dict, key: str, value: Any) -> None:
        if b.get(key) != value:
            bot_ch.setdefault(b["id"], {})[key] = value

    def track_set(t: dict, key: str, value: Any) -> None:
        if t.get(key) != value:
            track_ch.setdefault(t["id"], {})[key] = value

    # Minimum pay: the most used bot's, else the latest edited type's.
    pay = next((b["min_pay"] for b in ordered if _yearly(b.get("min_pay"))), None)
    if pay is not None:
        pay = {
            "amount": float(pay.get("amount") or 0),
            "currency": str(pay.get("currency") or "USD").upper(),
            "period": str(pay.get("period") or "year"),
        }
    else:
        latest = sorted(
            (t for t in tracks if t.get("min_pay")),
            key=lambda t: _when(t.get("updated_at")),
            reverse=True,
        )
        if latest:
            pay = {
                "amount": float(latest[0]["min_pay"]),
                "currency": "USD",
                "period": "year",
            }
    if pay is not None:
        prof["min_pay"] = pay
    floor = _yearly(pay)
    track_floor: dict[Any, tuple | None] = {}
    for t in tracks:
        old = _track_pay(t.get("min_pay"))
        if old is not None and old == floor:
            track_set(t, "min_pay", None)  # same as the profile
        elif old is None and floor is not None:
            track_set(t, "min_pay", 0)  # "none for this type", as before
        track_floor[t["id"]] = old
    for b in bots:
        old_bot = _yearly(b.get("min_pay"))
        if old_bot is None:
            if b.get("min_pay") is not None:
                bot_set(b, "min_pay", None)  # an empty one meant "the type's"
            continue
        type_old = track_floor.get(b.get("resume_track_id"))
        fallback = type_old if b.get("resume_track_id") in track_floor else floor
        if old_bot == fallback:
            bot_set(b, "min_pay", None)

    if seed is not None:
        # Remote rule.
        remote = seed.get("remote") or REMOTE_DEFAULT
        prof["remote_rule"] = remote
        for b in bots:
            if (b.get("remote") or REMOTE_DEFAULT) == remote:
                bot_set(b, "remote", None)

        # Radius.
        radius = seed.get("radius") or None
        unit = seed.get("radius_unit") or "mi"
        if radius:
            prof["search_radius"], prof["search_radius_unit"] = radius, unit
        for b in bots:
            own = b.get("radius") or None
            if own == radius and (not own or (b.get("radius_unit") or "mi") == unit):
                bot_set(b, "radius", None)
            elif own is None:
                bot_set(b, "radius", 0)  # "the board's default", as before

        # Place: the seed's, when it isn't just the address.
        address = _address(profile)
        seed_place = seed.get("place")
        own_place = profile.get("search_place")
        if (
            _place_key(own_place) is None
            and _place_key(seed_place) is not None
            and not _same_place(seed_place, address)
        ):
            prof["search_place"] = {
                k: v
                for k, v in dict(seed_place).items()
                if k in ("text", "country", "region", "city") and v
            }
        effective = prof.get("search_place") or own_place or address
        for b in bots:
            place = b.get("place")
            if _place_key(place) is None:
                # No place before: stays "anywhere" whatever the profile says
                # (never limited to the address or its country by surprise).
                bot_set(b, "place", {"anywhere": True})
            elif _same_place(place, effective):
                bot_set(b, "place", None)

    # Avoid words every type has; companies every bot skips.
    excludes = [list((t.get("skip_rules") or {}).get("exclude") or []) for t in tracks]
    words = _common(excludes)
    if words:
        prof["avoid_words"] = words
        for t in tracks:
            skip = dict(t.get("skip_rules") or {})
            skip["exclude"] = _without(skip.get("exclude"), words)
            track_set(t, "skip_rules", skip)
    skipped = [list((b.get("rules") or {}).get("skip_companies") or []) for b in bots]
    companies = _common(skipped)
    if companies:
        prof["skip_companies"] = companies
        for b in bots:
            rules = dict(b.get("rules") or {})
            rules["skip_companies"] = _without(rules.get("skip_companies"), companies)
            bot_set(b, "rules", rules)
    return prof, track_ch, bot_ch


def plan_down(
    profile: dict | None, tracks: list[dict], bots: list[dict]
) -> tuple[dict[Any, dict], dict[Any, dict]]:
    """Put the profile's values back on the types and bots (the old shape)."""
    profile = dict(profile or {})
    track_ch: dict[Any, dict] = {}
    bot_ch: dict[Any, dict] = {}
    floor = _yearly(profile.get("min_pay"))
    usd = floor[0] if floor and floor[1] == "USD" else None
    # Types that used the profile's minimum (null today).
    defers = {t["id"] for t in tracks if t.get("min_pay") is None}
    for t in tracks:
        ch: dict = {}
        value = t.get("min_pay")
        if value is None and usd:
            ch["min_pay"] = int(usd)
        elif value == 0:
            ch["min_pay"] = None
        words = list(profile.get("avoid_words") or [])
        if words:
            skip = dict(t.get("skip_rules") or {})
            mine = list(skip.get("exclude") or [])
            skip["exclude"] = mine + _without(words, mine)
            ch["skip_rules"] = skip
        if ch:
            track_ch[t["id"]] = ch
    place = dict(profile.get("search_place") or _address(profile) or {})
    if len(str(place.get("country") or "")) != 2:
        place.pop("country", None)  # bots keep two-letter codes only
    place = place or None
    for b in bots:
        ch = {}
        if b.get("remote") is None:
            ch["remote"] = profile.get("remote_rule") or REMOTE_DEFAULT
        if b.get("radius") is None:
            ch["radius"] = profile.get("search_radius")
            ch["radius_unit"] = profile.get("search_radius_unit") or "mi"
        elif b.get("radius") == 0:
            ch["radius"] = None
        if b.get("place") is None:
            ch["place"] = dict(place) if place else None
        elif (b.get("place") or {}).get("anywhere"):
            ch["place"] = None
        pay = b.get("min_pay")
        if pay is None and floor and not usd:
            # A non-USD minimum can't go on the type (USD only): on the bot.
            if b.get("resume_track_id") in defers:
                ch["min_pay"] = dict(profile["min_pay"])
        elif isinstance(pay, dict) and not _yearly(pay):
            ch["min_pay"] = None
        companies = list(profile.get("skip_companies") or [])
        if companies:
            rules = dict(b.get("rules") or {})
            mine = list(rules.get("skip_companies") or [])
            rules["skip_companies"] = mine + _without(companies, mine)
            ch["rules"] = rules
        ch = {k: v for k, v in ch.items() if b.get(k) != v}
        if ch:
            bot_ch[b["id"]] = ch
    return track_ch, bot_ch


# --------------------------------------------------------------------------- #
# Tables (lightweight, only the columns used)
# --------------------------------------------------------------------------- #
def _profiles(with_new: bool) -> sa.Table:
    cols = [
        sa.column("user_id", sa.Uuid()),
        sa.column("city", sa.String()),
        sa.column("state", sa.String()),
        sa.column("country", sa.String()),
    ]
    if with_new:
        cols += [sa.column(name, type_) for name, type_ in PROFILE_COLUMNS]
    return sa.table("application_profiles", *cols)


_tracks = sa.table(
    "resume_tracks",
    sa.column("id", sa.Uuid()),
    sa.column("user_id", sa.Uuid()),
    sa.column("min_pay", sa.Integer()),
    sa.column("skip_rules", sa.JSON(none_as_null=True)),
    sa.column("updated_at", sa.DateTime(timezone=True)),
)
_bots = sa.table(
    "bots",
    sa.column("id", sa.Uuid()),
    sa.column("user_id", sa.Uuid()),
    sa.column("resume_track_id", sa.Uuid()),
    sa.column("place", sa.JSON(none_as_null=True)),
    sa.column("radius", sa.Integer()),
    sa.column("radius_unit", sa.String()),
    sa.column("remote", sa.String()),
    sa.column("min_pay", sa.JSON(none_as_null=True)),
    sa.column("rules", sa.JSON(none_as_null=True)),
    sa.column("last_run_at", sa.DateTime(timezone=True)),
    sa.column("updated_at", sa.DateTime(timezone=True)),
)


def _load(bind, with_new: bool) -> dict[Any, dict]:
    users: dict[Any, dict] = {}

    def user(uid):
        return users.setdefault(uid, {"profile": None, "tracks": [], "bots": []})

    profiles = _profiles(with_new)
    for row in bind.execute(sa.select(profiles)).mappings():
        user(row["user_id"])["profile"] = dict(row)
    for row in bind.execute(sa.select(_tracks)).mappings():
        user(row["user_id"])["tracks"].append(dict(row))
    for row in bind.execute(sa.select(_bots)).mappings():
        user(row["user_id"])["bots"].append(dict(row))
    return users


def _write(bind, table: sa.Table, key: str, changes: dict[Any, dict]) -> None:
    for row_id, values in changes.items():
        bind.execute(sa.update(table).where(table.c[key] == row_id).values(**values))


def upgrade() -> None:
    for name, type_ in PROFILE_COLUMNS:
        op.add_column("application_profiles", sa.Column(name, type_, nullable=True))
    with op.batch_alter_table("bots") as batch:
        batch.alter_column(
            "remote",
            existing_type=sa.String(4),
            nullable=True,
            server_default=None,
        )
    if context.is_offline_mode():
        return  # the copy needs the rows (an online upgrade)
    bind = op.get_bind()
    profiles = _profiles(with_new=True)
    for uid, data in _load(bind, with_new=False).items():
        prof, track_ch, bot_ch = plan_up(data["profile"], data["tracks"], data["bots"])
        if prof:
            if data["profile"] is None:
                bind.execute(sa.insert(profiles).values(user_id=uid, **prof))
            else:
                bind.execute(
                    sa.update(profiles).where(profiles.c.user_id == uid).values(**prof)
                )
        _write(bind, _tracks, "id", track_ch)
        _write(bind, _bots, "id", bot_ch)


def downgrade() -> None:
    if not context.is_offline_mode():
        bind = op.get_bind()
        for data in _load(bind, with_new=True).values():
            track_ch, bot_ch = plan_down(data["profile"], data["tracks"], data["bots"])
            _write(bind, _tracks, "id", track_ch)
            _write(bind, _bots, "id", bot_ch)
        op.execute("UPDATE bots SET remote = 'any' WHERE remote IS NULL")
    with op.batch_alter_table("bots") as batch:
        batch.alter_column(
            "remote",
            existing_type=sa.String(4),
            nullable=False,
            server_default="any",
        )
    for name, _type in reversed(PROFILE_COLUMNS):
        op.drop_column("application_profiles", name)
