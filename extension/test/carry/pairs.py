"""The carry scoreboard's second track (spec 091): cross-wording carry, fast.

Reads hand-labelled question pairs (the private eval-087 file: "can the
answer saved for question A be reused, as is, for question B?") and plays
each one through the REAL app in memory, the way Job Catcher talks to it:

  1. a fresh, normal account answers A on one site
     (POST /v1/profile/form-answers, then /v1/answers/answer-once/typed,
     and the "Save for next time" tap when the app asks for one);
  2. the same account meets B on another site
     (POST /v1/profile/resolve with ai off, then /v1/answers/answer-once).

A pair labelled "same" should end as a fill or a card that carries A's
answer; a pair labelled "not the same" must end with nothing (a fill OR a
card there is a WRONG carry). No AI, no network, no real database: SQLite in
memory, settings fixed before the app is imported.

    python extension/test/carry/pairs.py --pairs <pairs.jsonl> [--out result.json] [--limit N]

Prints one line; writes every pair's outcome to --out (private: the pairs
hold real sites' wordings).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
# CARRY_BACKEND: score another checkout's app with this same script (the
# "before" number of an unchanged build).
BACKEND = Path(os.environ.get("CARRY_BACKEND") or HERE.parents[2] / "backend")

os.environ.update(
    {
        "DATABASE_URL": "sqlite+aiosqlite:///:memory:",
        "SUPABASE_URL": "https://example.supabase.co",
        "SUPABASE_JWT_SECRET": "",
        "NVIDIA_API_KEY": "",
        "ADZUNA_APP_ID": "",
        "ADZUNA_APP_KEY": "",
        "JSEARCH_API_KEY": "",
        "MAIL_ENC_KEY": "",
        "GITHUB_TOKEN": "",
        "MCP_PUBLIC_URL": "",
        "ADMIN_EMAIL": "owner@carry.invalid",
    }
)
START = Path.cwd()  # paths on the command line are read from where the command was run
os.chdir(os.environ.get("TEMP") or "/tmp")
sys.path.insert(0, str(BACKEND))

from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.api.v1 import answer_once as once_api  # noqa: E402
from app.api.v1 import profile as profile_api  # noqa: E402
from app.database import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.middleware.auth import get_current_user, get_user_or_pass  # noqa: E402
from app.models import Base  # noqa: E402
from app.profile import answer_once as once_svc  # noqa: E402
from app.services import ai_boost  # noqa: E402
from app.services.users import create_user  # noqa: E402

# A normal account is never empty: who the applicant is (made up). Nothing a
# pair teaches is here, so a fill of one of these is the profile's own.
PROFILE = {
    "contact.first_name": "Alex",
    "contact.last_name": "Pairs",
    "contact.email": "alex.profile@example.com",
    "contact.phone": "5035550199",
    "address.city": "Portland",
    "address.state": "Oregon",
    "address.postal_code": "97201",
    "address.country": "United States",
}
# Read from the profile's own parts by the app (never stored twice).
PROFILE_SAYS = {**PROFILE, "address.location": "Portland, Oregon", "contact.full_name": "Alex Pairs"}


WHO = [
    (r"^\W*(legal |preferred |given )?first name\W*$", "contact.first_name"),
    (r"^\W*(legal )?(last|family) name\W*$|^\W*surname\W*$", "contact.last_name"),
    (r"^\W*(current )?city\W*$|\(city\)", "address.city"),
    (r"^\W*(current )?state\W*$|^\W*state/province\W*$", "address.state"),
    (r"^\W*(zip|postal)( code)?\W*$|^\W*zip/postal code\W*$", "address.postal_code"),
    (r"^\W*country\W*$|country of residence|what country do you", "address.country"),
    (r"^\W*(current )?location\W*$|^where do you live\W*$|which city and state", "address.location"),
    (r"^\W*(full |legal )?name\W*$", "contact.full_name"),
    (r"^\W*confirm (your )?e-?mail\W*$", "contact.email"),
    (r"^\W*e-?mail( address)?\W*$", "contact.email"),
    (r"^\W*(phone|mobile)( number)?\W*$", "contact.phone"),
]


def wilson(k: int, n: int) -> list[float]:
    """The 95% range of k right out of n (Wilson score), in percent."""
    if not n:
        return [0.0, 0.0]
    z = 1.96
    p = k / n
    mid = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / (1 + z * z / n)
    return [round(100 * max(0.0, mid - half), 1), round(100 * min(1.0, mid + half), 1)]


class NotOk(RuntimeError):
    """The app refused a call the track depends on: the number would be wrong."""


async def call(client: AsyncClient, path: str, body: dict):
    """One POST as Job Catcher makes it. The app's per-minute limits are for
    people; the track plays a thousand accounts in seconds, so each call
    starts with them cleared. Anything but 200 stops the pair."""
    profile_api._limiter.reset()
    once_api._limiter.reset()
    r = await client.post(path, json=body)
    if r.status_code != 200:
        raise NotOk(f"{path} {r.status_code} {r.text[:160]}")
    return r.json()


PLACEHOLDER = re.compile(r"^(select|choose|please select|--|—|none selected|pick one)\b|^-+$", re.I)


def value_for(q: dict) -> str:
    """A plausible made-up answer to A: one of its choices, or text of the right shape."""
    choices = [c for c in (q.get("choices") or []) if c and not PLACEHOLDER.search(c.strip())]
    if choices:
        for want in ("Yes", "No"):
            if want in choices:
                return want
        return choices[0]
    t = q["text"].lower()
    # Who they are, they type the same everywhere (the account's own profile).
    for pat, key in WHO:
        if re.search(pat, t):
            return PROFILE_SAYS[key]
    if q.get("type") in {"radio", "checkbox"} or re.match(r"(are|do|does|have|has|will|would|can|could|is|did) (you|your)", t):
        return "Yes"
    if re.search(r"e-?mail", t):
        return "alex.pairs@example.com"
    if re.search(r"phone|mobile|tel", t):
        return "5035550142"
    if re.search(r"linkedin|url|website|github|portfolio|link", t):
        return "https://example.com/alex-pairs"
    if re.search(r"salary|compensation|pay\b|wage", t):
        return "75000"
    if re.search(r"how many|years|number of", t):
        return "4"
    if re.search(r"date|when|start", t):
        return "2027-01-15"
    if re.search(r"zip|postal", t):
        return "97205"
    return "Sample answer for the carry pairs"


def same_value(a: str, b) -> bool:
    flat = lambda s: re.sub(r"[^a-z0-9]+", "", str(s).lower())  # noqa: E731
    # A self-ID answer is kept as {on, choices}: its choices are the answer.
    if isinstance(b, dict) and isinstance(b.get("choices"), list):
        b = b["choices"] if b.get("on", True) else []
    vals = b if isinstance(b, list) else [b]
    yes = {"yes": {"yes", "true", "y"}, "no": {"no", "false", "n"}}
    fa = flat(a)
    for v in vals:
        fv = flat(v)
        if not fv:
            continue
        if fa == fv or (len(fa) > 3 and (fa in fv or fv in fa)):
            return True
        if fa in yes and (fv in yes[fa] or fv.startswith(fa)):
            return True
    return False


async def play(client: AsyncClient, pair: dict, n: int) -> dict:
    a, b = pair["a"], pair["b"]
    kind_a, kind_b = a.get("type") or "text", b.get("type") or "text"
    value = value_for(a)
    item = {"wording": a["text"], "kind": kind_a, "value": value, "widget": kind_a}
    if a.get("choices"):
        item["options"] = a["choices"][:40]
    site_a, site_b = f"site-a-{n}.example", f"site-b-{n}.example"
    out = {"id": pair["id"], "same": pair["same"], "category": pair.get("category"), "sensitive": pair.get("sensitive"), "source": pair.get("source"), "a": a["text"], "b": b["text"], "taught": value}
    try:
        taught = await call(client, "/v1/profile/form-answers", {"site": site_a, "items": [item]})
    except NotOk as exc:
        if " 422 " not in str(exc):
            raise
        return {**out, "outcome": "teach_failed", "detail": str(exc)}
    res = (taught.get("results") or [{}])[0]
    out["taught_as"] = res.get("field_key")
    if res.get("confirm") and res.get("field_key"):
        await call(client, "/v1/profile/form-answers", {"site": site_a, "items": [{**item, "field_key": res["field_key"], "confirmed": True}]})
    await call(client, "/v1/answers/answer-once/typed", {"question": a["text"][:300], "kind": kind_a, "options": (a.get("choices") or [])[:40], "value": value})
    q = {"id": "q", "text": b["text"], "kind": kind_b, "site": site_b}
    box = {"id": "q", "question": b["text"][:300], "kind": kind_b, "options": (b.get("choices") or [])[:40]}
    if b.get("choices"):
        q["options"] = b["choices"][:40]
    got, val, how = "none", None, ""
    m = ((await call(client, "/v1/profile/resolve", {"questions": [q], "ai": False})).get("matches") or [{}])[0]
    if m.get("decision") in {"fill", "check"} and m.get("answer"):
        got, val, how = "fill", (m["answer"] or {}).get("value"), f"resolve:{m.get('decision')}:{m.get('field_key')}"
        # The app says the box asks the opposite ("under 18?" of "18 or
        # older"): Job Catcher writes the opposite, as the page does.
        if m.get("transform") == "negate" and isinstance(val, bool):
            val, how = (not val), how + ":negate"
    if got == "none":
        bx = next((x for x in (await call(client, "/v1/answers/answer-once", {"boxes": [box]})).get("boxes") or [] if x.get("box") == "q"), {})
        if bx.get("decision") in {"fill", "card"}:
            got, val, how = bx["decision"], bx.get("value"), f"once:{bx.get('why')}"
    out.update({"got": got, "value": val, "how": how})
    carried_right = got != "none" and same_value(value, val)
    own = got != "none" and not carried_right and how.startswith("resolve:") and same_value(str(val), list(PROFILE_SAYS.values()))
    if pair["same"] and own:
        # B was filled with who the account is (its own state, its own country):
        # right for the person, and not the made-up answer A taught. Not a
        # carry of A, and not a wrong value.
        out["outcome"] = "own_profile"
    elif pair["same"]:
        out["outcome"] = ("fill" if got == "fill" else "card") if carried_right else ("wrong_value" if got != "none" else "missed")
    elif own or (how.endswith(":negate") and not carried_right):
        # The account's own profile, or the opposite question answered with
        # the opposite (right, and not a carry of A's value).
        out["outcome"] = "clean"  # B filled from the account's own profile, not with A's answer
    else:
        out["outcome"] = "clean" if got == "none" else ("wrong_fill" if got == "fill" else "wrong_card")
    return out


async def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--pairs", required=True, action="append", help="a pairs file; give it again to add more")
    p.add_argument("--out", default="")
    p.add_argument("--limit", type=int, default=0)
    args = p.parse_args()
    pairs = [json.loads(line) for f in args.pairs for line in (START / f).read_text(encoding="utf-8").splitlines() if line.strip()]
    if args.limit:
        pairs = pairs[: args.limit]

    async def no_ai(*a, **k):
        raise AssertionError("the pairs track never calls AI")

    ai_boost.ask = no_ai
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    t0 = time.time()
    rows = []
    async with maker() as db:
        current = {}

        async def _db():
            yield db

        app.dependency_overrides[get_db] = _db
        app.dependency_overrides[get_current_user] = lambda: current["user"]
        app.dependency_overrides[get_user_or_pass] = lambda: current["user"]
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://carry") as client:
            for n, pair in enumerate(pairs):
                current["user"] = await create_user(db, email=f"pair{n}@carry.invalid", name="Alex Pairs")
                await db.commit()
                for key, value in PROFILE.items():
                    profile_api._limiter.reset()
                    r = await client.put(f"/v1/profile/fields/{key}", json={"value": value})
                    if r.status_code != 200:
                        raise SystemExit(f"ABORT: the made-up profile was refused ({key}: {r.status_code} {r.text[:120]})")
                once_api._limiter.reset()
                once_svc._PAST_CACHE.clear()
                once_svc._PAST_BYTES[0] = 0
                try:
                    rows.append(await play(client, pair, n))
                except NotOk as exc:
                    # T003: a refused call is never scored as a miss.
                    raise SystemExit(f"ABORT at pair {pair['id']}: {exc}") from exc
                except Exception as exc:  # noqa: BLE001 — one bad pair never stops the track
                    await db.rollback()
                    rows.append({"id": pair["id"], "same": pair["same"], "outcome": "error", "detail": f"{type(exc).__name__}: {exc}"[:200], "a": pair["a"]["text"], "b": pair["b"]["text"]})
    pos = [r for r in rows if r["same"]]
    neg = [r for r in rows if not r["same"]]
    count = lambda rs, *names: sum(1 for r in rs if r["outcome"] in names)  # noqa: E731
    carried = count(pos, "fill", "card")
    wrong = count(neg, "wrong_fill", "wrong_card") + count(pos, "wrong_value")
    summary = {
        "pairs": len(rows),
        "same": len(pos),
        "carried": carried,
        "filled": count(pos, "fill"),
        "cards": count(pos, "card"),
        "missed": count(pos, "missed"),
        "wrong_value": count(pos, "wrong_value"),
        "own_profile": count(pos, "own_profile"),
        "not_same": len(neg),
        "wrong_fill": count(neg, "wrong_fill"),
        "wrong_card": count(neg, "wrong_card"),
        "wrong": wrong,
        "errors": count(rows, "error", "teach_failed"),
        "carry_pct": round(1000 * carried / len(pos)) / 10 if pos else None,
        "carry_range": wilson(carried, len(pos)),
        "seconds": round(time.time() - t0, 1),
    }
    by_cat: dict[str, dict] = {}
    for r in pos:
        c = by_cat.setdefault(r.get("category") or "?", {"same": 0, "carried": 0})
        c["same"] += 1
        c["carried"] += r["outcome"] in {"fill", "card"}
    summary["by_category"] = {k: {**v, "pct": round(1000 * v["carried"] / v["same"]) / 10} for k, v in sorted(by_cat.items())}
    if args.out:
        (START / args.out).parent.mkdir(parents=True, exist_ok=True)
        (START / args.out).write_text(json.dumps({"summary": summary, "rows": rows}, indent=1), encoding="utf-8")
    print(
        f"CARRY pairs: {summary['carry_pct']}% (95% range {summary['carry_range'][0]}–{summary['carry_range'][1]}%) of {len(pos)} same-meaning pairs carried "
        f"(filled {summary['filled']}, cards {summary['cards']}, missed {summary['missed']}, own profile {summary['own_profile']}, wrong value {summary['wrong_value']}) · "
        f"WRONG {wrong} of {len(neg)} not-the-same pairs (fills {summary['wrong_fill']}, cards {summary['wrong_card']}) · "
        f"errors {summary['errors']} · {summary['seconds']} s"
    )


if __name__ == "__main__":
    asyncio.run(main())
