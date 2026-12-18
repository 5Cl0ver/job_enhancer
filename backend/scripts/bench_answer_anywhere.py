"""Speed of the 087 rules phase (spec SC-6, eval.md section 6).

    python scripts/bench_answer_anywhere.py [--users 200] [--rows 300]
        [--boxes 50] [--pages 100] [--json out.json]

Synthetic data only, no database, no network: ``--users`` users with
``--rows`` past questions each (made from generic wordings in the repo with
numbers, skills, places and companies varied, so most are distinct), then
``--pages`` pages of ``--boxes`` boxes, each for a random user. A user's
first page builds their readings and BM25 index (as answer once's cache
does); later pages reuse them. Reports p50 / p95 / max per page (cold and
warm apart) and the peak RSS. Budget: p95 <= 1 s per page in
``docker run --cpus=0.1 --memory=512m``.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import statistics
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))
os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///:memory:")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")

SKILLS = [
    "Python",
    "Java",
    "SQL",
    "Excel",
    "React",
    "AWS",
    "Kotlin",
    "Go",
    "Salesforce",
    "Tableau",
]
PLACES = ["Texas", "Ohio", "Canada", "Seattle", "Boston", "Denver", "Mexico", "Oregon"]
TEMPLATES = [
    "How many years of {skill} experience do you have?",
    "Do you have at least {n} years of experience with {skill}?",
    "Are you willing to relocate to {place}?",
    "Can you commute to our {place} office {n} days a week?",
    "Rate your proficiency in {skill}.",
    "Have you used {skill} in a production setting?",
    "Are you comfortable working {n} hour shifts?",
    "Why are you interested in this {skill} role?",
    "Do you hold a certification in {skill}?",
    "Describe a project where you used {skill}.",
]


def wordings(rng: random.Random, n: int, base: list[str]) -> list[str]:
    out = []
    for _ in range(n):
        if rng.random() < 0.35:
            out.append(rng.choice(base))
        else:
            t = rng.choice(TEMPLATES)
            out.append(
                t.format(
                    skill=rng.choice(SKILLS),
                    place=rng.choice(PLACES),
                    n=rng.randint(1, 9),
                )
            )
    return out


def generic_base() -> list[str]:
    sys.path.insert(0, str(BACKEND / "scripts"))
    from build_idf_087 import wordings as idf_wordings

    return idf_wordings()


def rss_mb() -> float:
    try:
        import resource

        r = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return r / 1024 if sys.platform != "darwin" else r / 1024 / 1024
    except ImportError:  # Windows
        try:
            import psutil

            return psutil.Process().memory_info().peak_wset / 1024 / 1024
        except Exception:
            return float("nan")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--users", type=int, default=200)
    ap.add_argument("--rows", type=int, default=300)
    ap.add_argument("--boxes", type=int, default=50)
    ap.add_argument("--pages", type=int, default=100)
    ap.add_argument("--seed", type=int, default=87)
    ap.add_argument("--json", default="")
    args = ap.parse_args()

    import app.models  # noqa: F401  (profile models import order)
    from app.profile import answer_anywhere as aa

    rng = random.Random(args.seed)
    base = generic_base()
    kinds = ["radio", "text", "select", "textarea"]
    users = []
    for u in range(args.users):
        rows = [
            aa.PastQ(
                f"w{u:03d}{i:03d}",
                w,
                rng.choice(kinds),
                ("Yes", "No") if rng.random() < 0.4 else (),
                field_key=f"custom.q{i}",
            )
            for i, w in enumerate(wordings(rng, args.rows, base))
        ]
        users.append(rows)
    built: dict[int, tuple] = {}
    cold, warm = [], []
    t_all = time.perf_counter()
    for _page in range(args.pages):
        u = rng.randrange(args.users)
        boxes = [
            aa.NewBox(
                f"b{i}",
                w,
                rng.choice(kinds),
                ("Yes", "No") if rng.random() < 0.4 else (),
            )
            for i, w in enumerate(wordings(rng, args.boxes, base))
        ]
        t0 = time.perf_counter()
        first = u not in built
        if first:
            readings = aa.read_past(users[u])
            built[u] = (readings, aa.Index(readings))
        readings, index = built[u]
        aa.run_rules(
            boxes, users[u], aa.Page(company="Beta Co"), readings=readings, index=index
        )
        (cold if first else warm).append(time.perf_counter() - t0)

    def stats(xs):
        if not xs:
            return None
        xs = sorted(xs)
        return {
            "n": len(xs),
            "p50_ms": round(1000 * statistics.median(xs), 1),
            "p95_ms": round(1000 * xs[min(len(xs) - 1, int(0.95 * len(xs)))], 1),
            "max_ms": round(1000 * xs[-1], 1),
        }

    report = {
        "args": vars(args),
        "all": stats(cold + warm),
        "cold_first_page_of_a_user": stats(cold),
        "warm": stats(warm),
        "total_s": round(time.perf_counter() - t_all, 1),
        "peak_rss_mb": round(rss_mb(), 1),
        "readings_cached": aa.read.cache_size() if hasattr(aa, "read") else None,
        "cpus": os.cpu_count(),
    }
    print(json.dumps(report, indent=1))
    if args.json:
        Path(args.json).write_text(json.dumps(report, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
