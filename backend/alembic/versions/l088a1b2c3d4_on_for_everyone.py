"""Job Catcher's switches on for everyone (spec 088): data only

Revision ID: l088a1b2c3d4
Revises: k087f6a1b2c3
Create Date: 2026-12-18

The owner's go (2026-12-18): every Job Catcher switch that was off or a
pilot is on for every account. The code now reads a missing row as on; this
updates only the switch rows that already exist in ``app_settings``:

- mode switches (``MODE_KEYS``): ``mode`` becomes ``"on"``.
- enabled switches (``ENABLED_KEYS``): ``enabled`` becomes ``true``.

Nothing else in a row changes (``pilot_users``, ``ai``, blocked lists and
rule ids stay as they are), no other row is touched, and no table, column or
user data is changed. A row already on is left alone. Each changed row keeps
what it was under ``_before_088``, and the downgrade puts exactly that back
(a row admin has saved since has no ``_before_088``: the downgrade leaves
admin's choice as it is).
"""

import sqlalchemy as sa

from alembic import op

revision = "l088a1b2c3d4"
down_revision = "k087f6a1b2c3"
branch_labels = None
depends_on = None

MODE_KEYS = (
    "profile_store",
    "profile_matcher",
    "work_experience",
    "answer_once",
    "answer_anywhere",
    "fill_map",
    "essay_drafts",
    "review_sources",
)
ENABLED_KEYS = ("fill_know_how", "fill_rules")
MARK = "_before_088"


def _in(keys: tuple[str, ...]) -> str:
    return ", ".join(f"'{k}'" for k in keys)


def _pg_up(field: str, on: str, keys: tuple[str, ...]) -> str:
    v = "CAST(value AS jsonb)"
    return (
        "UPDATE app_settings SET value = CAST("
        f"{v} || jsonb_build_object('{field}', CAST('{on}' AS jsonb), "
        f"'{MARK}', jsonb_build_object('{field}', {v} -> '{field}')) AS json), "
        "updated_at = now() "
        f"WHERE key IN ({_in(keys)}) AND json_typeof(value) = 'object' "
        f"AND ({v} -> '{field}') IS DISTINCT FROM CAST('{on}' AS jsonb)"
    )


def _pg_down(field: str, keys: tuple[str, ...]) -> str:
    v = "CAST(value AS jsonb)"
    before = f"({v} -> '{MARK}' -> '{field}')"
    return (
        "UPDATE app_settings SET value = CAST(CASE "
        f"WHEN {before} IS NULL OR jsonb_typeof({before}) = 'null' "
        f"THEN {v} - '{MARK}' - '{field}' "
        f"ELSE ({v} - '{MARK}') || jsonb_build_object('{field}', {before}) "
        "END AS json), updated_at = now() "
        f"WHERE key IN ({_in(keys)}) AND json_typeof(value) = 'object' "
        f"AND ({v} -> '{MARK}') IS NOT NULL"
    )


def _lite_json(path: str) -> str:
    """The JSON value at ``path`` as JSON (SQLite's json_extract gives 1/0
    for true/false, which json_set would keep as numbers)."""
    return (
        f"json(CASE json_type(value, '{path}') "
        "WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' "
        f"WHEN 'text' THEN json_quote(json_extract(value, '{path}')) "
        f"WHEN 'null' THEN 'null' ELSE coalesce(json_extract(value, '{path}'), 'null') "
        "END)"
    )


def _lite_up(field: str, on: str, keys: tuple[str, ...]) -> str:
    is_on = (
        f"json_type(value, '$.{field}') = 'text' "
        f"AND json_extract(value, '$.{field}') = 'on'"
        if on == '"on"'
        else f"json_type(value, '$.{field}') = 'true'"
    )
    return (
        "UPDATE app_settings SET value = json_set(value, "
        f"'$.{MARK}', json_object('{field}', {_lite_json('$.' + field)}), "
        f"'$.{field}', json('{on}')), updated_at = CURRENT_TIMESTAMP "
        f"WHERE key IN ({_in(keys)}) AND json_type(value) = 'object' "
        f"AND NOT coalesce({is_on}, 0)"
    )


def _lite_down(field: str, keys: tuple[str, ...]) -> str:
    path = f"$.{MARK}.{field}"
    return (
        "UPDATE app_settings SET value = CASE "
        f"WHEN coalesce(json_type(value, '{path}'), 'null') = 'null' "
        f"THEN json_remove(value, '$.{MARK}', '$.{field}') "
        f"ELSE json_set(json_remove(value, '$.{MARK}'), '$.{field}', "
        f"{_lite_json(path)}) END, updated_at = CURRENT_TIMESTAMP "
        f"WHERE key IN ({_in(keys)}) AND json_type(value) = 'object' "
        f"AND json_type(value, '$.{MARK}') IS NOT NULL"
    )


def _sqlite() -> bool:
    return op.get_context().dialect.name == "sqlite"


def upgrade() -> None:
    up = _lite_up if _sqlite() else _pg_up
    op.execute(sa.text(up("mode", '"on"', MODE_KEYS)))
    op.execute(sa.text(up("enabled", "true", ENABLED_KEYS)))


def downgrade() -> None:
    down = _lite_down if _sqlite() else _pg_down
    op.execute(sa.text(down("mode", MODE_KEYS)))
    op.execute(sa.text(down("enabled", ENABLED_KEYS)))
