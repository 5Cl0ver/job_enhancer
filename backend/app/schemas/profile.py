"""The career profile's API shapes (spec 083, contracts section 2)."""

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class AnswerOut(BaseModel):
    id: uuid.UUID | None
    field_key: str
    value: Any
    value_text: str | None
    source: str
    confirmed: bool
    scope: str
    company_key: str | None = None
    saved_job_id: uuid.UUID | None = None
    needs_look: str | None = None
    last_used_at: datetime | None = None
    use_count: int = 0
    updated_at: datetime | None = None


class WordingOut(BaseModel):
    id: uuid.UUID
    text: str
    sites_seen: list[str] = []
    linked_by: str
    field_key: str | None = None


class HistoryOut(BaseModel):
    id: uuid.UUID
    old_value: Any
    old_value_text: str | None
    old_source: str | None
    new_value: Any
    new_source: str | None
    changed_by: str
    reason: str
    created_at: datetime


class FieldView(BaseModel):
    key: str
    label: str
    type: str
    sensitive: bool
    reuse: str
    answer: AnswerOut | None = None
    job_answers: list[AnswerOut] = []
    also_answers: list[WordingOut] = []
    needs_look: str | None = None


class FieldDetail(FieldView):
    history: list[HistoryOut] = []


class SectionView(BaseModel):
    id: str
    label: str
    fields: list[FieldView]


class ProfileView(BaseModel):
    catalog_version: int
    sections: list[SectionView]
    needs_look_count: int


class Hit(BaseModel):
    field_key: str
    label: str
    section: str
    match: str
    matched_text: str
    answer: AnswerOut | None
    score: float


class Hits(BaseModel):
    hits: list[Hit]


class AnswerIn(BaseModel):
    value: Any
    saved_job_id: uuid.UUID | None = None
    company_key: str | None = Field(default=None, max_length=255)
    wording: str | None = Field(default=None, max_length=1000)
    site: str | None = Field(default=None, max_length=255)
    options: list[str] | None = Field(default=None, max_length=200)
    widget: str | None = Field(default=None, max_length=20)


class AnswerChangeOut(BaseModel):
    answer: AnswerOut
    changed: bool
    previous_value: Any = None


class OneAnswer(BaseModel):
    answer: AnswerOut | None


class UsedIn(BaseModel):
    answer_ids: list[uuid.UUID] = Field(default_factory=list, max_length=200)
    field_keys: list[str] = Field(default_factory=list, max_length=200)
    legacy_keys: list[str] = Field(default_factory=list, max_length=200)


class WordingIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    field_key: str = Field(max_length=80)
    site: str | None = Field(default=None, max_length=255)


class WordingPatch(BaseModel):
    field_key: str = Field(max_length=80)


class OneWording(BaseModel):
    wording: WordingOut


class CustomFieldIn(BaseModel):
    label: str = Field(min_length=1, max_length=500)
    type: Literal["text", "long_text", "yes_no", "choice", "number", "date", "essay"]
    reuse: Literal["everywhere", "job", "offer"] | None = None
    options: list[str] | None = Field(default=None, max_length=200)


class CustomFieldOut(BaseModel):
    key: str
    label: str
    type: str
    reuse: str
    sensitive: bool
    merged_into: str | None = None


class OneField(BaseModel):
    field: CustomFieldOut


class MergeIn(BaseModel):
    into: str = Field(max_length=80)


class QuestionIn(BaseModel):
    id: str = Field(max_length=100)
    text: str = Field(max_length=1000)
    options: list[str] | None = Field(default=None, max_length=200)
    site: str | None = Field(default=None, max_length=255)


class ResolveIn(BaseModel):
    questions: list[QuestionIn] = Field(max_length=100)


class MatchOut(BaseModel):
    id: str
    field_key: str | None
    layer: str | None
    answer: AnswerOut | None = None


class ResolveOut(BaseModel):
    matches: list[MatchOut]


class NeedsLookField(BaseModel):
    key: str
    label: str
    section: str
    sensitive: bool


class NeedsLookItem(BaseModel):
    answer: AnswerOut
    field: NeedsLookField
    reason: str


class NeedsLookOut(BaseModel):
    items: list[NeedsLookItem]


class NeedsLookIn(BaseModel):
    action: Literal["keep", "change", "delete"]
    value: Any = None


class ImportSummary(BaseModel):
    counts: dict | None
    finished_at: datetime | None
