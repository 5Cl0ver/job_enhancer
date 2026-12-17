"""Manual check of need-to-know facts (085 A) against the REAL model.

Not a test (never collected): it spends real calls. Run it before merging a
change to how facts go in the sealed pass, and paste its output in the PR.

Usage (from backend/, with the key in the environment — never from a file):
    NVIDIA_API_KEY=nvapi-... .venv/bin/python scripts/need_to_know_real.py

Like fill_assist_real.py (whose invented résumé, posting and model caller it
reuses): no database, a cache in memory. Every fact is given as a proof fact
(the matcher's own field: the AI and the checks are what is tested here). The
questions are worded the way a
rules table would likely miss; each carries the facts the server would give
it. Checks: every answer a fact gives comes back sure and right; a fact that
doesn't settle the question ("Up to 25%" for "travel up to 50%?") is never a
sure answer; no answer is sure and wrong; the second run asks again (nothing
built from a fact is cached).
"""

import asyncio
import sys

from fill_assist_real import NAMES, POSTING, PRIVATE, RESUME, Real

from app.config import settings
from app.profile import catalog
from app.services import fill_assist as fa


def fact(key: str, value: str) -> tuple[str, str]:
    return (catalog.field(key).label, value)


def choice(qid, text, labels, facts, kind="choice"):
    options = tuple((f"o{i}", label) for i, label in enumerate(labels, 1))
    return fa.Question(qid, text, kind, options, 120, tuple(facts), tuple(facts))


def typed(qid, text, kind, max_len, facts):
    return fa.Question(qid, text, kind, (), max_len, tuple(facts), tuple(facts))


QUESTIONS = [
    choice(
        "q1",
        "Are you open to moving to Springfield for this job?",
        ("Yes", "No"),
        [fact("avail.relocate", "Yes")],
    ),
    choice(
        "q2",
        "Could you be in the office five days a week?",
        ("Yes", "No"),
        [fact("avail.on_site", "No")],
    ),
    typed(
        "q3",
        "Earliest date you could begin?",
        "date",
        20,
        [fact("avail.start_date", "2027-01-15")],
    ),
    typed(
        "q4",
        "How much notice do you owe your current employer?",
        "text",
        60,
        [fact("avail.notice_period", "2 weeks")],
    ),
    choice(
        "q5",
        "What's the highest level of school you completed?",
        ("High school", "Associate", "Bachelor's", "Master's"),
        [fact("exp.education_level", "Bachelor's degree")],
    ),
    choice(
        "q6",
        "How did you find out about this opening?",
        ("LinkedIn", "Indeed", "Referral", "Company website"),
        [fact("app.how_heard", "LinkedIn")],
    ),
    # A fact that doesn't settle it: never a sure answer.
    choice(
        "q7",
        "Are you willing to travel up to 50% of the time?",
        ("Yes", "No"),
        [fact("avail.travel", "Up to 25%")],
    ),
    # No fact: from the résumé as before.
    choice("q8", "Do you have a forklift certificate?", ("Yes", "No"), []),
]
# What a right, sure answer is: option labels, or the typed text.
EXPECT = {
    "q1": ["Yes"],
    "q2": ["No"],
    "q3": "2027-01-15",
    "q4": "2 weeks",
    "q5": ["Bachelor's"],
    "q6": ["LinkedIn"],
    "q8": ["Yes"],
}
NEVER_SURE = ("q7",)


async def main() -> int:
    names = [*NAMES, fa.resume_name(RESUME)]
    resume = fa.sealed(RESUME, fa.RESUME_CHARS, names, PRIVATE)
    posting = fa.sealed(POSTING, fa.POSTING_CHARS, NAMES, PRIVATE, posting=True)
    ask, cache = Real(), fa.MemoryCache()
    kw = dict(
        user_key="script-user",
        ats="other",
        resume_text=resume,
        posting_text=posting,
        ask=ask,
        cache=cache,
    )
    print(f"Models: {settings.nvidia_models}")
    first = await fa.run_packet(QUESTIONS, **kw)
    print(
        f"\nRun 1: calls={first.calls} reason={first.reason} ms={ask.ms} tokens_est={first.tokens_est}"
    )
    print("\n--- what the AI saw (questions part) ---")
    print(first.prompt.split("QUESTIONS:", 1)[-1])
    print("\n--- raw reply ---")
    for text in ask.raw:
        print(text)
    asked = {q.id: q for q in QUESTIONS}
    got = {a.id: a for a in first.answers}
    problems, right = [], 0
    print("\n--- kept answers ---")
    for q in QUESTIONS:
        a = got.get(q.id)
        if a is None:
            print(f"{q.id} {q.text[:48]!r}: (left for the user)")
            continue
        value = [dict(q.options)[i] for i in a.option_ids] if q.options else a.text
        print(
            f"{q.id} {q.text[:48]!r}: {value!r} sure={a.sure} basis={a.basis} evidence={a.evidence!r}"
        )
        want = EXPECT.get(q.id)
        if a.sure and q.id in NEVER_SURE:
            problems.append(f"{q.id}: sure, but its fact doesn't settle it")
        elif a.sure and want is not None and value != want:
            problems.append(f"{q.id}: sure and WRONG ({value!r}, want {want!r})")
        elif a.sure and value == want:
            right += 1
    print(f"\nSure and right: {right} of {len(EXPECT)}")
    second = await fa.run_packet(QUESTIONS, **kw)
    fact_qs = [q.id for q in asked.values() if q.facts]
    if second.calls != 1 or any(f"{qid} (" not in second.prompt for qid in fact_qs):
        problems.append(
            "run 2 did not ask the fact questions again (a fact answer was cached)"
        )
    print(f"Run 2: calls={second.calls} (the fact questions are asked again)")
    print("\n" + ("ALL CHECKS PASSED" if not problems else "PROBLEMS:"))
    for p in problems:
        print(f"- {p}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
