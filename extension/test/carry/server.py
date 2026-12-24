"""The carry scoreboard's own backend (spec 091). LOCAL ONLY.

The REAL app (backend/app, every route and rule as it ships) on a throwaway
SQLite file, with one made-up, normal (non-admin) account set up the way a
long-time user's is: old profile rows from before spec 088, moved to the
profile store by the import's own ``apply`` (what ``migrate.apply_pending``
runs at server start), then edited in the app. Nothing here can reach a real
database or a real AI: the settings are fixed below before the app is
imported, and the server refuses to start on anything but SQLite.

    python extension/test/carry/server.py --port 8091 --db <folder>

Sign-in is a stand-in for Supabase (``/auth/v1/token``): the made-up
account's e-mail and password from ``alex.json`` get a token this server
alone accepts. ``/__carry/state`` shows what the account's profile store
holds (the made-up answers only), for the scoreboard's "why was it missed".
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parents[2] / "backend"
ALEX = json.loads((HERE / "alex.json").read_text(encoding="utf-8"))
TOKEN = "carry-local-token"


def _args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--port", type=int, default=8091)
    p.add_argument("--db", default="", help="folder for the throwaway database")
    return p.parse_args()


ARGS = _args()
DB_DIR = Path(ARGS.db or tempfile.mkdtemp(prefix="je-carry-db-"))
DB_DIR.mkdir(parents=True, exist_ok=True)
DB_FILE = DB_DIR / "carry.sqlite"
if DB_FILE.exists():
    DB_FILE.unlink()

# Before any app import: never a real database, key or address (a backend/.env
# on the machine is ignored: the environment wins, and we don't run from there).
os.chdir(tempfile.mkdtemp(prefix="je-carry-cwd-"))
os.environ.update(
    {
        "DATABASE_URL": f"sqlite+aiosqlite:///{DB_FILE.as_posix()}",
        "SUPABASE_URL": f"http://127.0.0.1:{ARGS.port}",
        "SUPABASE_JWT_SECRET": "",
        "NVIDIA_API_KEY": "",
        "ADZUNA_APP_ID": "",
        "ADZUNA_APP_KEY": "",
        "JSEARCH_API_KEY": "",
        "MAIL_ENC_KEY": "",
        "GITHUB_TOKEN": "",
        "MCP_PUBLIC_URL": "",
        "ADMIN_EMAIL": "owner@carry.invalid",
        "ALLOWED_ORIGINS": "http://localhost:5173",
        "DEBUG": "false",
    }
)
sys.path.insert(0, str(BACKEND))

# No background jobs: nothing here should run on a clock (model checks,
# posting checks, résumé reading).
from apscheduler.schedulers.asyncio import AsyncIOScheduler  # noqa: E402

AsyncIOScheduler.start = lambda self, *a, **k: None  # type: ignore[method-assign]
AsyncIOScheduler.shutdown = lambda self, *a, **k: None  # type: ignore[method-assign]

from fastapi import Request  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.config import settings  # noqa: E402

assert settings.database_url.startswith("sqlite"), "ABORT: the carry server only runs on SQLite"
assert not settings.nvidia_api_key, "ABORT: the carry server never holds an AI key"

from app.database import AsyncSessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.middleware import auth  # noqa: E402
from app.models import Base  # noqa: E402
from app.models.application_profile import ApplicationProfile  # noqa: E402
from app.models.custom_answer import CustomAnswer  # noqa: E402
from app.models.resume import Resume  # noqa: E402
from app.models.user import User  # noqa: E402
from app.profile import migrate  # noqa: E402
from app.services.users import create_user  # noqa: E402


async def _decode(token: str) -> dict:
    if token != TOKEN:
        raise auth._unauthorized("Invalid or expired token")
    return {"email": ALEX["email"], "aud": "authenticated"}


auth._decode_token = _decode


def _pdf(lines: list[str]) -> bytes:
    """A small, valid one-page text PDF (the made-up résumé's file)."""
    esc = lambda s: s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")  # noqa: E731
    text = "BT /F1 10 Tf 50 760 Td 13 TL " + " ".join(f"({esc(line)}) Tj T*" for line in lines) + " ET"
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(text.encode("latin-1")), text.encode("latin-1")),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for n, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % n + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for off in offsets:
        out += b"%010d 00000 n \n" % off
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return bytes(out)


def _resume_text() -> list[str]:
    r = ALEX["resume"]
    lines = [ALEX["name"], f"Portland, OR | {ALEX['email']} | (503) 555-0142", "", "EXPERIENCE"]
    for w in r["work"]:
        end = "present" if w["current"] else f"{w['end_month']}/{w['end_year']}"
        lines += [f"{w['title']} - {w['company']}, {w['location']} ({w['start_month']}/{w['start_year']} - {end})", f"- {w['description']}", ""]
    lines.append("EDUCATION")
    for e in r["education"]:
        lines.append(f"{e['degree']}, {e['field_of_study']} - {e['school']} ({e['start_year']} - {e['end_year']})")
    lines += ["", "SKILLS", ", ".join(r["skills"])]
    return lines


async def seed() -> dict:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with AsyncSessionLocal() as db:
        user = await create_user(db, email=ALEX["email"], name=ALEX["name"], admin_email=settings.admin_email)
        user.profile_store_since = None  # an account from before spec 088
        old = {k: v for k, v in ALEX["before_088"].items() if not k.startswith("_")}
        db.add(ApplicationProfile(user_id=user.id, **old))
        for row in ALEX.get("answers_before_088", {}).get("rows", []):
            db.add(CustomAnswer(user_id=user.id, **{k: v for k, v in row.items() if k != "meaning"}))
        lines = _resume_text()
        pdf = _pdf(lines)
        r = ALEX["resume"]
        db.add(
            Resume(
                user_id=user.id,
                filename=r["filename"],
                mime_type="application/pdf",
                file_size_bytes=len(pdf),
                extracted_text="\n".join(lines),
                file_data=pdf,
                is_active=True,
                parsed_history={"work": r["work"], "education": r["education"], "skills": r["skills"]},
                parsed_history_at=datetime.now(UTC),
            )
        )
        await db.commit()
    # The move every pre-088 account got at server start (spec 088).
    moved = await migrate.apply_pending()
    async with AsyncSessionLocal() as db:
        user = await db.scalar(select(User).where(User.email == ALEX["email"]))
        assert user is not None and user.profile_store_since is not None, "the import did not move the account"
        assert user.role == "user", "the carry account must be a normal one"
        return {"user": str(user.id), "moved_runs": len(moved)}


@app.post("/auth/v1/token")
async def carry_token(request: Request) -> JSONResponse:
    body = await request.json()
    grant = request.query_params.get("grant_type")
    ok = (grant == "password" and body.get("email") == ALEX["email"] and body.get("password") == ALEX["password"]) or (
        grant == "refresh_token" and body.get("refresh_token") == "carry-local-refresh"
    )
    if not ok:
        return JSONResponse({"error_description": "Invalid login credentials"}, status_code=400)
    return JSONResponse(
        {
            "access_token": TOKEN,
            "refresh_token": "carry-local-refresh",
            "token_type": "bearer",
            "expires_in": 86400,
            "expires_at": int(datetime.now(UTC).timestamp()) + 86400,
            "user": {"email": ALEX["email"]},
        }
    )


@app.get("/__carry/state")
async def carry_state() -> dict:
    """What the made-up account's profile store holds now (answers + wordings)."""
    from app.profile.models import ProfileAnswer, ProfileWording

    async with AsyncSessionLocal() as db:
        user = await db.scalar(select(User).where(User.email == ALEX["email"]))
        answers = list(await db.scalars(select(ProfileAnswer).where(ProfileAnswer.user_id == user.id)))
        wordings = list(await db.scalars(select(ProfileWording).where(ProfileWording.user_id == user.id)))
        return {
            "role": user.role,
            "profile_store_since": str(user.profile_store_since),
            "answers": [
                {
                    "field_key": a.field_key,
                    "scope": a.scope,
                    "value": a.value_text if a.value_text is not None else a.value,
                    "source": a.source,
                    "source_detail": a.source_detail,
                    "needs_look": a.needs_look,
                    "forgotten": a.forgotten_at is not None,
                }
                for a in answers
            ],
            "wordings": [
                {"field_key": w.field_key, "original": w.original, "linked_by": w.linked_by, "sites_seen": w.sites_seen, "times_seen": w.times_seen}
                for w in wordings
            ],
        }


@app.get("/__carry/recordings")
async def carry_recordings() -> list[dict]:
    """Pages saved by Job Catcher's own "Save this page for testing" during the
    run (personal details already taken out by the extension), for the
    recorded track. The runner writes them to the private folder."""
    import base64

    from sqlalchemy.orm import undefer

    from app.models.page_recording import PageRecording

    async with AsyncSessionLocal() as db:
        rows = list(await db.scalars(select(PageRecording).options(undefer(PageRecording.data)).order_by(PageRecording.created_at)))
        return [{"name": f"{n:02d}-{r.place}", "place": r.place, "gz_b64": base64.b64encode(r.data).decode()} for n, r in enumerate(rows)]


if __name__ == "__main__":
    import asyncio

    import uvicorn

    info = asyncio.run(seed())
    print(json.dumps({"carry_server": "ready", "port": ARGS.port, "db": str(DB_FILE), **info}), flush=True)
    uvicorn.run(app, host="127.0.0.1", port=ARGS.port, log_level="warning")
