"""Pydantic schemas for letter pieces and the letter builder (spec 047 C)."""

import uuid
from typing import Literal

from pydantic import BaseModel, Field

Kind = Literal["hook", "story", "close"]


class LetterBlockOut(BaseModel):
    id: uuid.UUID
    kind: str
    title: str
    text: str
    tags: list[str]
    position: int

    model_config = {"from_attributes": True}


class LetterBlockIn(BaseModel):
    kind: Kind
    text: str = Field(min_length=1, max_length=3000)
    title: str = Field(default="", max_length=200)
    # None = found from the text.
    tags: list[str] | None = Field(default=None, max_length=50)


class LetterBlockPatch(BaseModel):
    """Any of: new text (its skills found again unless ``tags`` is given),
    a new name, new skills, a move."""

    text: str | None = Field(default=None, max_length=3000)
    title: str | None = Field(default=None, max_length=200)
    tags: list[str] | None = Field(default=None, max_length=50)
    move: Literal["up", "down"] | None = None


class LetterChoices(BaseModel):
    """The piece for each part (its id, or "none" to leave it out); a part
    not given gets the best one. ``hello_name``: the hiring manager's name."""

    hook: str | None = Field(default=None, max_length=40)
    story: str | None = Field(default=None, max_length=40)
    close: str | None = Field(default=None, max_length=40)
    hello_name: str = Field(default="", max_length=120)


class LetterOption(BaseModel):
    id: str
    title: str
    text: str
    tags: list[str]
    shows: list[str]


class LetterWarning(BaseModel):
    code: str
    text: str


class LetterPreview(BaseModel):
    text: str
    words: int
    greeting: str
    signature: str
    parts: dict[str, str | None]
    options: dict[str, list[LetterOption]]
    warnings: list[LetterWarning]
    company: str
    job_title: str


class LetterApproved(BaseModel):
    id: uuid.UUID
    words: int
