"""Fill records (spec 060): Job Catcher says what happened to every box on a
Fill press; the app and Claude read the real fill rate.

SECURITY: a fill record never holds what was typed, a question, a label or a
choice's text. Every model here refuses unknown fields (``extra="forbid"``),
and every string is an enum or a short lowercase id, so a value has nowhere
to travel. ``tests/api/test_fill_records_060.py`` proves both.
"""

import uuid
from datetime import datetime
from typing import Literal, get_args

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models.user import User
from app.profile import catalog
from app.profile.interfaces import Layer
from app.services import fill_records as svc
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)

# A short lowercase id ("phone", "how_heard", "job_title"): never free text.
_ID = r"^[a-z][a-z0-9_]{0,39}$"
_CODE = r"^[a-z][a-z0-9_]{0,31}$"
# A widget driver's id ("react_select", "workday_list", 072 D2).
_DRIVER = r"^[a-z][a-z0-9_]{0,23}$"
_VERSION = r"^\d+(\.\d+){1,3}$"
# A domain only: no scheme, no port, no path, no query.
_HOST = r"^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$"
# Spec 084 (data-model 1.2): the catalog field the new path filled from
# ("contact.email") or the word "custom", and the layer that matched it.
# Short ids only (free text is refused); a well-formed one that is no
# catalog field, or no layer of the list, is kept as null (contracts
# section 8).
_FIELD_KEY = r"^(custom|[a-z][a-z0-9_]{0,39}(\.[a-z0-9_]{1,39}){1,2})$"
_LAYER = r"^[a-z][a-z0-9_]{0,19}$"

Widget = Literal[
    "text",
    "textarea",
    "select",
    "combobox",
    "radio",
    "checkbox",
    "file",
    "date",
    "chips",
    "other",
]
# "rule": a box filled from the shared rule map (072 D1).
# 087 PR 4: "answer_anywhere" (the rules engine), "pair" (the user's own
# "same" link), "ai_map" (a confirmed AI page map).
Source = Literal[
    "profile",
    "learned",
    "job_files",
    "ai",
    "rule",
    "answer_anywhere",
    "pair",
    "ai_map",
    "none",
]
Outcome = Literal[
    "verified",
    "did_not_stick",
    "invalid",
    "left_no_answer",
    "left_risky",
    "left_unsure",
    "changed_by_user",
]
# Which rung of the write ladder took (071 A): set as a script does, typed
# like a person, a list's choice clicked again — or (071 B) Chrome's own keys
# and clicks, sent with the debugger permission the user allowed.
Method = Literal["set", "typed", "repicked", "trusted"]
StepKind = Literal[
    "signup",
    "contact",
    "resume",
    "experience",
    "questions",
    "eeo",
    "review",
    "other",
]


# The match layers a box may name (data-model 1.2): the matcher's own, the
# user's pick in "Which is this?" and the legacy layer (research D52).
MATCH_LAYERS = frozenset((*get_args(Layer), "chosen", "legacy"))


class BoxIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # A meaning id from Job Catcher's own vocabulary, or the literal "custom".
    meaning: str = Field(pattern=_ID)
    widget: Widget
    source: Source
    outcome: Outcome
    reason_code: str | None = Field(None, pattern=_CODE)
    method: Method | None = None
    driver: str | None = Field(None, pattern=_DRIVER)
    field_key: str | None = Field(None, max_length=80, pattern=_FIELD_KEY)
    match_layer: str | None = Field(None, pattern=_LAYER)
    # 085-D: typed first because a shared know-how hint said so (never
    # counted for that hint: services/fill_know_how.py). Absent: no hint.
    hinted: StrictBool | None = None

    @field_validator("field_key")
    @classmethod
    def _known_field(cls, v: str | None) -> str | None:
        return v if v == "custom" or (v and catalog.field(v)) else None

    @field_validator("match_layer")
    @classmethod
    def _known_layer(cls, v: str | None) -> str | None:
        return v if v in MATCH_LAYERS else None


class FillRecordIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    install_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    client_record_id: str = Field(
        min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$"
    )
    version: str = Field(max_length=32, pattern=_VERSION)
    saved_job_id: uuid.UUID | None = None
    job_confidence: Literal["linked", "asked", "none"] = "none"
    system: str = Field(pattern=_CODE)
    host: str = Field(max_length=253, pattern=_HOST)
    step_index: int = Field(0, ge=0, le=200)
    step_kind: StepKind = "other"
    trigger: Literal["press", "next_step"] = "press"
    duration_ms: int = Field(0, ge=0, le=3_600_000)
    boxes_seen: int = Field(0, ge=0, le=5000)
    # 085-D: whether the person shared ("Help others fill faster" in Job
    # Catcher's Settings) when this record was made. Only True feeds shared
    # know-how; absent (a Job Catcher before 085-D) never does.
    shared: StrictBool | None = None
    boxes: list[BoxIn] = Field(max_length=svc.MAX_BOXES)


class StoredOut(BaseModel):
    id: uuid.UUID


@router.post("/fill-records", response_model=StoredOut, status_code=201)
@_limiter.limit("60/minute")
async def add_fill_record(
    request: Request,
    response: Response,
    data: FillRecordIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> StoredOut:
    """One fill pass of one step. Sent twice (a retry), it is kept once: the
    second answer is 200 with the same id."""
    record, created = await svc.store(db, user.id, data.model_dump())
    await db.commit()
    if not created:
        response.status_code = 200
    return StoredOut(id=record.id)


class RecordOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    created_at: datetime
    version: str
    system: str
    host: str
    step_index: int
    step_kind: str
    trigger: str
    saved_job_id: uuid.UUID | None
    job_confidence: str
    duration_ms: int
    boxes_seen: int
    answer_known: int
    verified: int
    did_not_stick: int
    invalid: int
    left_for_user: int
    left_unsure: int
    changed_by_user: int


class Rollup(BaseModel):
    records: int
    boxes_seen: int
    answer_known: int
    verified: int
    did_not_stick: int
    invalid: int
    left_for_user: int
    left_unsure: int
    changed_by_user: int
    # Verified boxes over boxes Job Catcher had an answer for; None with none.
    verified_rate: float | None


class SystemRollup(Rollup):
    system: str


class VersionRollup(Rollup):
    version: str


class LayerRollup(BaseModel):
    # The layer that matched the box (084); None is today's path.
    match_layer: str | None
    boxes: int
    answer_known: int
    verified: int
    verified_rate: float | None


class SummaryOut(BaseModel):
    totals: Rollup
    by_system: list[SystemRollup]
    by_version: list[VersionRollup]
    by_layer: list[LayerRollup]


class HistoryOut(BaseModel):
    since: datetime
    records: list[RecordOut]
    summary: SummaryOut


@router.get("/fill-records", response_model=HistoryOut)
@_limiter.limit("60/minute")
async def list_fill_records(
    request: Request,
    since: datetime | None = None,
    system: str | None = Query(None, pattern=_CODE),
    version: str | None = Query(None, max_length=32, pattern=_VERSION),
    limit: int = Query(100, ge=1, le=svc.LIST_MAX),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The user's own fill records since ``since`` (the last 30 days by
    default), newest first, with the fill rate per system, per version and
    per match layer (084)."""
    return await svc.history(
        db, user.id, since=since, system=system, version=version, limit=limit
    )
