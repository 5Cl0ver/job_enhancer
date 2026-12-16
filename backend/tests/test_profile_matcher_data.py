"""The matcher's six data files (spec 084, T002; data-model sections 2.2
and 3; research D34).

The files ship with the code and are reviewed by pull request like the
catalog, so every rule the loader enforces has a test here, and a broken
copy of each file must fail the load (never a half-loaded matcher).
"""

import json
import shutil
from pathlib import Path

import pytest

from app.profile import catalog, matcher
from app.profile.clean import clean_question
from app.profile.matcher import DataError, load

DATA = Path(matcher.__file__).parent / "data"
SPEC = Path(__file__).parents[2] / "specs" / "084-profile-matcher-job-catcher" / "data"
FILES = matcher.DATA_FILES
RAW = {f: json.loads((DATA / f).read_text("utf-8")) for f in FILES}


def _copy(tmp_path: Path) -> Path:
    out = tmp_path / "data"
    shutil.copytree(DATA, out)
    return out


def _edit(folder: Path, name: str, change) -> None:
    raw = json.loads((folder / name).read_text("utf-8"))
    change(raw)
    (folder / name).write_text(json.dumps(raw), "utf-8")


def test_six_files_load():
    d = load()
    assert len(FILES) == 6
    assert len(d.rules) == len(RAW["patterns_en.json"]["rules"])
    assert d.seed and all(d.seed)  # cleaned → field, no empty key
    assert len(d.version) == 64  # sha256 hex


@pytest.mark.parametrize("name", [*FILES, "match_vectors.json"])
def test_same_files_as_the_spec(name):
    """data-model 3: the shipped files and the test vectors are byte copies
    of the spec's ``data/`` (line endings aside: git may turn them). The
    data version hashes the bytes, so a reformatted copy fails too, and a
    missing spec copy is a failure, never a skip."""
    spec_copy = SPEC / name
    here = DATA / name if name in FILES else Path(__file__).parent / "data" / name
    assert spec_copy.is_file(), f"no spec copy of {name}"
    assert here.is_file(), f"no backend copy of {name}"

    def lf(path: Path) -> bytes:
        return path.read_bytes().replace(b"\r\n", b"\n")

    assert lf(here) == lf(spec_copy), f"{name} differs from the spec's copy"


def test_every_file_has_version_and_note():
    for name, raw in RAW.items():
        assert isinstance(raw["version"], int), name
        assert isinstance(raw["note"], str) and raw["note"], name


# --- the cross-file rules ----------------------------------------------------


def _named_fields() -> set[str]:
    pat, att, opt = (
        RAW["patterns_en.json"],
        RAW["attributes.json"],
        RAW["option_sets_en.json"],
    )
    out = {r["field"] for r in pat["rules"]}
    out |= set(pat["strict_fields"]) | set(pat["attest_except"])
    out |= set(att["autocomplete"].values()) | set(att["input_type"].values())
    for s in att["systems"].values():
        for kind in ("id", "name", "automation"):
            out |= set(s.get(kind, {}).values())
    out |= {s["field"] for s in opt["sets"].values() if s.get("field")}
    out |= set(opt["veto_fields"])
    out |= set(RAW["type_compat.json"]["fields"])
    out |= set(RAW["seed_wordings_en.json"]["wordings"])
    return out


def test_every_field_named_is_in_the_catalog():
    for key in _named_fields():
        f = catalog.field(key)
        assert f is not None, key
        assert f.store or f.derive, key


def test_every_concept_named_exists():
    pat = RAW["patterns_en.json"]
    concepts = RAW["concepts_en.json"]["concepts"]
    items = list(pat["filler"])
    for r in pat["rules"]:
        for part in ("all", "any", "none", "only"):
            items += r.get(part, [])
    used = {i[1:] for i in items if i.startswith("#")}
    assert used and used <= set(concepts), used - set(concepts)


def test_rule_ids_unique_scores_and_transforms():
    rules = RAW["patterns_en.json"]["rules"]
    ids = [r["id"] for r in rules]
    assert len(ids) == len(set(ids))
    for r in rules:
        assert 0.80 <= r["score"] <= 0.99, r["id"]
        if "transform" in r:
            assert r["transform"] == "negate", r["id"]
            assert catalog.field(r["field"]).type == "yes_no", r["id"]


def test_strict_and_attest_fields():
    pat = RAW["patterns_en.json"]
    for key in pat["strict_fields"]:
        assert catalog.field(key) is not None, key
        assert catalog.field(key).type == "yes_no", key
    for key in pat["attest_except"]:
        assert catalog.field(key) is not None, key
    assert catalog.field(matcher.ATTEST_FIELD).reuse == "never"


def test_vetoes_and_type_compat_name_known_things():
    opt, tc = RAW["option_sets_en.json"], RAW["type_compat.json"]
    types = {f.type for f in catalog.FIELDS.values()}
    sets = set(opt["sets"])
    for t, names in opt["veto"].items():
        assert t in types, t
        assert set(names) <= sets, names
    for k, names in opt["veto_fields"].items():
        assert catalog.field(k) is not None, k
        assert set(names) <= sets, names
    assert set(tc["kinds"]) == set(matcher.SCAN_KINDS)
    for t, kinds in tc["types"].items():
        assert t in types | {"essay"}, t
        assert set(kinds) <= set(tc["kinds"]), t
    assert types <= set(tc["types"])  # every catalog type has its box kinds


def test_no_seed_wording_collides(tmp_path):
    examples = catalog.cleaned_examples()
    owner: dict[str, str] = {}
    for key, wordings in RAW["seed_wordings_en.json"]["wordings"].items():
        for w in wordings:
            c = clean_question(w)
            assert c, w
            assert c not in examples, (w, examples.get(c))
            assert owner.setdefault(c, key) == key, (w, owner[c], key)


# --- a broken copy of each file fails the load --------------------------------


def _first_rule(change):
    def go(raw):
        change(raw["rules"][0])

    return go


BROKEN = {
    "concepts_en.json: not a dict": (
        "concepts_en.json",
        lambda r: r.update(concepts=["work"]),
    ),
    "concepts_en.json: unknown key": (
        "concepts_en.json",
        lambda r: r.update(extra=1),
    ),
    "patterns_en.json: no version": (
        "patterns_en.json",
        lambda r: r.pop("version"),
    ),
    "patterns_en.json: unknown concept": (
        "patterns_en.json",
        _first_rule(lambda rule: rule["all"].append("#no_such_concept")),
    ),
    "patterns_en.json: unknown concept in filler": (
        "patterns_en.json",
        lambda r: r["filler"].append("#no_such_concept"),
    ),
    "patterns_en.json: unknown field": (
        "patterns_en.json",
        _first_rule(lambda rule: rule.update(field="contact.no_such_field")),
    ),
    "patterns_en.json: duplicate rule id": (
        "patterns_en.json",
        lambda r: r["rules"].append(dict(r["rules"][0])),
    ),
    "patterns_en.json: score too high": (
        "patterns_en.json",
        _first_rule(lambda rule: rule.update(score=1.0)),
    ),
    "patterns_en.json: negate on a text field": (
        "patterns_en.json",
        _first_rule(lambda rule: rule.update(transform="negate")),
    ),
    "patterns_en.json: strict field that is not yes/no": (
        "patterns_en.json",
        lambda r: r["strict_fields"].append("contact.first_name"),
    ),
    "patterns_en.json: unknown attest_except": (
        "patterns_en.json",
        lambda r: r["attest_except"].append("consent.no_such_field"),
    ),
    "attributes.json: unknown field": (
        "attributes.json",
        lambda r: r["autocomplete"].update({"given-name": "contact.nope"}),
    ),
    "attributes.json: unknown system key": (
        "attributes.json",
        lambda r: r["systems"]["lever"].update(other={}),
    ),
    "attributes.json: unknown field in a system": (
        "attributes.json",
        lambda r: r["systems"]["lever"]["name"].update(x="contact.nope"),
    ),
    "option_sets_en.json: unknown set in a veto": (
        "option_sets_en.json",
        lambda r: r["veto"]["yes_no"].append("no_such_set"),
    ),
    "option_sets_en.json: veto on an unknown type": (
        "option_sets_en.json",
        lambda r: r["veto"].update(colour=["gender"]),
    ),
    "option_sets_en.json: veto_fields on an unknown field": (
        "option_sets_en.json",
        lambda r: r["veto_fields"].update({"contact.nope": ["gender"]}),
    ),
    "option_sets_en.json: discover set without a field": (
        "option_sets_en.json",
        lambda r: r["sets"]["gender"].pop("field"),
    ),
    "option_sets_en.json: a set with no labels": (
        "option_sets_en.json",
        lambda r: r["sets"]["gender"].pop("labels"),
    ),
    "type_compat.json: unknown box kind": (
        "type_compat.json",
        lambda r: r["types"]["text"].append("slider"),
    ),
    "type_compat.json: unknown type": (
        "type_compat.json",
        lambda r: r["types"].update(colour=["text"]),
    ),
    "type_compat.json: a catalog type left out": (
        "type_compat.json",
        lambda r: r["types"].pop("money"),
    ),
    "seed_wordings_en.json: a catalog example": (
        "seed_wordings_en.json",
        lambda r: r["wordings"]["contact.first_name"].append("How old are you?"),
    ),
    "seed_wordings_en.json: another seed field's wording": (
        "seed_wordings_en.json",
        lambda r: r["wordings"]["contact.last_name"].append("Forename"),
    ),
    "seed_wordings_en.json: unknown field": (
        "seed_wordings_en.json",
        lambda r: r["wordings"].update({"contact.nope": ["Some wording here"]}),
    ),
}


@pytest.mark.parametrize("case", sorted(BROKEN), ids=lambda c: c)
def test_a_broken_copy_raises(tmp_path, case):
    name, change = BROKEN[case]
    folder = _copy(tmp_path)
    load(folder)  # the untouched copy loads
    _edit(folder, name, change)
    with pytest.raises(DataError):
        load(folder)


@pytest.mark.parametrize("name", FILES)
def test_a_file_that_is_not_json_raises(tmp_path, name):
    folder = _copy(tmp_path)
    (folder / name).write_text("{not json", "utf-8")
    with pytest.raises(DataError):
        load(folder)


@pytest.mark.parametrize("name", FILES)
def test_a_missing_file_raises(tmp_path, name):
    folder = _copy(tmp_path)
    (folder / name).unlink()
    with pytest.raises(DataError):
        load(folder)


def test_the_version_follows_the_files(tmp_path):
    folder = _copy(tmp_path)
    before = load(folder).version
    assert before == load().version
    _edit(folder, "concepts_en.json", lambda r: r.update(version=r["version"] + 1))
    assert load(folder).version != before


def test_the_version_ignores_line_endings(tmp_path):
    folder = _copy(tmp_path)
    for name in FILES:
        text = (folder / name).read_bytes().replace(b"\r\n", b"\n")
        (folder / name).write_bytes(text.replace(b"\n", b"\r\n"))
    assert load(folder).version == load().version


def test_loaded_once_per_process():
    matcher.data.cache_clear()
    first = matcher.data()
    assert matcher.data() is first
    info = matcher.data.cache_info()
    assert (info.misses, info.hits) == (1, 1)
