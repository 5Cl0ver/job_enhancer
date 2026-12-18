"""Spec 087 FR-2, research D6 (T203): the static IDF table comes only from
generic wordings in the repo, is current, and its version is in every key
that holds readings."""

import json
import subprocess
import sys
from pathlib import Path

from app.profile import answer_anywhere as aa
from app.profile.answer_anywhere.read import IDF_FILE, lexicon
from app.profile.answer_anywhere.score import table

BACKEND = Path(__file__).resolve().parent.parent
SCRIPT = BACKEND / "scripts" / "build_idf_087.py"


def test_sources_are_only_the_allowed_ones():
    raw = json.loads(IDF_FILE.read_text(encoding="utf-8"))
    assert raw["sources"] == ["catalog_examples", "public_bank", "seed_wordings"]
    src = SCRIPT.read_text(encoding="utf-8")
    # Never users' data, never the eval or CI pairs, never a database.
    for banned in (
        "answer_anywhere_pairs",
        "eval-087",
        "local-dev",
        "AsyncSession",
        "get_db",
        "asyncpg",
    ):
        assert banned not in src.split('"""', 2)[2], banned


def test_table_is_current():
    out = subprocess.run(
        [sys.executable, str(SCRIPT), "--check"],
        cwd=BACKEND,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert out.returncode == 0, out.stdout + out.stderr


def test_version_is_in_the_cache_key():
    v = aa.version()
    assert v == f"{lexicon().version}.{table().version}"
    assert table().version in v and len(v) > 20


def test_rare_terms_weigh_more_than_common_ones():
    t = table()
    assert t.idf("#relocate") > t.idf("#willing")
    assert t.idf("zzzunseen") >= t.idf("#relocate")
