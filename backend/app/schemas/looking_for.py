"""What I'm looking for (spec 049 D): the profile's own pay, place, radius,
remote rule, avoid words and skipped companies — the one place each is set.
Résumé types and bots only override them."""

from typing import Literal

from pydantic import BaseModel, Field, field_validator

Period = Literal["hour", "day", "week", "month", "year"]


class Pay(BaseModel):
    amount: float = Field(..., ge=0, le=10_000_000)
    currency: str = Field("USD", pattern=r"^[A-Za-z]{3}$")
    period: Period = "year"

    @field_validator("currency")
    @classmethod
    def _upper(cls, v: str) -> str:
        return v.upper()


class Place(BaseModel):
    text: str | None = Field(None, max_length=120)
    country: str | None = Field(None, pattern=r"^[A-Za-z]{2}$")

    @field_validator("text")
    @classmethod
    def _tidy(cls, v: str | None) -> str | None:
        return " ".join(v.split()) or None if v else None

    @field_validator("country")
    @classmethod
    def _code(cls, v: str | None) -> str | None:
        return v.upper() if v else None


def _list(values: list[str] | None, limit: int, cap: int) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in values or []:
        text = " ".join(str(raw).split())[:limit]
        if text and text.casefold() not in seen:
            seen.add(text.casefold())
            out.append(text)
    return out[:cap]


class LookingForIn(BaseModel):
    """Only the fields sent change. Null clears one."""

    min_pay: Pay | None = None
    search_place: Place | None = None
    search_radius: int | None = Field(None, ge=0, le=1000)
    search_radius_unit: Literal["mi", "km"] | None = None
    remote_rule: Literal["any", "only", "no"] | None = None
    avoid_words: list[str] | None = Field(None, max_length=60)
    skip_companies: list[str] | None = Field(None, max_length=200)

    @field_validator("avoid_words")
    @classmethod
    def _words(cls, v: list[str] | None) -> list[str] | None:
        return None if v is None else _list(v, 40, 30)

    @field_validator("skip_companies")
    @classmethod
    def _companies(cls, v: list[str] | None) -> list[str] | None:
        return None if v is None else _list(v, 255, 100)


class LookingForOut(BaseModel):
    min_pay: dict | None = None
    search_place: dict | None = None
    search_radius: int | None = None
    search_radius_unit: str = "mi"
    remote_rule: str = "any"
    avoid_words: list[str] = Field(default_factory=list)
    skip_companies: list[str] = Field(default_factory=list)
    # Read-only, for "Uses your profile: …" lines: the address as a place
    # (used when search_place is empty), the place really used, pay and
    # place in words, and "Skills I have".
    address_place: dict | None = None
    place: dict | None = None
    pay_words: str | None = None
    where_words: str | None = None
    skills: list[str] = Field(default_factory=list)
