"""eval.md section 3: the committed CI pairs hold no provenance and nothing
personal. (The owner's live values and the 2+ companies rule are checked
locally by ``local-dev/eval-087/export_ci.py``, which writes the file.)"""

import json
import re
from pathlib import Path

PATH = Path(__file__).parent / "data" / "answer_anywhere_pairs.json"
DATA = json.loads(PATH.read_text(encoding="utf-8"))
PAIR_KEYS = {"id", "a", "b", "same", "category", "sensitive"}
SIDE_KEYS = {"text", "type", "choices"}

EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
URL = re.compile(r"https?://|www\.|\.(?:com|io|org|net)\b", re.I)
PHONE = re.compile(r"\+?\d[\d\s().-]{7,}\d")
FILE = re.compile(r"\.(?:pdf|docx?|txt|rtf|png|jpe?g)\b", re.I)
ZIP = re.compile(r"\b\d{5}(?:-\d{4})?\b")
PROVENANCE = re.compile(
    r"\b(?:greenhouse|lever|ashby|workday|smartrecruiters|jobvite|breezy|"
    r"pinpoint|rippling|bamboohr|paylocity|recruitee|workable|jazzhr)\b",
    re.I,
)


def _texts():
    for p in DATA["pairs"]:
        for side in (p["a"], p["b"]):
            yield side["text"]
            yield from side["choices"]


def test_only_allowed_fields():
    assert set(DATA) == {"version", "note", "pairs"}
    for p in DATA["pairs"]:
        assert set(p) == PAIR_KEYS, p["id"]
        assert set(p["a"]) == SIDE_KEYS and set(p["b"]) == SIDE_KEYS, p["id"]
        assert isinstance(p["same"], bool) and isinstance(p["sensitive"], bool)


def test_no_contact_details_links_or_files():
    for t in _texts():
        for rx in (EMAIL, URL, PHONE, FILE, ZIP):
            assert not rx.search(t), (rx.pattern, t)


def test_no_hiring_system_named():
    for t in _texts():
        assert not PROVENANCE.search(t), t


def test_size_and_mix():
    pairs = DATA["pairs"]
    assert 300 <= len(pairs) <= 400
    assert {p["same"] for p in pairs} == {True, False}
    assert len({p["id"] for p in pairs}) == len(pairs)
