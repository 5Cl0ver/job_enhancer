"""Pydantic schemas for résumé pieces (spec 047 A)."""

import uuid
from typing import Literal

from pydantic import BaseModel, Field


class ResumePieceOut(BaseModel):
    id: uuid.UUID
    kind: str
    section: str
    prefix: str
    role_ref: str | None
    text: str
    tags: list[str]
    locked: bool
    default_on: bool
    edited: bool
    # False: its line left the master; kept because the user changed it.
    in_master: bool
    position: int
    text_hash: str

    model_config = {"from_attributes": True}


class MasterRef(BaseModel):
    id: uuid.UUID
    filename: str


class ImportCounts(BaseModel):
    added: int
    kept: int
    removed: int
    set_aside: int


class ResumePiecesOut(BaseModel):
    # The master résumé the pieces come from; null = there is none yet.
    master: MasterRef | None
    # The master changed since the pieces were read: offer to read it again.
    stale: bool = False
    pieces: list[ResumePieceOut]
    # What a read just did (POST /import only).
    result: ImportCounts | None = None


class ResumePiecePatch(BaseModel):
    """Any of: new text (unlocked pieces only), skills, on/off, a move."""

    text: str | None = Field(default=None, max_length=2000)
    tags: list[str] | None = Field(default=None, max_length=50)
    default_on: bool | None = None
    move: Literal["up", "down"] | None = None
