"""The field catalog (spec 083, data-model section 1; research D7).

``catalog_v1.json`` ships with the code: every question a form can ask maps
to one of its fields. It is loaded and validated once, at import time
(pydantic, ``extra="forbid"``), so a bad entry fails the tests and the boot.

The ``legacy`` block of each field says where its value lives today. The
import, the legacy adapters and the write-back use these lookups and nothing
else (data-model section 9).
"""

import json
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

FieldType = Literal[
    "text",
    "long_text",
    "yes_no",
    "choice",
    "multi_choice",
    "date",
    "number",
    "money",
    "place",
    "list",
    "self_id",
    "languages",
    "file",
]
Reuse = Literal["everywhere", "job", "offer", "never"]

# Derived fields (research D20): worked out at read time, never stored.
DERIVE_RULES = frozenset(
    {
        "full_name",
        "location",
        "citizen_or_resident",
        "work_unrestricted",
        "salary_period",
        "today",
        "skills",
        "years",
        "age_from_birth_date",
    }
)
CUSTOM_PREFIX = "custom."
OWN_SECTIONS = ("other", "essays")  # custom fields and essays


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Section(_Strict):
    id: str
    label: str
    order: int


class Legacy(_Strict):
    column: str | None = None
    also_columns: tuple[str, ...] = ()
    keys: tuple[str, ...] = ()
    meanings: tuple[str, ...] = ()
    profile_keys: tuple[str, ...] = ()
    sensitive_kind: str | None = None


class CatalogField(_Strict):
    id: str = Field(max_length=80, pattern=r"^[a-z_]+\.[a-z0-9_]+$")
    section: str
    label: str
    type: FieldType
    reuse: Reuse
    sensitive: bool
    store: bool
    derive: str | None = None
    legacy: Legacy
    examples: dict[str, tuple[str, ...]]
    options: tuple[str, ...] | None = None
    share: bool

    @model_validator(mode="after")
    def _rules(self) -> "CatalogField":
        if not self.store and not self.derive:
            raise ValueError(f"{self.id}: a derived field needs a rule")
        if self.derive and self.derive not in DERIVE_RULES:
            raise ValueError(f"{self.id}: unknown rule {self.derive}")
        if self.options is not None and self.type not in {
            "choice",
            "multi_choice",
            "self_id",
        }:
            raise ValueError(f"{self.id}: options on a {self.type} field")
        return self


class Catalog(_Strict):
    version: int
    sections: tuple[Section, ...]
    fields: tuple[CatalogField, ...]

    @model_validator(mode="after")
    def _consistent(self) -> "Catalog":
        sections = {s.id for s in self.sections}
        seen: set[str] = set()
        owners: dict[tuple[str, str], str] = {}
        for f in self.fields:
            if f.id in seen:
                raise ValueError(f"duplicate field {f.id}")
            seen.add(f.id)
            if f.section not in sections or f.section in OWN_SECTIONS:
                raise ValueError(f"{f.id}: unknown section {f.section}")
            L = f.legacy
            refs = [("column", c) for c in (L.column, *L.also_columns) if c]
            refs += [("key", k) for k in L.keys]
            refs += [("meaning", m) for m in L.meanings]
            refs += [("profile_key", k) for k in L.profile_keys]
            if L.sensitive_kind:
                refs.append(("sensitive_kind", L.sensitive_kind))
            for ref in refs:
                if ref in owners:
                    raise ValueError(f"{ref} belongs to {owners[ref]} and {f.id}")
                owners[ref] = f.id
        return self


def _load() -> Catalog:
    raw = (Path(__file__).parent / "catalog_v1.json").read_text(encoding="utf-8")
    return Catalog.model_validate(json.loads(raw))


CATALOG = _load()
VERSION = CATALOG.version
SECTIONS: tuple[Section, ...] = tuple(sorted(CATALOG.sections, key=lambda s: s.order))
FIELDS: dict[str, CatalogField] = {f.id: f for f in CATALOG.fields}
SECTION_ORDER = {s.id: s.order for s in SECTIONS}
ORDER = {f.id: i for i, f in enumerate(CATALOG.fields)}


def _index(pick) -> dict[str, CatalogField]:
    out: dict[str, CatalogField] = {}
    for f in CATALOG.fields:
        for value in pick(f):
            if value:
                out[value] = f
    return out


_BY_COLUMN = _index(lambda f: (f.legacy.column, *f.legacy.also_columns))
_BY_KEY = _index(lambda f: f.legacy.keys)
_BY_MEANING = _index(lambda f: f.legacy.meanings)
_BY_PROFILE_KEY = _index(lambda f: f.legacy.profile_keys)
_BY_SENSITIVE = _index(lambda f: (f.legacy.sensitive_kind,))


def field(key: str) -> CatalogField | None:
    """A catalog field by id. Custom fields live in the store (store.py)."""
    return FIELDS.get(key)


def is_custom(key: str) -> bool:
    return key.startswith(CUSTOM_PREFIX)


def by_column(column: str) -> CatalogField | None:
    return _BY_COLUMN.get(column)


def by_legacy_key(key: str) -> CatalogField | None:
    """``@how_heard``, ``@sensitive_veteran``… (``legacy.keys``)."""
    return _BY_KEY.get(key)


def by_meaning(meaning: str) -> CatalogField | None:
    return _BY_MEANING.get(meaning)


def by_profile_key(key: str) -> CatalogField | None:
    """A Job Catcher profile key (``first_name``), as in ``@first_name``."""
    return _BY_PROFILE_KEY.get(key)


def by_sensitive_kind(kind: str) -> CatalogField | None:
    return _BY_SENSITIVE.get(kind)


def columns() -> dict[str, CatalogField]:
    """Every application_profiles column the catalog owns."""
    return dict(_BY_COLUMN)


@lru_cache(maxsize=4)
def cleaned_examples(lang: str = "en") -> dict[str, str]:
    """cleaned wording -> field id, for every catalog example (and label)."""
    from app.profile.clean import clean_question

    out: dict[str, str] = {}
    for f in CATALOG.fields:
        for text in (*f.examples.get(lang, ()), f.label):
            out.setdefault(clean_question(text, lang), f.id)
    out.pop("", None)
    return out


def example_field(cleaned: str, lang: str = "en") -> str | None:
    return cleaned_examples(lang).get(cleaned)
