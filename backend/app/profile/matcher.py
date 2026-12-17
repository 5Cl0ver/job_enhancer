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
import logging
import re
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, replace
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.profile import catalog, store
from app.profile.clean import clean_question, legacy_key
from app.profile.interfaces import Decision, Layer, Match, Question, _catalog_key

log = logging.getLogger(__name__)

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
    here_note: str | None = None
    here_fields: tuple[str, ...]
    elsewhere: tuple[str, ...]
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
    negation: frozenset[str]  # one-token words, cleaned ("unwill")
    # Words that clean to more than one token ("can't" is "can t"): a
    # negation only as the whole sequence, never "can" alone.
    negation_phrases: tuple[tuple[str, ...], ...]
    attest: frozenset[str]  # cleaned tokens
    attest_except: frozenset[str]
    subjects: frozenset[str]  # cleaned tokens
    strict_fields: frozenset[str]
    # Fields about THIS company (worked, applied, relatives, referred here)
    # and the phrases that put a question at another employer (spec 085 O3).
    here_fields: frozenset[str]
    elsewhere: Phrases  # cleaned
    filler: tuple[str, ...]
    attributes: Attributes
    option_sets: OptionSets
    set_labels: dict[str, frozenset[str]]  # set name → cleaned labels
    placeholders: frozenset[str]  # cleaned
    decline: frozenset[str]  # cleaned
    type_compat: TypeCompat
    seed: dict[str, str]  # cleaned → field_key
    pivots: frozenset[str]  # 083's pivot words
    # Step 6's pool: every catalog example, label and seed wording, as its
    # token set and its field (weight 0.88; the user's own wordings, 0.90,
    # are added per call).
    near: tuple[tuple[frozenset[str], str], ...]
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
    for key in pat.here_fields:
        _field(key, "patterns_en.json here_fields")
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
        _need(
            not s.discover or (s.field and s.score),
            f"{where}: discover needs field and score",
        )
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
        _need(
            set(names) <= set(opt.sets),
            f"option_sets_en.json veto_fields {key}: unknown set",
        )

    # Type compatibility.
    _need(
        set(tc.kinds) == set(SCAN_KINDS),
        "type_compat.json: kinds are not scan.js's kinds",
    )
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
            _need(
                c not in examples, f"{where} is a catalog example of {examples.get(c)}"
            )
            _need(seeds.setdefault(c, key) == key, f"{where} belongs to {seeds.get(c)}")

    pivots = json.loads((Path(__file__).parent / "synonyms_en.json").read_text("utf-8"))
    near = tuple(
        (frozenset(c.split()), key) for c, key in {**examples, **seeds}.items()
    )
    digest = hashlib.sha256()
    for name in DATA_FILES:  # line endings don't change the version
        digest.update(raws[name][1].replace(b"\r\n", b"\n"))
    return MatchData(
        concepts=concepts,
        items=items,
        rules=pat.rules,
        # Cleaned like the question's tokens, so "unwilling" is "unwill".
        negation=frozenset(tokens(w)[0] for w in pat.negation if len(tokens(w)) == 1),
        negation_phrases=tuple(
            sorted({tokens(w) for w in pat.negation if len(tokens(w)) > 1})
        ),
        attest=frozenset(t for w in pat.attest for t in tokens(w)),
        attest_except=frozenset(pat.attest_except),
        subjects=frozenset(t for w in pat.subjects for t in tokens(w)),
        strict_fields=frozenset(pat.strict_fields),
        here_fields=frozenset(pat.here_fields),
        elsewhere=tuple(sorted({t for t in (tokens(w) for w in pat.elsewhere) if t})),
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
        near=near,
        version=digest.hexdigest(),
    )


@lru_cache(maxsize=1)
def data() -> MatchData:
    """The shipped data, loaded once per process (D48)."""
    return load()


# ── the matcher ────────────────────────────────────────────────────────────

EXACT_LAYERS = (
    "user_wording",
    "shared_wording",
    "catalog_example",
    "seed_wording",
    "legacy_key",
)
# The four exact layers step 8 never drops (data-model 2.3; the legacy-key
# layer is exact for the fill but not for the subject drop).
EXACT_WORDINGS = frozenset(EXACT_LAYERS[:4])
# Layers whose sure match may fill a sensitive field (D26 rule 3).
STRONG_LAYERS = frozenset((*EXACT_LAYERS, "attribute", "pattern"))
FILL = 0.90  # and up: fill
CHECK = 0.75  # and up: fill and ask the user to look; below: no field
TIE = 0.05  # a different runner-up this close: the user picks
BONUS_LAYERS = 0.03  # two or more layers named the field
BONUS_SET = 0.02  # an option set names the same field
CAP = 0.99


@dataclass(frozen=True)
class Candidate:
    field_key: str
    score: float
    layer: Layer
    transform: str | None = None


def option_sets(labels: Sequence[str], d: MatchData) -> list[str]:
    """Step 1: the known sets the box's choices make, once placeholders and
    decline labels are dropped (D36)."""
    cleaned = [clean_question(x) for x in labels]
    cleaned = [
        c for c in cleaned if c and c not in d.placeholders and c not in d.decline
    ]
    if not cleaned:
        return []
    found = []
    for name, s in d.option_sets.sets.items():
        if len(cleaned) < s.min:
            continue
        if s.labels is not None:
            members = d.set_labels[name]
            share = sum(c in members for c in cleaned) / len(cleaned)
        else:  # labels_start: each label starts with one of these words
            starts = set(s.labels_start or ())
            share = sum(c.split()[0] in starts for c in cleaned) / len(cleaned)
        if share >= s.share:
            found.append(name)
    return found


def fits(
    field_key: str, kind: str, sets: Sequence[str], custom: dict | None, d: MatchData
) -> bool:
    """Step 2 (D27): can the field live in this box, with these choices?

    A field whose ``reuse`` is ``never`` skips the check (it is recognised so
    it is never filled). A custom field always fits (data-model 2.3 step 2);
    ``custom`` (the user's custom fields) keeps the contract's shape and is
    not read here."""
    f = catalog.field(field_key)
    if f is None or f.reuse == "never":
        return True
    tc = d.type_compat
    if kind not in tc.fields.get(field_key, tc.types.get(f.type, ())):
        return False
    veto = d.option_sets.veto.get(f.type, ())
    veto_field = d.option_sets.veto_fields.get(field_key, ())
    return not any(s in veto or s in veto_field for s in sets)


# An id or name that is only a number, or holds a UUID, is made per page or
# per posting: it says nothing about the field (data-model 2.3 step 4).
_UUID = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE
)


def _opaque(value: str) -> bool:
    return not value or value.isdigit() or bool(_UUID.search(value))


def attribute_hits(attrs: dict, system: str | None, d: MatchData) -> list[Candidate]:
    """Step 4 (layer 3, D35): the box's own attributes. ``autocomplete``
    tokens (0.95) and the input type (0.90) on every page; a hiring system's
    ids, names and automation ids (0.97) only on that system's pages."""
    att = d.attributes
    out: list[Candidate] = []
    auto = attrs.get("autocomplete")
    for t in auto.split() if isinstance(auto, str) else ():
        if t in att.autocomplete:
            out.append(Candidate(att.autocomplete[t], 0.95, "attribute"))
    kind = attrs.get("type")
    if isinstance(kind, str) and kind in att.input_type:
        out.append(Candidate(att.input_type[kind], 0.90, "attribute"))
    s = att.systems.get(system) if isinstance(system, str) else None
    if s is None:
        return out
    for which, table in (("id", s.id), ("name", s.name), ("automation", s.automation)):
        v = attrs.get(which)
        if not isinstance(v, str) or _opaque(v):
            continue
        if s.strip_prefix:
            v = re.sub(s.strip_prefix, "", v)
        if not _opaque(v) and v in table:
            out.append(Candidate(table[v], 0.97, "attribute"))
    return out


def _find(seq: tuple[str, ...], sub: tuple[str, ...]) -> list[int]:
    n = len(sub)
    return [i for i in range(len(seq) - n + 1) if seq[i : i + n] == sub]


def _present(
    t: tuple[str, ...], item: str, company: tuple[str, ...], d: MatchData, cover: set
) -> bool:
    """Does the item occur in ``t`` as consecutive tokens? Every place it
    occurs is added to ``cover``. ``{company}`` is the page's company, or
    nothing when none was sent."""
    if item == COMPANY:
        phrases: Phrases = (company,) if company else ()
    else:
        phrases = d.items.get(item, ())
    hit = False
    for ph in phrases:
        for i in _find(t, ph):
            hit = True
            cover.update(range(i, i + len(ph)))
    return hit


def negations(t: tuple[str, ...], d: MatchData) -> list[frozenset[int]]:
    """Where ``t`` says no: each negation word's position, and each
    negation phrase's positions ("can t") as one."""
    out = [frozenset((i,)) for i, w in enumerate(t) if w in d.negation]
    for ph in d.negation_phrases:
        out += [frozenset(range(i, i + len(ph))) for i in _find(t, ph)]
    return out


def elsewhere(t: tuple[str, ...], d: MatchData) -> bool:
    """Does the question name another employer (a competitor, a client, an
    agency, a government, another company…)? Then it never asks about this
    company, whatever its other words (spec 085, O3)."""
    return any(_find(t, ph) for ph in d.elsewhere)


def _items(
    r: PatternRule, t: tuple[str, ...], company: tuple[str, ...], d: MatchData
) -> set[int] | None:
    """The positions a rule's ``all`` and ``any`` items cover, or None when
    the rule doesn't apply (``max_tokens``, an item missing, a ``none``)."""
    if r.max_tokens and len(t) > r.max_tokens:
        return None
    cover: set[int] = set()
    if not all(_present(t, it, company, d, cover) for it in r.all):
        return None
    # Every ``any`` item is read (no short cut), so each one covers.
    if r.any and not any([_present(t, it, company, d, cover) for it in r.any]):
        return None
    if any(_present(t, it, company, d, set()) for it in r.none):
        return None
    return cover


def _whole(
    r: PatternRule,
    t: tuple[str, ...],
    company: tuple[str, ...],
    d: MatchData,
    cover: set[int],
) -> bool:
    """``only`` rules, and every rule for a strict field, need every token
    covered (the filler items too, for a strict field)."""
    strict = r.field in d.strict_fields
    if r.only is None and not strict:
        return True
    cover = set(cover)
    for it in (*(r.only or ()), *(d.filler if strict else ())):
        _present(t, it, company, d, cover)
    return len(cover) >= len(t)


def pattern_hits(
    t: tuple[str, ...], company: tuple[str, ...], d: MatchData
) -> list[Candidate]:
    """Step 5 (layer 4, D28, D50): the word rules over the cleaned tokens.

    A negation word (or phrase) no ``all`` or ``any`` item covers skips the
    rule (an unread "not" must never fill the opposite answer). ``only``
    rules, and every rule for a strict field, need every token covered; for
    a strict field the ``filler`` items (the page's company among them)
    count too."""
    out: list[Candidate] = []
    neg = negations(t, d)
    for r in d.rules:
        cover = _items(r, t, company, d)
        if cover is None:
            continue
        if any(not at <= cover for at in neg):
            continue
        if not _whole(r, t, company, d, cover):
            continue
        out.append(Candidate(r.field, r.score, "pattern", r.transform))
    return out


def negated(cleaned: str, field_key: str, d: MatchData | None = None) -> bool:
    """Would a plain link of this cleaned wording to a yes/no catalog field
    fill the opposite answer? Only a true reversal of this field counts:

    - a ``negate`` rule names the field for the wording ("under 18"); or
    - no plain rule for the field reads it, but one does once the negation
      words are taken out, and a negation word stands just before (within
      ``REACH`` tokens of) a word that rule reads ("unwilling to undergo a
      background check", "don't need sponsorship"); or
    - no plain rule for the field reads it even then, and a negation word
      stands just before one of the field's own words (``_vocabulary``:
      "ineligible to work", "without a visa").

    A negation elsewhere ("...will not disqualify you", "without
    sponsorship" for work authorization, "(no minors)") is plain, as 083
    links it. The catalog's examples and the seed wordings of the field are
    plain by review. A reversed wording is never linked, shared, indexed or
    matched exactly (Notes from the build): the pattern layer, which knows
    the transform, decides it each time."""
    d = d or data()
    f = catalog.field(field_key)
    if f is None or f.type != "yes_no" or not cleaned:
        return False
    if catalog.example_field(cleaned) == field_key or d.seed.get(cleaned) == field_key:
        return False
    t = tuple(cleaned.split())
    hits = [c for c in pattern_hits(t, (), d) if c.field_key == field_key]
    if any(c.transform for c in hits):
        return True
    neg = negations(t, d)
    if hits or not neg:
        return False
    gone = set().union(*neg)
    keep = [i for i in range(len(t)) if i not in gone]  # stripped -> original
    s = tuple(t[i] for i in keep)

    def turned(read: set[int]) -> bool:
        return any(
            end < i <= end + REACH for at in neg for end in (max(at),) for i in read
        )

    ruled = False
    for r in d.rules:
        if r.field != field_key or r.transform:
            continue
        cover = _items(r, s, (), d)
        if cover is None or not _whole(r, s, (), d, cover):
            continue
        ruled = True
        if turned({keep[i] for i in cover}):
            return True
    if ruled:
        return False
    # No rule reads it: a negation just before one of the field's own words
    # ("ineligible to work", "without a visa") still turns it over, unless
    # the words before the first negation already ask the field plainly
    # (a note after the question: "Willing to relocate? No relocation
    # assistance").
    first = min(min(at) for at in neg)
    head = t[:first]
    for r in d.rules:
        if r.field != field_key or r.transform:
            continue
        cover = _items(r, head, (), d)
        if cover is not None and _whole(r, head, (), d, cover):
            return False
    words = _vocabulary(field_key, d)
    return turned({i for i, w in enumerate(t) if w in words})


# Words too common to say which field a negation turns over.
_COMMON = frozenset(
    ("have", "this", "where", "will", "now", "or", "at", "been", "ever", "currently")
)


def _vocabulary(field_key: str, d: MatchData) -> frozenset[str]:
    """A field's own words, cleaned: its plain rules' ``all`` and ``any``
    items, its catalog examples and its seed wordings; common words, and
    one- or two-letter pieces that aren't numbers, left out."""
    words: set[str] = set()
    for r in d.rules:
        if r.field == field_key and not r.transform:
            for it in (*r.all, *(r.any or ())):
                for ph in d.items.get(it, ()):
                    words.update(ph)
    known = {**catalog.cleaned_examples(), **d.seed}
    for cleaned, key in known.items():
        if key == field_key:
            words.update(cleaned.split())
    return frozenset(
        w for w in words if w not in _COMMON and (len(w) > 2 or w.isdigit())
    )


REACH = 3  # how far after a negation word the word it turns over may be


@lru_cache(maxsize=8192)
def _negated(cleaned: str, field_key: str) -> bool:
    return negated(cleaned, field_key, data())


def plain_link(cleaned: str, field_key: str, d: MatchData | None = None) -> bool:
    """A wording link the exact layers may use (not ``negated``)."""
    if d is None or d is data():
        return not _negated(cleaned, field_key)
    return not negated(cleaned, field_key, d)


def near_hits(
    t: tuple[str, ...], mine: dict[str, str], d: MatchData
) -> list[Candidate]:
    """Step 6 (layer 5): a known wording that shares most of its words with
    the question, never across a different pivot word or number. Score =
    weight (0.90 for the user's own wordings, 0.88 for the catalog's and the
    seed's) x the overlap, from 0.60 up."""
    words = set(t)
    if not words:
        return []

    def pivots(ws) -> set[str]:
        return {w for w in ws if w in d.pivots or w.isdigit()}

    mine_pool = [(frozenset(c.split()), key, 0.90) for c, key in mine.items()]
    known_pool = [(ws, key, 0.88) for ws, key in d.near]
    want = pivots(words)
    out: list[Candidate] = []
    for ws, key, weight in (*mine_pool, *known_pool):
        if not ws or pivots(ws) != want:
            continue
        overlap = len(ws & words) / len(ws | words)
        if overlap >= 0.60:
            out.append(Candidate(key, round(weight * overlap, 3), "near"))
    return out


def option_hits(sets: Sequence[str], d: MatchData) -> list[Candidate]:
    """Step 7 (layer 6, D36): a detected set that names a field."""
    out: list[Candidate] = []
    for name in sets:
        s = d.option_sets.sets[name]
        if s.discover and s.field and s.score:
            out.append(Candidate(s.field, s.score, "options"))
    return out


def decide(
    cands: Sequence[Candidate],
    sets: Sequence[str],
    custom: dict | None,
    d: MatchData,
    *,
    qid: str = "",
    nothing: Decision = "fallback",
) -> Match:
    """Steps 9 and 10 (D26): the best candidate per field, the agreement
    bonuses, then the decision. ``nothing`` is the decision when no field is
    left (``fallback``, or ``unknown`` for an empty wording or a file box).
    ``custom`` (custom field key → ``(sensitive, reuse)``) gives a user's own
    field the catalog's rules: a sensitive one fills only on a sure, strong
    match, and an ``offer`` one is only offered (083 D19)."""
    empty = Match(qid, None, None, 0.0, decision=nothing)
    if not cands:
        return empty
    best: dict[str, Candidate] = {}
    layers: dict[str, set[str]] = {}
    for c in cands:
        layers.setdefault(c.field_key, set()).add(c.layer)
        if c.field_key not in best or c.score > best[c.field_key].score:
            best[c.field_key] = c
    scored: list[Candidate] = []
    for key, c in best.items():
        s, named = c.score, layers[key]
        if len(named - {"near"}) >= 2 or (len(named) >= 2 and c.layer != "near"):
            s = min(CAP, s + BONUS_LAYERS)
        for name in sets:
            if d.option_sets.sets[name].field == key and c.layer != "options":
                s = min(CAP, s + BONUS_SET)
        scored.append(Candidate(key, round(s, 3), c.layer, c.transform))
    ranked = sorted(scored, key=lambda c: -c.score)
    top = ranked[0]
    f = catalog.field(top.field_key)
    hit = Match(
        qid,
        top.field_key,
        top.layer,
        top.score,
        transform=top.transform if f is not None and f.type == "yes_no" else None,
    )
    if f is not None:
        reuse = f.reuse
    else:
        reuse = (custom or {}).get(top.field_key, (False, "everywhere"))[1]
    # A never field wins at any score: it is never filled, by any path (a
    # fallback would hand the box to the legacy layer).
    if reuse == "never":
        return replace(hit, decision="never")
    # Below 0.75 no field is named, whatever the runner-up (Notes from the
    # build: two weak guesses are no question for the user).
    if top.score < CHECK:
        return empty
    if len(ranked) > 1 and ranked[1].score >= top.score - TIE:
        return replace(hit, decision="ask", runner_up=ranked[1].field_key)
    if reuse == "offer":
        return replace(hit, decision="ask")
    if _sensitive(top.field_key, custom):
        sure = top.score >= FILL and top.layer in STRONG_LAYERS
        return replace(hit, decision="fill" if sure else "ask")
    if top.score >= FILL:
        return replace(hit, decision="fill")
    return replace(hit, decision="check")


@dataclass(frozen=True)
class _Tables:
    """The user's tables, loaded once per ``match`` call."""

    mine: dict[str, str]  # cleaned → field_key
    shared: dict[str, str]
    by_legacy: dict[str, str]  # legacy key → field_key
    custom: dict[str, tuple[bool, str]]  # custom field key → (sensitive, reuse)


class RulesMatcher:
    """Layers 1 to 8 (research D24 to D29, data-model section 2), behind
    083's ``Matcher`` protocol.

    Steps 0 to 10 of data-model 2.3: the attestation check, option sets, the
    fit check, the exact tables, attributes, patterns, near wordings, option
    evidence, the drop, the score and the decision. Step 11 (the AI) and
    step 12 (the answer) belong to ``resolve``."""

    def __init__(self, data: MatchData | None = None):
        self._data = data

    @property
    def d(self) -> MatchData:
        return self._data or data()

    async def match(
        self, db, user_id: uuid.UUID, questions: list[Question]
    ) -> list[Match]:
        tables = await self._tables(db, user_id)
        out = []
        for q in questions:
            try:
                out.append(self._one(q, tables))
            except Exception:  # never raise on a strange question
                # The id only: never the wording, which may hold anything.
                log.warning("matcher failed on question %s", q.id)
                out.append(Match(q.id, None, None, 0.0, decision="fallback"))
        return out

    async def _tables(self, db, user_id: uuid.UUID) -> _Tables:
        """One query per table per call, never one per question."""
        # A link whose wording reads the field's opposite ("Are you under
        # 18?" linked to over 18) is left out, so the pattern layer decides
        # it with its transform; never an exact fill of the opposite.
        d = self.d
        mine = {
            w.cleaned: w.field_key
            for w in await store.user_wordings(db, user_id)
            if plain_link(w.cleaned, w.field_key, d)
        }
        shared = {
            w.cleaned: w.field_key
            for w in await store.shared_wordings(db)
            if plain_link(w.cleaned, w.field_key, d)
        }
        by_legacy: dict[str, str] = {}
        for a in await store.user_answers(db, user_id):
            for k in a.legacy_keys or []:
                by_legacy.setdefault(k, a.field_key)
        custom = {
            cf.key: (bool(cf.sensitive), cf.reuse)
            for cf in await store.custom_fields(db, user_id)
        }
        return _Tables(mine, shared, by_legacy, custom)

    def _exact(self, q: Question, cleaned: str, t: _Tables) -> Candidate | None:
        """Step 3, in order, the first hit wins (D24). Built here, not by
        ``ExactMatcher``, which has no seed layer and scores every hit 1.0."""
        if cleaned:
            if cleaned in t.mine:
                return Candidate(t.mine[cleaned], 1.0, "user_wording")
            if cleaned in t.shared:
                return Candidate(t.shared[cleaned], 0.97, "shared_wording")
            key = catalog.example_field(cleaned)
            if key:
                return Candidate(key, 0.97, "catalog_example")
            if cleaned in self.d.seed:
                return Candidate(self.d.seed[cleaned], 0.96, "seed_wording")
        lk = legacy_key(q.text)  # as ExactMatcher does it
        hit = t.by_legacy.get(lk) or t.by_legacy.get(q.text) or _catalog_key(q.text)
        if lk and hit:
            return Candidate(hit, 0.95, "legacy_key")
        return None

    def _one(self, q: Question, t: _Tables) -> Match:
        d = self.d
        cleaned = clean_question(q.text)
        words = tuple(cleaned.split())
        company = tokens(q.company) if isinstance(q.company, str) else ()
        sets = option_sets(q.options, d)
        exact = self._exact(q, cleaned, t)
        patterns = pattern_hits(words, company, d)

        # Step 0 (D50): a lone check box that certifies, confirms or agrees is
        # the user's statement to make, before anything else, unless an exact
        # wording or a pattern rule names one of the exceptions (text message
        # consent).
        if q.kind == "checkbox" and d.attest & set(words):
            named = {c.field_key for c in patterns}
            if cleaned:
                named |= {
                    t.mine.get(cleaned),
                    t.shared.get(cleaned),
                    catalog.example_field(cleaned),
                    d.seed.get(cleaned),
                }
            if exact:
                named.add(exact.field_key)
            if not named & d.attest_except:
                return Match(q.id, ATTEST_FIELD, "pattern", 0.97, decision="never")

        nothing: Decision = "fallback" if cleaned and q.kind != "file" else "unknown"
        about_other = bool(d.subjects & set(words))
        about_elsewhere = elsewhere(words, d)

        def other_person(c: Candidate) -> bool:
            """Step 8's subject drop: a strict or sensitive field named by
            any layer but the four exact ones (user, shared, catalog, seed;
            so the legacy-key layer too) when the question is about someone
            else, never the user's own answer to fill (D29, D50)."""
            return (
                about_other
                and c.layer not in EXACT_WORDINGS
                and (
                    c.field_key in d.strict_fields or _sensitive(c.field_key, t.custom)
                )
            )

        def other_employer(c: Candidate) -> bool:
            """Step 8's employer drop (spec 085, O3): a field about this
            company named by any layer but the four exact ones when the
            question names another employer ("Have you ever worked for a
            competitor?" is never "worked here before")."""
            return (
                about_elsewhere
                and c.layer not in EXACT_WORDINGS
                and c.field_key in d.here_fields
            )

        cands: list[Candidate] = []
        seen: list[Candidate] = [exact] if exact else []
        if (
            exact
            and fits(exact.field_key, q.kind, sets, None, d)
            and not other_person(exact)
            and not other_employer(exact)
        ):
            cands = [exact]  # final: the later layers don't run for it
        else:
            # Steps 4 to 7, in this order (the first of two equal scores
            # for one field gives the layer).
            cands += attribute_hits(q.attrs or {}, q.system, d)
            cands += patterns
            cands += near_hits(words, t.mine, d)
            cands += option_hits(sets, d)
            seen += cands
            # Step 8: drop the misfits and the other person's fields.
            cands = [
                c
                for c in cands
                if fits(c.field_key, q.kind, sets, None, d)
                and not other_person(c)
                and not other_employer(c)
            ]
        m = decide(cands, sets, t.custom, d, qid=q.id, nothing=nothing)
        # A sensitive field was named, even if dropped or beaten: the caller
        # never sends this question to the AI (data-model 2.4).
        if any(_sensitive(c.field_key, t.custom) for c in seen):
            m = replace(m, hint_sensitive=True)
        return m


def ai_keeps(q: Question, field_key: str, d: MatchData | None = None) -> bool:
    """Step 11's checks on the AI's answer for a question at ``fallback``
    (data-model 2.3): a non-sensitive catalog field only (the AI is never
    offered any other); never a strict field (D50: only a rule that
    accounts for every word answers one, and a question at ``fallback`` is
    one no such rule read, so it is a look-alike such as "Are you based in
    Germany?", which step 8's subject drop alone doesn't catch; the AI is
    never offered one, and an old cache entry naming one is dropped here);
    it must fit the box and its choices (step 2); and a yes/no field is
    dropped when the wording reads its opposite (``negated``), since the AI
    gives no transform and would fill the wrong answer (D28). A field about
    this company is dropped when the question names another employer (spec
    085, O3: step 8's employer drop)."""
    d = d or data()
    f = catalog.field(field_key)
    if f is None or f.sensitive or field_key in d.strict_fields:
        return False
    if field_key in d.here_fields and elsewhere(tokens(q.text), d):
        return False
    if not fits(field_key, q.kind, option_sets(q.options, d), None, d):
        return False
    return plain_link(clean_question(q.text), field_key, d)


def _sensitive(field_key: str, custom: dict | None = None) -> bool:
    """The catalog's flag, or the user's own custom field's (083 D19)."""
    f = catalog.field(field_key)
    if f is not None:
        return f.sensitive
    return bool((custom or {}).get(field_key, (False, ""))[0])
