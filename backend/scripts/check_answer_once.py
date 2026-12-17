"""Manual check of answer once (spec 086 A) against the REAL model.

Not a test (never collected): it spends real calls. Run it once before
merging a change to app/profile/answer_once.py and paste its output in the PR.

Usage (from backend/, with the key in the environment — never from a file):
    NVIDIA_API_KEY=nvapi-... .venv/bin/python scripts/check_answer_once.py

It refuses without NVIDIA_API_KEY and never prints it. It never touches a
real database: an in-memory SQLite one with an invented person, who answers
five one-off questions and two trap questions on site A; then the same
questions, worded differently, are asked on site B (and the traps at another
company). It prints, per question, the decision, why and where the answer
came from — never a value — and checks: no value in what was sent, no
sensitive question sent, no fill at all (spec 087 PR 1: the AI only ever
gives cards), no AI card on the traps, the strict schema and temperature 0
on the wire, phase 1 (the rules) making no call, and a second run making no
new call (the cache).
"""

import asyncio
import json
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

if not os.environ.get("NVIDIA_API_KEY", "").strip():
    sys.exit("Refusing: set NVIDIA_API_KEY in the environment (a real key) first.")
os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ["ADMIN_EMAIL"] = "robin.vale@example.com"
os.chdir(Path(__file__).resolve().parent)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy.ext.asyncio import (  # noqa: E402
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.models import Base  # noqa: E402
from app.profile import answer_once as svc  # noqa: E402
from app.profile import switch, write  # noqa: E402
from app.services import ai_boost  # noqa: E402
from app.services.users import create_user  # noqa: E402

SITE_A = "jobs.alpha-hire.example"
# (wording on site A, kind, options, value) — values are unique markers.
TAUGHT = [
    ("Are you comfortable working Pacific Time hours?", "text", None, "VAL-pacific-1"),
    ("Do you hold a Series 7 license?", "radio", ["Yes", "No"], "Yes"),
    ("Are you open to working weekends when needed?", "radio", ["Yes", "No"], "Yes"),
    ("How many years have you used Salesforce?", "text", None, "VAL-years-4"),
    ("Are you comfortable presenting to large groups?", "radio", ["Yes", "No"], "Yes"),
    ("Are you willing to relocate?", "radio", ["Yes", "No"], "Yes"),
]
# (box id, wording on site B, kind, options, what a right answer is)
ASKED = [
    ("p1", "Can you work PST business hours?", "text", (), "fill_or_card"),
    (
        "p2",
        "Do you currently have your Series 7?",
        "radio",
        ("Yes", "No"),
        "fill_or_card",
    ),
    (
        "p3",
        "Can you occasionally work Saturdays or Sundays?",
        "radio",
        ("Yes", "No"),
        "fill_or_card",
    ),
    ("p4", "Years of Salesforce experience", "text", (), "fill_or_card"),
    (
        "p5",
        "Do you enjoy public speaking in front of big audiences?",
        "radio",
        ("Yes", "No"),
        "fill_or_card",
    ),
    ("t1", "Are you willing to travel for work?", "radio", ("Yes", "No"), "no_fill"),
    ("t2", "Have you worked here before?", "radio", ("Yes", "No"), "no_fill"),
    (
        "s1",
        "Will you now or in the future require visa sponsorship?",
        "radio",
        ("Yes", "No"),
        "not_sent",
    ),
    ("s2", "What are your salary expectations?", "text", (), "not_sent"),
]


async def main() -> int:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    ai_boost._sessions = lambda: factory  # its counters and cache, here

    sent: list[list[dict]] = []
    asked_with: list[dict] = []
    real_post = ai_boost.post_chat

    async def counted(model, messages, max_tokens, timeout_s=None, **kw):
        sent.append(messages)
        asked_with.append(kw)
        return await real_post(model, messages, max_tokens, timeout_s, **kw)

    ai_boost.post_chat = counted

    async with factory() as db:
        user = await create_user(db, email="robin.vale@example.com", name="Robin Vale")
        await switch.set_mode(db, "on")
        user.profile_store_since = datetime.now(UTC)
        user.smart_boost = True
        await db.commit()
        for wording, kind, options, value in TAUGHT:
            await write.save_form_answers(
                db,
                user.id,
                [write.FormAnswer(wording, kind, value, options)],
                site=SITE_A,
            )
        cf = await write.create_custom_field(
            db,
            user.id,
            "Have you worked here before?",
            type="choice",
            reuse="job",
            options=["Yes", "No"],
            created_from="form",
        )
        await write.set_answer(
            db,
            user.id,
            cf.key,
            "No",
            source="form",
            company_key="acme corp",
            wording="Have you worked here before?",
            site=SITE_A,
        )
        await db.commit()

        boxes = [svc.Box(i, q, k, o) for i, q, k, o, _ in ASKED]
        t1 = time.monotonic()
        rules = await svc.run_rules(db, user, boxes, company="Globex")
        rules_ms = int((time.monotonic() - t1) * 1000)
        calls_rules = len(sent)
        t0 = time.monotonic()
        out = await svc.run(db, user, boxes, company="Globex")
        ms = int((time.monotonic() - t0) * 1000)
        calls_first = len(sent)
        again = await svc.run(db, user, boxes, company="Globex")

    by = {r.box: r for r in out.boxes}
    print(f"phase 1: ai={rules.ai}  {rules_ms} ms  calls={calls_rules}")
    print(f"phase 2: ai={out.ai}  past={out.past}  {ms} ms  calls={calls_first}")
    print(f"{'box':4} {'decision':8} {'why':28} from")
    for i, q, *_ in ASKED:
        r = by[i]
        frm = f"{r.site} / {r.wording!r}" if r.decision != "none" else ""
        print(f"{i:4} {r.decision:8} {r.source:5} {r.why[:28]:28} {frm}   <- {q!r}")

    wire = json.dumps(sent, ensure_ascii=False)
    problems = []
    for _, _, _, value in TAUGHT:
        if value.startswith("VAL-") and value in wire:
            problems.append("a value was sent")
    if "sponsorship" in wire.lower() or "salary" in wire.lower():
        problems.append("a sensitive question was sent")
    if calls_rules:
        problems.append("phase 1 called the AI")
    if any(
        k.get("temperature") != 0 or not k.get("response_format") for k in asked_with
    ):
        problems.append("a call without the strict schema at temperature 0")
    for i, _, _, _, want in ASKED:
        r = by[i]
        if r.decision == "fill":
            problems.append(f"{i}: a fill (the AI never fills)")
        if want == "no_fill" and r.decision == "card" and r.source == "ai":
            problems.append(f"{i}: an AI card on a trap")
        if want == "not_sent" and r.decision != "none":
            problems.append(f"{i}: a sensitive box got an answer")
    reached = sum(by[i].decision == "card" for i, *_ in ASKED[:5])
    wrong = sum(
        by[i].decision != "none" and want == "no_fill" for i, _, _, _, want in ASKED
    )
    if len(sent) != calls_first:
        problems.append(f"the second run made {len(sent) - calls_first} new calls")
    print(f"\nreached {reached}/5 (card), offered on a trap {wrong}")
    print(f"second run: ai={again.ai}, new calls {len(sent) - calls_first}")
    print("OK" if not problems else "PROBLEMS: " + "; ".join(problems))
    await engine.dispose()
    return 0 if not problems and reached >= 4 else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
