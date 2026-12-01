"""Build the field data files from the O*NET® database (spec 049 PR B, R7).

Reproducible: downloads the O*NET text database (CC BY 4.0) from
onetcenter.org — or reads a zip you already have — and writes two compact
gzipped JSON files into ``backend/app/services/field_data/``:

- ``titles.json.gz``      normalized job title → O*NET-SOC codes (Job Titles,
                          Sample of Reported Titles, the occupations' own
                          titles)
- ``occupations.json.gz`` code → title, Job Zone, related occupations, sample
                          titles, and the skill words postings name (software
                          examples ranked by how specific and "hot" they are,
                          plus knowledge areas and hard skills put in posting
                          words)

Our own posting words per field live in ``field_terms.json`` (hand-written,
read at run time, not built here).

Run from ``backend/``::

    python scripts/build_field_data.py                 # download 31.0
    python scripts/build_field_data.py --zip db.zip    # a zip you have

ESCO (EU, CC BY 4.0) needs an emailed download link: not built yet. When the
files are at hand, add them in ``add_esco`` (TODO) — the same two outputs,
codes prefixed "esco:".

Licenses and certifications (CareerOneStop) are left out until their terms
are confirmed (research R7).
"""

from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import re
import sys
import tempfile
import urllib.request
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from app.services.field_data.lookup import (  # noqa: E402
    OCCUPATIONS_FILE,
    TITLES_FILE,
    normalize,
    singular,
)

RELEASE = "31.0"
URL = "https://www.onetcenter.org/dl_files/database/db_{tag}_text.zip"
OUT = BACKEND / "app" / "services" / "field_data"

MAX_CODES_PER_TITLE = 5
MAX_RELATED = 10
MAX_SAMPLES = 10
MAX_SOFTWARE = 12
MAX_SKILLS = 40
# Software named by more occupations than this is too general to rank first.
SPECIFIC = 60

# Knowledge areas (importance ≥ 3.5 of 5) in the words postings use.
KNOWLEDGE_WORDS = {
    "Customer and Personal Service": ("customer service",),
    "Sales and Marketing": ("sales", "marketing"),
    "Administrative": ("data entry", "record keeping"),
    "Clerical": ("data entry", "record keeping"),
    "Economics and Accounting": ("accounting", "bookkeeping"),
    "Building and Construction": ("construction",),
    "Mechanical": ("mechanical",),
    "Food Production": ("food preparation",),
    "Transportation": ("transportation",),
    "Medicine and Dentistry": ("patient care",),
    "Therapy and Counseling": ("counseling",),
    "Personnel and Human Resources": ("human resources", "recruiting"),
    "Chemistry": ("chemistry",),
    "Biology": ("biology",),
    "Telecommunications": ("telecommunications",),
}
# Hard skills (importance ≥ 3.0 of 5) in posting words; soft ones left out.
SKILL_WORDS = {
    "Equipment Maintenance": ("equipment maintenance",),
    "Installation": ("installation",),
    "Programming": ("programming",),
    "Quality Control Analysis": ("quality control",),
    "Repairing": ("repair",),
    "Troubleshooting": ("troubleshooting",),
    "Management of Financial Resources": ("budgeting",),
    "Operation and Control": ("equipment operation",),
}
# Vendor names a product is also written without ("Microsoft Visio" → "visio").
VENDORS = {
    "microsoft",
    "adobe",
    "oracle",
    "ibm",
    "google",
    "intuit",
    "autodesk",
    "atlassian",
    "sap",
    "apple",
    "epic",
}
# Product names that are also everyday words: never matched bare.
EVERYDAY = {
    "word",
    "access",
    "project",
    "teams",
    "drive",
    "docs",
    "notes",
    "sheets",
    "forms",
    "office",
    "publisher",
    "outlook",
    "excel",
    "windows",
    "dynamics",
    "photos",
    "keynote",
    "pages",
    "numbers",
    "analytics",
    "ads",
    "meet",
    "chat",
    "sites",
    "systems",
    "edge",
    "domino",
    "classroom",
    "swift",
    "concur",
    "database",
}
_ACRONYM = re.compile(r"^[A-Z][A-Z0-9]{1,6}$")


def download(tag: str, into: Path) -> Path:
    url = URL.format(tag=tag)
    target = into / f"db_{tag}_text.zip"
    print(f"Downloading {url}")
    with urllib.request.urlopen(url, timeout=120) as r:  # noqa: S310 (fixed https)
        target.write_bytes(r.read())
    return target


def rows(z: zipfile.ZipFile, name: str) -> list[dict]:
    """A tab-separated file in the zip, as dicts (any folder inside)."""
    path = next(n for n in z.namelist() if n.endswith(f"/{name}.txt"))
    text = z.read(path).decode("utf-8")
    return list(csv.DictReader(io.StringIO(text), delimiter="\t"))


def clean_title(title: str) -> str:
    """A sample title as shown: brackets off ("Registered Nurse (RN)")."""
    return " ".join(re.sub(r"\([^)]*\)", " ", title).split()).strip(" ,-")


def software_terms(example: str) -> list[str]:
    """Posting words for a software example. Generic categories ("Data entry
    software") give only their acronyms ("EMR"); products give their name, and
    the name without the vendor or "Systems" ("Epic Systems" → "epic")."""
    words = example.split()
    if not words:
        return []
    if words[-1].lower() == "software":
        body = words[:-1]
        proper = [w for w in body[1:] if w[:1].isupper() and not _ACRONYM.match(w)]
        if not proper and not (body and (body[0][1:] != body[0][1:].lower())):
            return [w.lower() for w in body if _ACRONYM.match(w)]
        words = body
    name = " ".join(words).lower()
    out = [name] if name else []
    bare = words
    if len(bare) > 1 and bare[0].lower() in VENDORS:
        bare = bare[1:]
    if len(bare) > 1 and bare[-1].lower() in ("systems", "system", "software"):
        bare = bare[:-1]
    short = " ".join(bare).lower()
    if short and short != name and short not in EVERYDAY and len(short) > 2:
        out.append(short)
    return out


def importance(table: list[dict], minimum: float) -> dict[str, list[tuple]]:
    out: dict[str, list[tuple]] = defaultdict(list)
    for r in table:
        if r["Scale ID"] != "IM" or r.get("Recommend Suppress") == "Y":
            continue
        value = float(r["Data Value"])
        if value >= minimum:
            out[r["O*NET-SOC Code"]].append((value, r["Element Name"]))
    return out


def build(zip_path: Path) -> tuple[dict, dict]:
    z = zipfile.ZipFile(zip_path)
    occ = {r["O*NET-SOC Code"]: r["Title"] for r in rows(z, "Occupation Data")}

    # Job Zones: detailed codes take their broad occupation's zone.
    zones = {r["O*NET-SOC Code"]: int(r["Job Zone"]) for r in rows(z, "Job Zones")}
    for code in occ:
        if code not in zones and f"{code[:7]}.00" in zones:
            zones[code] = zones[f"{code[:7]}.00"]

    related: dict[str, list[tuple]] = defaultdict(list)
    for r in rows(z, "Related Occupations"):
        tier = r["Relatedness Tier"]
        if tier.startswith("Primary"):
            related[r["O*NET-SOC Code"]].append(
                (tier != "Primary-Short", int(r["Index"]), r["Related O*NET-SOC Code"])
            )

    samples: dict[str, list[tuple]] = defaultdict(list)
    # title → {code: how sure}: a title people report (shown first on My Next
    # Move) beats one only listed; the occupation's own name in between.
    found: dict[str, dict[str, tuple]] = defaultdict(dict)
    order = Counter()

    def add_title(raw: str, code: str, sure: int) -> None:
        for key in {normalize(raw), normalize(clean_title(raw))}:
            if not key:
                continue
            last = singular(key).rsplit(" ", 1)[-1]
            named = last not in singular(normalize(occ.get(code, "")))
            order[key] += 1
            rank = (named, sure, order[key])
            if code not in found[key] or rank < found[key][code]:
                found[key][code] = rank

    for r in rows(z, "Sample of Reported Titles"):
        code, title = r["O*NET-SOC Code"], r["Reported Job Title"]
        shown = r["Shown in My Next Move"] == "Y"
        samples[code].append((not shown, clean_title(title)))
        add_title(title, code, 0 if shown else 1)
    for code, title in occ.items():
        add_title(title, code, 2)
        add_title(singular(normalize(title)), code, 2)
    for r in rows(z, "Job Titles"):
        add_title(r["Job Title"], r["O*NET-SOC Code"], 3)
        if r.get("Short Title") and r["Short Title"] != "n/a":
            add_title(r["Short Title"], r["O*NET-SOC Code"], 3)
    titles = {k: sorted(v, key=v.__getitem__) for k, v in found.items()}

    # Software: specific (few occupations) and hot first.
    soft_rows = rows(z, "Software Skills")
    spread = Counter(r["Workplace Example"] for r in soft_rows)
    software: dict[str, list[tuple]] = defaultdict(list)
    for r in soft_rows:
        ex = r["Workplace Example"]
        if len(ex.split()) > 4:
            continue  # long vendor product names: rarely written in postings
        rank = (
            r.get("In Demand") != "Y" and r.get("Hot Technology") != "Y",
            spread[ex] > SPECIFIC,
            spread[ex],
        )
        software[r["O*NET-SOC Code"]].append((rank, ex))

    knowledge = importance(rows(z, "Knowledge"), 3.5)
    hard = importance(rows(z, "Transferable Skills"), 3.0)

    occupations: dict[str, dict] = {}
    for code, title in sorted(occ.items()):
        skills: list[str] = []

        def add(term: str, skills=skills) -> None:
            if term and term not in skills and len(skills) < MAX_SKILLS:
                skills.append(term)

        n = 0
        for _, ex in sorted(software.get(code, [])):
            terms = software_terms(ex)
            if terms and n < MAX_SOFTWARE:
                n += 1
                for t in terms:
                    add(t)
        for _, name in sorted(knowledge.get(code, []), reverse=True):
            for t in KNOWLEDGE_WORDS.get(name, ()):
                add(t)
        for _, name in sorted(hard.get(code, []), reverse=True):
            for t in SKILL_WORDS.get(name, ()):
                add(t)
        seen: set[str] = set()
        shown = []
        for _, s in sorted(samples.get(code, []), key=lambda x: x[0]):
            if s and s.lower() not in seen:
                seen.add(s.lower())
                shown.append(s)
        occupations[code] = {
            "title": title,
            "zone": zones.get(code),
            "related": [c for *_, c in sorted(related.get(code, []))][:MAX_RELATED],
            "samples": shown[:MAX_SAMPLES],
            "skills": skills,
        }
    title_map = {k: v[:MAX_CODES_PER_TITLE] for k, v in sorted(titles.items()) if k}
    return title_map, occupations


# TODO(049): ESCO v1.2.1 (EU, CC BY 4.0) once the emailed download link is at
# hand: add its English preferred/alternative labels to ``titles`` and its
# occupations (ISCO-mapped, essential skills) to ``occupations`` with codes
# prefixed "esco:", and the ESCO credit line to /v1/about/credits.
def add_esco(titles: dict, occupations: dict, esco_dir: Path | None) -> None:
    if esco_dir is None:
        return
    raise SystemExit("ESCO isn't supported yet (spec 049 research R7).")


def write(name: str, data: dict) -> int:
    path = OUT / name
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    # mtime=0: the same input gives the same bytes.
    with (
        open(path, "wb") as f,
        gzip.GzipFile(fileobj=f, mode="wb", compresslevel=9, mtime=0, filename="") as g,
    ):
        g.write(raw.encode("utf-8"))
    return path.stat().st_size


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--release", default=RELEASE, help="O*NET release, e.g. 31.0")
    ap.add_argument("--zip", type=Path, help="an O*NET text-database zip you have")
    ap.add_argument("--esco", type=Path, help="ESCO CSV folder (not supported yet)")
    args = ap.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        zip_path = args.zip or download(args.release.replace(".", "_"), Path(tmp))
        titles, occupations = build(zip_path)
    add_esco(titles, occupations, args.esco)
    meta = {"release": args.release, "source": "O*NET", "license": "CC BY 4.0"}
    a = write(TITLES_FILE, {**meta, "titles": titles})
    b = write(OCCUPATIONS_FILE, {**meta, "occupations": occupations})
    print(
        f"{len(titles)} titles ({a:,} bytes), {len(occupations)} occupations ({b:,} bytes)"
    )


if __name__ == "__main__":
    main()
