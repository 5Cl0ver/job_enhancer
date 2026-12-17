"""The field catalog (spec 083, data-model section 1): the file is valid and
its legacy mapping points at things that exist."""

import json
import re
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.models import ApplicationProfile
from app.profile import catalog
from app.profile.clean import clean_question

RAW = json.loads((Path(catalog.__file__).parent / "catalog_v1.json").read_text("utf-8"))
SPEC = Path(__file__).parents[2] / "specs" / "083-career-profile-store"


def test_loads_95_fields_in_13_sections():
    assert catalog.VERSION == 1
    assert len(catalog.FIELDS) == 95
    assert [s.id for s in catalog.SECTIONS][-2:] == ["other", "essays"]
    assert len(catalog.SECTIONS) == 13


def test_same_file_as_the_spec():
    spec_copy = SPEC / "catalog-v1.json"
    if spec_copy.exists():
        assert json.loads(spec_copy.read_text("utf-8")) == RAW


def test_ids_unique_dotted_and_sections_known():
    ids = [f["id"] for f in RAW["fields"]]
    assert len(ids) == len(set(ids))
    sections = {s["id"] for s in RAW["sections"]}
    for f in RAW["fields"]:
        assert re.fullmatch(r"[a-z_]+\.[a-z0-9_]+", f["id"]), f["id"]
        assert len(f["id"]) <= 80
        assert f["section"] in sections - {"other", "essays"}


def test_types_options_and_rules():
    for f in catalog.FIELDS.values():
        if f.options is not None:
            assert f.type in {"choice", "multi_choice", "self_id"}, f.id
            assert f.options and all(isinstance(o, str) for o in f.options)
        if not f.store:
            assert f.derive, f"{f.id} is derived but has no rule"
        if f.derive:
            assert f.derive in catalog.DERIVE_RULES, f.id
        assert f.share is True  # every catalog wording may be shared (D9)


def test_legacy_columns_exist():
    cols = set(ApplicationProfile.__table__.columns.keys())
    for f in catalog.FIELDS.values():
        for col in [f.legacy.column, *f.legacy.also_columns]:
            if col:
                assert col in cols, f"{f.id}: {col}"


def test_legacy_lookups_are_one_to_one():
    assert catalog.by_column("min_pay").id == "pay.expected"
    assert catalog.by_column("desired_salary").id == "pay.expected"
    assert catalog.by_profile_key("first_name").id == "contact.first_name"
    assert catalog.by_legacy_key("@how_heard").id == "app.how_heard"
    assert catalog.by_legacy_key("@sensitive_veteran").id == "selfid.veteran"
    assert catalog.by_meaning("salary").id == "pay.expected"
    assert catalog.by_sensitive_kind("veteran").id == "selfid.veteran"
    assert catalog.by_column("nope") is None


def test_sensitive_fields_hold_wordings_only():
    # The catalog carries questions, never values. A sensitive field's
    # examples are questions (no answer-like text such as "Yes"/"No").
    for f in catalog.FIELDS.values():
        if f.sensitive:
            for words in f.examples.values():
                for w in words:
                    assert w.strip().lower() not in {"yes", "no", "male", "female"}


def test_cleaned_examples_index():
    assert catalog.example_field(clean_question("How old are you?")) == "age.years"
    assert catalog.example_field(clean_question("Desired salary")) == "pay.expected"
    assert catalog.example_field("nothing like this at all") is None


def test_bad_entry_is_refused():
    bad = json.loads(json.dumps(RAW))
    bad["fields"][0]["colour"] = "red"
    with pytest.raises(ValidationError):
        catalog.Catalog.model_validate(bad)
    bad = json.loads(json.dumps(RAW))
    bad["fields"][0]["type"] = "colour"
    with pytest.raises(ValidationError):
        catalog.Catalog.model_validate(bad)
    bad = json.loads(json.dumps(RAW))
    bad["fields"][1]["id"] = bad["fields"][0]["id"]
    with pytest.raises(ValidationError):
        catalog.Catalog.model_validate(bad)
