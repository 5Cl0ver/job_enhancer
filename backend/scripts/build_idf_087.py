"""Build the static IDF table for the 087 rules engine (research D6).

    python scripts/build_idf_087.py            # writes app/profile/data/idf_087_en.json
    python scripts/build_idf_087.py --check    # exit 1 when the file is not current

Sources (``SOURCES``), all generic wordings already in the repo:
- the catalog's example wordings (``app/profile/catalog_v1.json``);
- the matcher's seed wordings (``app/profile/data/seed_wordings_en.json``);
- Job Catcher's public question bank of invented wordings
  (``extension/test/questions/public-bank.json``).
Never users' data, never the 087 eval or CI pair set (so the table cannot
leak anything and cannot be fitted to the gate). Pure: no database, no
network. ``vocab`` lists the lower-case words seen (the name detector's
"known words").
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
REPO = BACKEND.parent
sys.path.insert(0, str(BACKEND))

SOURCES = {
    "catalog_examples": BACKEND / "app/profile/catalog_v1.json",
    "seed_wordings": BACKEND / "app/profile/data/seed_wordings_en.json",
    "public_bank": REPO / "extension/test/questions/public-bank.json",
}
OUT = BACKEND / "app/profile/data/idf_087_en.json"


def wordings() -> list[str]:
    out: list[str] = []
    cat = json.loads(SOURCES["catalog_examples"].read_text(encoding="utf-8"))
    for f in cat["fields"]:
        out += list(f.get("examples", {}).get("en", []))
        if f.get("label"):
            out.append(f["label"])
    seed = json.loads(SOURCES["seed_wordings"].read_text(encoding="utf-8"))
    for ws in seed["wordings"].values():
        out += list(ws)
    bank = json.loads(SOURCES["public_bank"].read_text(encoding="utf-8"))
    out += [it["question"] for it in bank["items"] if it.get("question")]
    return sorted({" ".join(str(w).split()) for w in out if str(w).strip()})


def build() -> dict:
    from app.profile.answer_anywhere.read import stems_of

    texts = wordings()
    df: Counter = Counter()
    total = 0
    vocab: set[str] = set()
    for t in texts:
        st = stems_of(t)
        total += len(st)
        df.update(set(st))
        vocab.update(re.findall(r"\b[a-z][a-z'’\-]+\b", t))
    body = {
        "n": len(texts),
        "avgdl": round(total / max(1, len(texts)), 4),
        "df": dict(sorted(df.items())),
        "vocab": sorted(vocab),
        "sources": sorted(SOURCES),
    }
    digest = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:12]
    return {
        "version": digest,
        "note": "087 static IDF (scripts/build_idf_087.py). Generic wordings only.",
        **body,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    import os

    os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///:memory:")
    os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
    data = build()
    text = json.dumps(data, indent=1, ensure_ascii=False) + "\n"
    if args.check:
        current = OUT.read_text(encoding="utf-8") if OUT.exists() else ""
        if current != text:
            print("idf_087_en.json is not current: run scripts/build_idf_087.py")
            return 1
        print("idf_087_en.json is current", data["version"])
        return 0
    OUT.write_text(text, encoding="utf-8", newline="\n")
    print(
        "wrote", OUT.name, "n =", data["n"], "terms =", len(data["df"]), data["version"]
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
