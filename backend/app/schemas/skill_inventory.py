"""Pydantic schemas for Skills I have (spec 047 C)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.resume_block import SkillOut

Level = Literal["have", "some", "no"]


class SkillItem(BaseModel):
    skill: str
    label: str
    level: Level
    updated_at: datetime | None = None


class SkillSet(BaseModel):
    skill: str = Field(min_length=1, max_length=40)
    level: Level


class JobSkillsOut(BaseModel):
    # The posting's skills your master résumé doesn't show and you haven't
    # answered yet: the quick cards.
    ask: list[SkillOut]
    # No master résumé yet: nothing to compare with.
    no_master: bool = False
