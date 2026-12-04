"""A posting's workplace and where its pay comes from (spec 053)

Revision ID: a0e1f2a3b4c5
Revises: f8a9b0c1d2e4
Create Date: 2026-12-04

- job_listings.workplace: "remote" | "hybrid" | "onsite" | "unknown", read
  from the posting's own words (nullable).
- job_listings.salary_source: "posting" (its own words state the pay) or
  "listing" (a job site's number) (nullable).
- Data: both are filled in for existing listings. Nothing else is touched:
  no listing's title, place, text, pay or remote flag changes. The reading
  below is a frozen copy of the app's rules as of this revision (the app's
  own code may change later; a migration must not).
- Downgrade drops the two columns.
"""

from __future__ import annotations

import re

import sqlalchemy as sa

from alembic import context, op

revision = "a0e1f2a3b4c5"
down_revision = "f8a9b0c1d2e4"
branch_labels = None
depends_on = None

_BATCH = 300

# ---- Frozen copy of app/services/workplace.py (spec 053) ----------------- #
_I = re.IGNORECASE
_HYBRID_LOCATION = re.compile(r"\bhybrid\b", _I)
_HYBRID_TITLE = re.compile(
    r"[(\[]\s*hybrid\b|(?:^|\s)[-–—|,/]\s*hybrid\b|\bhybrid\s*[-–—|,/)\]]"
    r"|\bhybrid\s*$|\bhybrid\s+(?:role|position|schedule|remote|work|working"
    r"|onsite|on-site|in-office|opportunity)\b",
    _I,
)
_REMOTE = re.compile(r"(?<![-\w])(?<!not )(?<!no )(?<!non )remote\b", _I)
_ONSITE = re.compile(r"\bon[-\s]?site\b|\bin[-\s]office\b", _I)
_LABEL = (
    r"\b(?:workplace|work|location|employment|remote|schedule|work\s+schedule)"
    r"\s+(?:type|model|status|arrangement|setting)\s*:\s*"
)
_NOT = r"(?<!not\s)(?<!never\s)(?<!n't\s)"
_ROLE_IS = r"\b(?:this|the)\s+(?:role|position|job)\s+is\s+"
_SOFT = r"(?:(?!not\b|never\b)\w+\s+){0,2}"
_HYBRID_STRONG = re.compile(
    rf"#LI-Hybrid\b|{_LABEL}hybrid\b|{_ROLE_IS}(?:a\s+)?hybrid\b"
    r"|\bthis\s+is\s+a\s+hybrid\s+(?:role|position|job)\b|\bhybrid\s*\(\s*\d"
    r"|\b\d\s*(?:days?|x)\s*(?:a|per|/)\s*week\s+(?:in[-\s]office|in\s+the\s+office"
    r"|on[-\s]?site)\b|\bhybrid\s+work\s+environment\s+(?:in|at)\s+(?-i:[A-Z])",
    _I,
)
_HYBRID_WEAK = re.compile(
    r"[(\[]\s*hybrid\s*[)\]]|\bhybrid\s+(?:role|position|schedule|work\s+"
    r"(?:arrangement|model|schedule)|working\s+(?:model|arrangement)|workplace)\b",
    _I,
)
_ONSITE_TEXT = re.compile(
    rf"#LI-Onsite\b|{_LABEL}(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b"
    rf"|{_ROLE_IS}{_SOFT}(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b"
    r"|\bthis\s+is\s+an?\s+(?:fully\s+|100%\s+)?(?:on[-\s]?site|in[-\s]office"
    r"|in[-\s]person)\s+(?:role|position|job)\b"
    rf"|{_NOT}\b(?:fully|100%)\s+(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b",
    _I,
)
_REMOTE_TEXT = re.compile(
    rf"#LI-Remote\b|{_LABEL}(?:fully\s+)?remote\b|{_ROLE_IS}{_SOFT}remote\b"
    r"|\bthis\s+is\s+an?\s+(?:fully\s+|100%\s+)?remote\s+(?:role|position|job)\b"
    rf"|{_NOT}\b(?:fully|100%)\s+remote\b",
    _I,
)


def read_workplace(title, location, description, claimed_remote) -> str:
    title, location, description = title or "", location or "", description or ""
    if _HYBRID_TITLE.search(title) or _HYBRID_LOCATION.search(location):
        return "hybrid"
    if _HYBRID_STRONG.search(description):
        return "hybrid"
    head = f"{title} \n {location}"
    if _REMOTE.search(head):
        return "remote"
    if _ONSITE.search(head):
        return "onsite"
    if _HYBRID_WEAK.search(description):
        return "hybrid"
    if _ONSITE_TEXT.search(description):
        return "onsite"
    if _REMOTE_TEXT.search(description):
        return "remote"
    return "remote" if claimed_remote else "unknown"


def _forms(n: int) -> set[str]:
    """How a posting may write an amount: 88560 → "88,560", "88560", "88.5k"…"""
    out = {f"{n:,}", str(n)}
    if n >= 1000 and n % 1000 == 0:
        out |= {f"{n // 1000}k", f"{n // 1000}K"}
    return out


def read_pay_source(salary_min, salary_max, description) -> str | None:
    """ "posting" when the text writes every stored amount, else "listing";
    None with no pay."""
    amounts = [n for n in (salary_min, salary_max) if n]
    if not amounts:
        return None
    text = description or ""
    if all(any(f in text for f in _forms(int(n))) for n in amounts):
        return "posting"
    return "listing"


# ---- The migration ------------------------------------------------------- #
def _table() -> sa.Table:
    return sa.table(
        "job_listings",
        *(
            sa.column(name)
            for name in (
                "id",
                "title",
                "location",
                "description",
                "is_remote",
                "salary_min",
                "salary_max",
                "workplace",
                "salary_source",
            )
        ),
    )


def backfill(bind) -> int:
    """Fill both columns for every listing. Returns how many were read."""
    t = _table()
    read = 0
    last = None
    while True:
        q = (
            sa.select(
                t.c.id,
                t.c.title,
                t.c.location,
                t.c.description,
                t.c.is_remote,
                t.c.salary_min,
                t.c.salary_max,
            )
            .order_by(t.c.id)
            .limit(_BATCH)
        )
        if last is not None:
            q = q.where(t.c.id > last)
        rows = bind.execute(q).mappings().all()
        if not rows:
            return read
        for r in rows:
            bind.execute(
                sa.update(t)
                .where(t.c.id == r["id"])
                .values(
                    workplace=read_workplace(
                        r["title"],
                        r["location"],
                        r["description"],
                        bool(r["is_remote"]),
                    ),
                    salary_source=read_pay_source(
                        r["salary_min"], r["salary_max"], r["description"]
                    ),
                )
            )
            read += 1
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
