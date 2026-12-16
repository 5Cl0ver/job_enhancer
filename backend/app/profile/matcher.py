"""The rules matcher (spec 084, data-model section 2; research D23 to D29,
D34 to D36, D50).

A form question → a catalog field, a score and a decision, from six data
files in ``data/`` that ship with the code and are reviewed by pull request
like the catalog (research D34):

- ``concepts_en.json``: phrases that mean the same thing ("authorized",
  "eligible"…). Cleaned with 083's frozen cleaner at load time (D23).
- ``patterns_en.json``: word rules over concepts, the negation guard (D28),
  the strict-field rules and the attestation check (D50).
- ``attributes.json``: ``autocomplete`` tokens, input types and the ids and
  names each hiring system uses (D35).
- ``option_sets_en.json``: known sets of choices (yes/no, states, gender…),
  as evidence and as vetoes (D36, D27).
- ``type_compat.json``: which box kinds can hold each field type (D27).
- ``seed_wordings_en.json``: common wordings that are not catalog examples
  (D34).

The data is loaded and checked once per process (``data()``); a bad file
raises ``DataError`` at load, never a half-loaded matcher.
"""

import hashlib
import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.profile import catalog
from app.profile.clean import clean_question

DATA_DIR = Path(__file__).parent / "data"
DATA_FILES = (
    "concepts_en.json",
    "patterns_en.json",
    "attributes.json",
    "option_sets_en.json",
    "type_compat.json",
    "seed_wordings_en.json",
)
# scan.js field kinds (research, Facts).
SCAN_KINDS = (
    "text",
    "textarea",
    "select",
    "combobox",
    "chips",
    "date",
    "month",
    "editable",
    "checkbox",
    "radio",
    "checkbox_list",
    "buttons",
    "file",
)
ATTEST_FIELD = "legal.agreement"  # step 0's answer (D50)
COMPANY = "{company}"  # the filler item that stands for the page's company


class DataError(ValueError):
    """A data file is missing, not JSON, or breaks a rule (data-model 3)."""


# ── the files' shapes ──────────────────────────────────────────────────────


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, populate_by_name=True)


class _File(_Strict):
    version: int
    note: str = Field(min_length=1)


class _Concepts(_File):
    lang: str
    concepts: dict[str, tuple[str, ...]]


class PatternRule(_Strict):
    id: str = Field(min_length=1)
    field: str
    all: tuple[str, ...]
    any: tuple[str, ...] | None = None
    none: tuple[str, ...] = ()
    only: tuple[str, ...] | None = None
    max_tokens: int | None = Field(default=None, ge=1)
    score: float = Field(ge=0.80, le=0.99)
    transform: Literal["negate"] | None = None

    def items(self) -> tuple[str, ...]:
        return (*self.all, *(self.any or ()), *self.none, *(self.only or ()))


class _Patterns(_File):
    lang: str
    negation: tuple[str, ...]
    strict_note: str | None = None
    attest_note: str | None = None
    attest: tuple[str, ...]
    attest_except: tuple[str, ...]
    subjects: tuple[str, ...]
    strict_fields: tuple[str, ...]
    filler: tuple[str, ...]
    rules: tuple[PatternRule, ...]


class SystemAttrs(_Strict):
    from_: str = Field(alias="from")
    id: dict[str, str] = {}
    name: dict[str, str] = {}
    automation: dict[str, str] = {}
    strip_prefix: str | None = None


class Attributes(_File):
    autocomplete: dict[str, str]
    autocomplete_ignored: tuple[str, ...]
    input_type: dict[str, str]
    systems: dict[str, SystemAttrs]


class OptionSet(_Strict):
    labels: tuple[str, ...] | None = None
    labels_start: tuple[str, ...] | None = None
    share: float = Field(gt=0, le=1)
    min: int = Field(ge=1)
    discover: bool
    field: str | None = None
    score: float | None = Field(default=None, ge=0.80, le=0.99)
    fits_types: tuple[str, ...]
    note: str | None = None


class OptionSets(_File):
    lang: str
    placeholders: tuple[str, ...]
    decline: tuple[str, ...]
    sets: dict[str, OptionSet]
    veto: dict[str, tuple[str, ...]]
    veto_fields: dict[str, tuple[str, ...]]
    veto_note: str | None = None


class TypeCompat(_File):
    kinds: tuple[str, ...]
    types: dict[str, tuple[str, ...]]
    fields: dict[str, tuple[str, ...]] = {}
    fields_note: str | None = None


class _Seed(_File):
    lang: str
    wordings: dict[str, tuple[str, ...]]


Phrases = tuple[tuple[str, ...], ...]


@dataclass(frozen=True)
class MatchData:
    """Everything the matcher reads, cleaned once (data-model 2.2)."""

    concepts: dict[str, Phrases]  # name → cleaned phrases (empty ones dropped)
    items: dict[str, Phrases]  # every rule and filler item → its phrases
    rules: tuple[PatternRule, ...]
    negation: frozenset[str]
    attest: frozenset[str]  # cleaned tokens
    attest_except: frozenset[str]
    subjects: frozenset[str]  # cleaned tokens
    strict_fields: frozenset[str]
    filler: tuple[str, ...]
    attributes: Attributes
    option_sets: OptionSets
    set_labels: dict[str, frozenset[str]]  # set name → cleaned labels
    placeholders: frozenset[str]  # cleaned
    decline: frozenset[str]  # cleaned
    type_compat: TypeCompat
    seed: dict[str, str]  # cleaned → field_key
    pivots: frozenset[str]  # 083's pivot words
    version: str  # sha256 of the six files


def tokens(text: str | None) -> tuple[str, ...]:
    return tuple(clean_question(text).split())


# ── loading and checking ───────────────────────────────────────────────────


def _read(path: Path, name: str) -> tuple[dict, bytes]:
    try:
        raw = (path / name).read_bytes()
    except OSError as e:
        raise DataError(f"{name}: {e}") from e
    try:
        return json.loads(raw.decode("utf-8")), raw
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise DataError(f"{name}: not JSON ({e})") from e


def _parse(model: type[BaseModel], raw: dict, name: str):
    try:
        return model.model_validate(raw)
    except ValidationError as e:
        raise DataError(f"{name}: {e}") from e


def _need(ok: bool, why: str) -> None:
    if not ok:
        raise DataError(why)


def _field(key: str, where: str) -> catalog.CatalogField:
    f = catalog.field(key)
    _need(f is not None, f"{where}: unknown field {key}")
    _need(bool(f.store or f.derive), f"{where}: {key} is neither stored nor derived")
    return f


def load(path: Path = DATA_DIR) -> MatchData:
    """Read, validate and clean the six files (data-model 3). Raises
    ``DataError`` on the first problem."""
    from app.profile.write import CUSTOM_TYPES

    raws = {name: _read(path, name) for name in DATA_FILES}
    con = _parse(_Concepts, raws["concepts_en.json"][0], "concepts_en.json")
    pat = _parse(_Patterns, raws["patterns_en.json"][0], "patterns_en.json")
    att = _parse(Attributes, raws["attributes.json"][0], "attributes.json")
    opt = _parse(OptionSets, raws["option_sets_en.json"][0], "option_sets_en.json")
    tc = _parse(TypeCompat, raws["type_compat.json"][0], "type_compat.json")
    seed = _parse(_Seed, raws["seed_wordings_en.json"][0], "seed_wordings_en.json")
    types = {f.type for f in catalog.FIELDS.values()}

    # Concepts and pattern items. A phrase that cleans to nothing can never
    # occur in a question, so it is skipped (data-model 2.2).
    concepts = {
        name: tuple(t for t in (tokens(p) for p in phrases) if t)
        for name, phrases in con.concepts.items()
    }
    ids: set[str] = set()
    for r in pat.rules:
        where = f"patterns_en.json rule {r.id}"
        _need(r.id not in ids, f"{where}: duplicate id")
        ids.add(r.id)
        f = _field(r.field, where)
        _need(r.transform is None or f.type == "yes_no", f"{where}: negate on {f.type}")
    items: dict[str, Phrases] = {}
    for item in {i for r in pat.rules for i in r.items()} | set(pat.filler):
        if item == COMPANY:
            continue
        if item.startswith("#"):
            _need(item[1:] in concepts, f"patterns_en.json: unknown concept {item}")
            items[item] = concepts[item[1:]]
        else:
            items[item] = (tokens(item),) if tokens(item) else ()
    for key in pat.strict_fields:
        f = _field(key, "patterns_en.json strict_fields")
        _need(f.type == "yes_no", f"patterns_en.json: strict field {key} is {f.type}")
    for key in pat.attest_except:
        _field(key, "patterns_en.json attest_except")
    _need(catalog.field(ATTEST_FIELD) is not None, f"catalog: no {ATTEST_FIELD}")

    # Attributes.
    _need(
        not set(att.autocomplete) & set(att.autocomplete_ignored),
        "attributes.json: a token is both used and ignored",
    )
    for key in (*att.autocomplete.values(), *att.input_type.values()):
        _field(key, "attributes.json")
    for name, s in att.systems.items():
        for key in (*s.id.values(), *s.name.values(), *s.automation.values()):
            _field(key, f"attributes.json system {name}")
        if s.strip_prefix:
            try:
                re.compile(s.strip_prefix)
            except re.error as e:
                raise DataError(f"attributes.json system {name}: {e}") from e

    # Option sets.
    for name, s in opt.sets.items():
        where = f"option_sets_en.json set {name}"
        if s.field:
            _field(s.field, where)
        _need(not s.discover or (s.field and s.score), f"{where}: discover needs field and score")
        _need(set(s.fits_types) <= types, f"{where}: unknown type in fits_types")
        _need(
            (s.labels is None) != (s.labels_start is None),
            f"{where}: needs labels or labels_start, not both",
        )
    for t, names in opt.veto.items():
        _need(t in types, f"option_sets_en.json veto: unknown type {t}")
        _need(set(names) <= set(opt.sets), f"option_sets_en.json veto {t}: unknown set")
    for key, names in opt.veto_fields.items():
        _field(key, "option_sets_en.json veto_fields")
        _need(set(names) <= set(opt.sets), f"option_sets_en.json veto_fields {key}: unknown set")

    # Type compatibility.
    _need(set(tc.kinds) == set(SCAN_KINDS), "type_compat.json: kinds are not scan.js's kinds")
    for t, kinds in tc.types.items():
        _need(t in types | CUSTOM_TYPES, f"type_compat.json: unknown type {t}")
        _need(set(kinds) <= set(tc.kinds), f"type_compat.json {t}: unknown kind")
    _need(types <= set(tc.types), "type_compat.json: a catalog type has no kinds")
    for key, kinds in tc.fields.items():
        _field(key, "type_compat.json fields")
        _need(set(kinds) <= set(tc.kinds), f"type_compat.json {key}: unknown kind")

    # Seed wordings (D34): never a catalog example, never another field's.
    examples = catalog.cleaned_examples()
    seeds: dict[str, str] = {}
    for key, wordings in seed.wordings.items():
        _field(key, "seed_wordings_en.json")
        for w in wordings:
            c = clean_question(w)
            where = f"seed_wordings_en.json {key}: {w!r}"
            _need(bool(c), f"{where} cleans to nothing")
            _need(c not in examples, f"{where} is a catalog example of {examples.get(c)}")
            _need(seeds.setdefault(c, key) == key, f"{where} belongs to {seeds.get(c)}")

    pivots = json.loads((Path(__file__).parent / "synonyms_en.json").read_text("utf-8"))
    digest = hashlib.sha256()
    for name in DATA_FILES:  # line endings don't change the version
        digest.update(raws[name][1].replace(b"\r\n", b"\n"))
    return MatchData(
        concepts=concepts,
        items=items,
        rules=pat.rules,
        negation=frozenset(pat.negation),
        attest=frozenset(t for w in pat.attest for t in tokens(w)),
        attest_except=frozenset(pat.attest_except),
        subjects=frozenset(t for w in pat.subjects for t in tokens(w)),
        strict_fields=frozenset(pat.strict_fields),
        filler=pat.filler,
        attributes=att,
        option_sets=opt,
        set_labels={
            name: frozenset(clean_question(x) for x in s.labels)
            for name, s in opt.sets.items()
            if s.labels is not None
        },
        placeholders=frozenset(clean_question(x) for x in opt.placeholders),
        decline=frozenset(clean_question(x) for x in opt.decline),
        type_compat=tc,
        seed=seeds,
        pivots=frozenset(pivots.get("pivots", ())),
        version=digest.hexdigest(),
    )


@lru_cache(maxsize=1)
def data() -> MatchData:
    """The shipped data, loaded once per process (D48)."""
    return load()
