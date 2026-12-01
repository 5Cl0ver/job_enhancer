"""Pydantic schemas for résumé pieces (spec 047 A)."""

import uuid
from typing import Annotated, Literal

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


# --------------------------------------------------------------------------- #
# The résumé builder (spec 047 B)
# --------------------------------------------------------------------------- #
class BuildChoices(BaseModel):
    """The user's choices in the builder's sheet, by piece ``text_hash``:
    on/off for the pieces they changed, and the order of the ones they moved.
    Empty = the builder picks."""

    on: dict[str, bool] = Field(default_factory=dict, max_length=400)
    order: list[str] = Field(default_factory=list, max_length=400)
    # Skills you have that you don't want added to this résumé (spec 047 C).
    skills_off: list[str] = Field(default_factory=list, max_length=100)
    # Skills you said you have "a little" that you chose to add to this
    # résumé anyway (spec 050 C). Only "a little" ones: never a "No".
    skills_on: list[str] = Field(default_factory=list, max_length=100)
    # Bullets reworded for this résumé only (Smart boost, spec 049 J): each is
    # checked again for new facts, the piece itself never changes.
    reworded: dict[str, Annotated[str, Field(max_length=600)]] = Field(
        default_factory=dict, max_length=60
    )


class SkillOut(BaseModel):
    """A skill as kept ("kubernetes") and as shown ("Kubernetes")."""

    skill: str
    label: str


class AnsweredSkill(SkillOut):
    """A skill this job asks for that you already answered "A little" or
    "No" (spec 050 C), shown with your answer so you can change it. ``added``:
    an "A little" one you chose to add to this résumé."""

    level: str
    added: bool = False


class BuildPick(BaseModel):
    hash: str
    kind: str
    text: str
    group: str
    on: bool
    choosable: bool
    reason: str
    reworded: bool = False
    skills: list[str]
    user_set: bool


class BuildGroup(BaseModel):
    key: str
    title: str


class BuildScore(BaseModel):
    score: int
    matched: list[str]
    missing: list[str]


class BuildPreview(BaseModel):
    markdown: str
    # The PDF as it will be saved, base64 (one request per change).
    pdf_base64: str
    pages: int
    before: BuildScore
    after: BuildScore
    groups: list[BuildGroup]
    picks: list[BuildPick]
    file_name: str
    # Why it can't be approved yet, in plain words ("" = it can).
    layout_problem: str
    notes: list[str]
    # Spec 047 C: the posting's skills you haven't answered yet (quick cards),
    # the ones you have that were added to a skills row, and the ones you
    # have but left out of this résumé.
    ask: list[SkillOut] = Field(default_factory=list)
    added: list[SkillOut] = Field(default_factory=list)
    left_out: list[SkillOut] = Field(default_factory=list)
    # Spec 050 C: the posting's skills you answered "A little" or "No" (with
    # your answer, to change it), and whether your résumé has no skills row
    # to add skills to.
    answered: list[AnsweredSkill] = Field(default_factory=list)
    no_skills_row: bool = False


class BuildApproved(BaseModel):
    resume_id: uuid.UUID
    document_id: uuid.UUID
    filename: str
    score: int
