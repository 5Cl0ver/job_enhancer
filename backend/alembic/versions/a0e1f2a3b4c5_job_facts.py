"""A posting's facts, read the same way everywhere (spec 053)

Revision ID: a0e1f2a3b4c5
Revises: f8a9b0c1d2e4
Create Date: 2026-12-04

- job_listings.workplace: "remote" | "hybrid" | "onsite" | "unknown", read
  from the posting's own words (nullable).
- job_listings.salary_source: "posting" (its own words state the pay) or
  "listing" (a job site's number) (nullable).
- Data: every listing is read once with ``app.services.job_facts.tidy`` (the
  same pass every later write gets): its place without the title run into it,
  its text without early line breaks or a repeated block, the pay its own
  words state (over a site's number), and whether it's remote. Only rows that
  change are written. Online upgrades only (the read needs the rows).
- Downgrade drops the two columns; the cleaned places, texts and pay stay
  (they are what the postings say).
"""

from __future__ import annotations

from types import SimpleNamespace

import sqlalchemy as sa

from alembic import context, op

revision = "a0e1f2a3b4c5"
down_revision = "f8a9b0c1d2e4"
branch_labels = None
depends_on = None

_FIELDS = (
    "title",
    "location",
    "description",
    "is_remote",
    "salary_min",
    "salary_max",
    "salary_period",
    "currency",
    "workplace",
    "salary_source",
)
_BATCH = 300


def _table() -> sa.Table:
    return sa.table(
        "job_listings",
        sa.column("id"),
        *(sa.column(name) for name in _FIELDS),
    )


def backfill(bind) -> int:
    """Read every listing once; write the ones that change. Returns how many."""
    from app.services import job_facts

    t = _table()
    changed = 0
    last = None
    while True:
        q = sa.select(t).order_by(t.c.id).limit(_BATCH)
        if last is not None:
            q = q.where(t.c.id > last)
        rows = bind.execute(q).mappings().all()
        if not rows:
            return changed
        for row in rows:
            listing = SimpleNamespace(**{k: row[k] for k in _FIELDS})
            job_facts.tidy(listing)
            new = {k: getattr(listing, k) for k in _FIELDS if k != "title"}
            diff = {k: v for k, v in new.items() if v != row[k]}
            if diff:
                bind.execute(sa.update(t).where(t.c.id == row["id"]).values(**diff))
                changed += 1
        last = rows[-1]["id"]


def upgrade() -> None:
    op.add_column("job_listings", sa.Column("workplace", sa.String(10)))
    op.add_column("job_listings", sa.Column("salary_source", sa.String(20)))
    if context.is_offline_mode():
        return
    backfill(op.get_bind())


def downgrade() -> None:
    with op.batch_alter_table("job_listings") as batch:
        batch.drop_column("salary_source")
        batch.drop_column("workplace")
