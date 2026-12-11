"""Forward your job emails (spec 070): the endpoints.

POST /v1/email/inbound (the mail service's call) is off (404) without
INBOUND_DOMAIN + INBOUND_SECRET, refuses a missing or wrong secret (401) and
a too-big email (413), finds the user by the token in the recipient, and runs
the same classify → match → store path as an IMAP-found email. Invented
emails only.
"""

import base64
import hashlib
import hmac
import json
import time
from datetime import datetime

import httpx
import pytest
from sqlalchemy import func, select

from app.config import settings
from app.models.detected_event import STATUS_PENDING, DetectedEvent
from app.models.email_forward import EmailForward
from app.models.job_listing import JobListing
from app.models.pipeline_stage import PipelineStage
from app.services import email_forward as fwd
from app.services.email_imap import _parse_message
from app.services.email_scan import detect_events
from app.services.users import create_user
from tests.services.test_email_scan import _make_account, _make_saved_job

DOMAIN = "in.example.test"
SECRET = "test-inbound-secret-4f9a2c7e"
AUTH = {"X-Inbound-Secret": SECRET, "Content-Type": "message/rfc822"}

REJECTION = (
    "Hi Sam,\r\n\r\nThank you for applying for the Backend Engineer role at Acme "
    "Corp. Unfortunately we have decided to move forward with other "
    "candidates.\r\n\r\nThe Acme Corp Talent Team"
)
ORIGINAL = (
    "From: Acme Corp Careers <careers@acmecorp.example>\r\n"
    "To: Sam Rivera <sam.rivera@mailbox.example>\r\n"
    "Subject: Update on your application to Acme Corp\r\n"
    "Date: Mon, 01 Dec 2026 09:14:00 +0000\r\n"
    "Message-ID: <rej-1@acmecorp.example>\r\n"
    "Content-Type: text/plain; charset=utf-8\r\n\r\n" + REJECTION
)


def _forwarded(to: str, message_id: str = "<fwd-1@mailbox.example>") -> bytes:
    """The rejection above, forwarded by hand from Gmail."""
    return (
        "From: Sam Rivera <sam.rivera@mailbox.example>\r\n"
        f"To: {to}\r\n"
        "Subject: Fwd: Update on your application to Acme Corp\r\n"
        "Date: Wed, 10 Dec 2026 15:02:00 +0000\r\n"
        f"Message-ID: {message_id}\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n\r\n"
        "---------- Forwarded message ---------\r\n"
        "From: Acme Corp Careers <careers@acmecorp.example>\r\n"
        "Date: Mon, Dec 1, 2026 at 9:14 AM\r\n"
        "Subject: Update on your application to Acme Corp\r\n"
        "To: <sam.rivera@mailbox.example>\r\n\r\n\r\n" + REJECTION
    ).encode()


@pytest.fixture
def forwarding_on(monkeypatch):
    monkeypatch.setattr(settings, "inbound_domain", DOMAIN)
    monkeypatch.setattr(settings, "inbound_secret", SECRET)


async def _address(client) -> str:
    r = await client.post("/v1/email/forward")
    assert r.status_code == 200, r.text
    return r.json()["address"]


async def _applied_job(db, user, company="Acme Corp", title="Backend Engineer"):
    stage = await db.scalar(
        select(PipelineStage).where(
            PipelineStage.user_id == user.id, PipelineStage.name == "Applied"
        )
    )
    return await _make_saved_job(db, user, company, title, stage_id=stage.id), stage


@pytest.mark.asyncio
class TestOff:
    async def test_everything_is_404_and_the_choice_is_hidden(self, client):
        r = await client.post(
            "/v1/email/inbound", content=_forwarded("x@y.example"), headers=AUTH
        )
        assert r.status_code == 404
        assert (await client.get("/v1/email/forward")).status_code == 404
        assert (await client.post("/v1/email/forward")).status_code == 404
        providers = (await client.get("/v1/email/providers")).json()
        assert "forward" not in {p["provider"] for p in providers}

    async def test_half_set_up_is_still_off(self, client, monkeypatch):
        monkeypatch.setattr(settings, "inbound_domain", DOMAIN)
        monkeypatch.setattr(settings, "inbound_secret", "")
        assert (await client.get("/v1/email/forward")).status_code == 404


@pytest.mark.asyncio
@pytest.mark.usefixtures("forwarding_on")
class TestAddress:
    async def test_the_choice_comes_first_when_on(self, client):
        providers = (await client.get("/v1/email/providers")).json()
        assert providers[0]["provider"] == "forward"
        assert providers[0]["connect_method"] == "forward_address"
        outlook = next(p for p in providers if p["provider"] == "outlook")
        assert "Forward your job emails" in outlook["note"]

    async def test_made_once_then_kept(self, client, test_user, db_session):
        first = (await client.get("/v1/email/forward")).json()
        assert first["enabled"] and first["address"] is None
        addr = await _address(client)
        assert addr.startswith("jobs-") and addr.endswith(f"@{DOMAIN}")
        assert await _address(client) == addr
        token = fwd.token_from_address(addr)
        # Never the user id, never guessable from it.
        assert token and token not in str(test_user.id).replace("-", "")

    async def test_rotate_replaces_and_the_old_address_stops(self, client):
        old = await _address(client)
        new = (await client.post("/v1/email/forward/rotate")).json()["address"]
        assert new != old
        r = await client.post(
            "/v1/email/inbound", content=_forwarded(old), headers=AUTH
        )
        assert r.status_code == 404 and r.json()["detail"] == "Unknown address"


@pytest.mark.asyncio
@pytest.mark.usefixtures("forwarding_on")
class TestInboundAuth:
    async def test_no_secret_is_401(self, anon_client):
        r = await anon_client.post(
            "/v1/email/inbound",
            content=_forwarded(f"jobs-abcde12345@{DOMAIN}"),
            headers={"Content-Type": "message/rfc822"},
        )
        assert r.status_code == 401

    async def test_wrong_secret_is_401(self, anon_client):
        r = await anon_client.post(
            "/v1/email/inbound",
            content=_forwarded(f"jobs-abcde12345@{DOMAIN}"),
            headers={**AUTH, "X-Inbound-Secret": "guess"},
        )
        assert r.status_code == 401

    async def test_unknown_address_is_404(self, anon_client):
        r = await anon_client.post(
            "/v1/email/inbound",
            content=_forwarded(f"jobs-zzzzzzzzzz@{DOMAIN}"),
            headers=AUTH,
        )
        assert r.status_code == 404

    async def test_too_big_is_413(self, anon_client, monkeypatch):
        monkeypatch.setattr(fwd, "MAX_INBOUND_BYTES", 2_000)
        big = _forwarded(f"jobs-abcde12345@{DOMAIN}") + b"x" * 3_000
        r = await anon_client.post("/v1/email/inbound", content=big, headers=AUTH)
        assert r.status_code == 413

    async def test_not_an_email_is_400(self, client, anon_client):
        addr = await _address(client)
        r = await anon_client.post(
            "/v1/email/inbound",
            content=b"\x89PNG\r\n\x1a\n\x00",
            headers={**AUTH, "X-Envelope-To": addr},
        )
        assert r.status_code == 400
        # To no one: refused as an unknown address before it's read at all.
        r = await anon_client.post(
            "/v1/email/inbound", content=b"\x89PNG\r\n\x1a\n\x00", headers=AUTH
        )
        assert r.status_code == 404


@pytest.mark.asyncio
@pytest.mark.usefixtures("forwarding_on")
class TestInbound:
    async def test_found_by_token_and_last_received_shown(
        self, client, anon_client, db_session, test_user
    ):
        await _applied_job(db_session, test_user)
        addr = await _address(client)
        r = await anon_client.post(
            "/v1/email/inbound",
            content=_forwarded(addr),
            # The Worker names the envelope recipient; the To: may be the user.
            headers={**AUTH, "X-Envelope-To": addr},
        )
        assert r.status_code == 200, r.text
        assert r.json()["result"] == "update"
        info = (await client.get("/v1/email/forward")).json()
        assert info["last_received_at"] and info["received_count"] == 1
        assert info["last_result"] == "update"

    async def test_forwarded_rejection_is_the_same_update_as_imap(
        self, client, anon_client, db_session, test_user
    ):
        job, applied = await _applied_job(db_session, test_user)
        # An inbox connected too, auto-move off: both paths stay pending.
        acct = await _make_account(db_session, test_user)
        acct.auto_move = False
        await db_session.commit()
        addr = await _address(client)

        r = await anon_client.post(
            "/v1/email/inbound", content=_forwarded(addr), headers=AUTH
        )
        assert r.status_code == 200 and r.json()["stored"] == 1

        imap = (
            await detect_events(
                db_session, acct, [_parse_message("555", ORIGINAL.encode())]
            )
        ).created[0]
        got = await db_session.scalar(
            select(DetectedEvent).where(DetectedEvent.email_forward_id.is_not(None))
        )
        same = (
            "event_type",
            "target_stage",
            "saved_job_id",
            "status",
            "match_evidence",
            "from_addr",
            "subject",
            "previous_stage_id",
        )
        assert {k: getattr(got, k) for k in same} == {k: getattr(imap, k) for k in same}
        assert got.event_type == "rejected" and got.saved_job_id == job.id
        assert got.status == STATUS_PENDING and got.previous_stage_id == applied.id
        # The original's date, not the forward's (SQLite drops the zone).
        assert got.email_date.replace(tzinfo=None) == datetime(2026, 12, 1, 9, 14)
        # Found by forwarding: no inbox, folder or UID of its own.
        assert got.email_account_id is None and got.folder == "FORWARDED"
        assert got.uidvalidity is None and got.source == "forward"

    async def test_dedupe(self, client, anon_client, db_session, test_user):
        await _applied_job(db_session, test_user)
        addr = await _address(client)
        first = await anon_client.post(
            "/v1/email/inbound", content=_forwarded(addr), headers=AUTH
        )
        # Forwarded again by hand: a new Message-ID, the same email inside.
        again = await anon_client.post(
            "/v1/email/inbound",
            content=_forwarded(addr, message_id="<fwd-2@mailbox.example>"),
            headers=AUTH,
        )
        assert first.json()["result"] == "update"
        assert again.json()["result"] == "duplicate"
        count = await db_session.scalar(select(func.count()).select_from(DetectedEvent))
        assert count == 1

    async def test_a_rule_resend_is_deduped_by_message_id(
        self, client, anon_client, db_session, test_user
    ):
        await _applied_job(db_session, test_user)
        addr = await _address(client)
        for _ in range(2):
            r = await anon_client.post(
                "/v1/email/inbound",
                content=ORIGINAL.encode(),
                headers={**AUTH, "X-Envelope-To": addr},
            )
            assert r.status_code == 200
        assert r.json()["result"] == "duplicate"

    async def test_forwarded_group_in_the_inbox(
        self, client, anon_client, db_session, test_user
    ):
        await _applied_job(db_session, test_user)
        addr = await _address(client)
        await anon_client.post(
            "/v1/email/inbound", content=_forwarded(addr), headers=AUTH
        )
        data = (await client.get("/v1/email/updates?group=scan")).json()
        group = next(g for g in data["groups"] if g["kind"] == "forwarded")
        assert group["key"] == "forwarded" and group["scan"] is None
        ev = group["events"][0]
        assert ev["source"] == "forward" and ev["created_at"]
        # Not kept, so it can't be opened in the app: a plain answer.
        r = await client.get(f"/v1/email/events/{ev['id']}/message")
        assert r.status_code == 404 and "forward" in r.json()["detail"]

    async def test_confirmation_code_is_shown(self, client, anon_client):
        addr = await _address(client)
        raw = (
            "From: Gmail Team <forwarding-noreply@google.com>\r\n"
            f"To: {addr}\r\n"
            "Subject: (#912345678) Gmail Forwarding Confirmation - Receive Mail "
            "from sam.rivera@mailbox.example\r\n"
            "Content-Type: text/plain\r\n\r\n"
            "Confirmation code: 912345678\r\n\r\n"
            "https://mail-settings.google.com/mail/vf-invented-link\r\n"
        ).encode()
        r = await anon_client.post("/v1/email/inbound", content=raw, headers=AUTH)
        assert r.json()["result"] == "confirmation"
        info = (await client.get("/v1/email/forward")).json()
        assert info["confirm_code"] == "912345678"
        assert info["confirm_link"].startswith("https://mail-settings.google.com/")

    async def test_image_only_email_is_received_not_stored(
        self, client, anon_client, db_session
    ):
        addr = await _address(client)
        raw = (
            f"From: Sam <sam.rivera@mailbox.example>\r\nTo: {addr}\r\n"
            "Subject: \r\nContent-Type: image/png\r\n"
            "Content-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n"
        ).encode()
        r = await anon_client.post("/v1/email/inbound", content=raw, headers=AUTH)
        assert r.status_code == 200 and r.json()["result"] == "no_text"
        assert (
            await db_session.scalar(select(func.count()).select_from(DetectedEvent))
            == 0
        )

    async def test_postmark_style_json(
        self, client, anon_client, db_session, test_user
    ):
        await _applied_job(db_session, test_user)
        addr = await _address(client)
        r = await anon_client.post(
            "/v1/email/inbound",
            json={"RawEmail": _forwarded(addr).decode(), "OriginalRecipient": addr},
            headers={"Authorization": f"Bearer {SECRET}"},
        )
        assert r.status_code == 200 and r.json()["result"] == "update"

    async def test_mailgun_form(self, client, anon_client, db_session, test_user):
        await _applied_job(db_session, test_user)
        addr = await _address(client)
        ts = str(int(time.time()))
        sig = hmac.new(SECRET.encode(), f"{ts}tok".encode(), hashlib.sha256)
        r = await anon_client.post(
            "/v1/email/inbound",
            data={
                "recipient": addr,
                "body-mime": _forwarded(addr).decode(),
                "timestamp": ts,
                "token": "tok",
                "signature": sig.hexdigest(),
            },
            files={"attachment-1": ("cv.pdf", b"%PDF-1.4 invented", "application/pdf")},
        )
        assert r.status_code == 200, r.text
        assert r.json()["result"] == "update"

    async def test_token_lookup_picks_the_right_user(
        self, client, anon_client, db_session, test_user
    ):
        # Another user's address: their email never lands on this user.
        other = await create_user(db_session, email="other@test.dev", name="Other")
        theirs = await fwd.get_or_create(db_session, other.id)
        await db_session.commit()
        await _applied_job(db_session, test_user)
        mine = await _address(client)
        r = await anon_client.post(
            "/v1/email/inbound",
            content=_forwarded(fwd.address_of(theirs.token)),
            headers=AUTH,
        )
        assert r.status_code == 200
        row = await db_session.scalar(select(DetectedEvent))
        assert row.user_id == other.id and row.email_forward_id == theirs.id
        assert fwd.token_from_address(mine) != theirs.token
        assert (
            await db_session.scalar(select(func.count()).select_from(EmailForward)) == 2
        )


WHSEC = "whsec_" + base64.b64encode(b"invented-resend-signing-key-0001").decode()


def _svix(body: bytes, ts: int | None = None, msg_id: str = "msg_1") -> dict:
    ts = int(time.time()) if ts is None else ts
    key = base64.b64decode(WHSEC.removeprefix("whsec_"))
    sig = hmac.new(key, f"{msg_id}.{ts}.".encode() + body, hashlib.sha256).digest()
    return {
        "svix-id": msg_id,
        "svix-timestamp": str(ts),
        "svix-signature": f"v1,{base64.b64encode(sig).decode()}",
        "Content-Type": "application/json",
    }


@pytest.mark.asyncio
class TestResend:
    """Resend Receiving: the $0 option with no domain of your own."""

    @pytest.fixture(autouse=True)
    def resend_on(self, monkeypatch):
        monkeypatch.setattr(settings, "inbound_domain", "k3x9.resend.app")
        monkeypatch.setattr(settings, "inbound_secret", WHSEC)
        monkeypatch.setattr(settings, "resend_api_key", "re_invented")

    def _resend(self, monkeypatch, raw: bytes, seen: list):
        def handler(req: httpx.Request) -> httpx.Response:
            seen.append(str(req.url))
            if req.url.path.startswith("/emails/receiving/"):
                assert req.headers["authorization"] == "Bearer re_invented"
                return httpx.Response(
                    200,
                    json={
                        "id": "em_1",
                        "to": ["x@y.example"],
                        "raw": {"download_url": "https://cdn.example.test/raw/em_1"},
                    },
                )
            return httpx.Response(200, content=raw)

        real = httpx.AsyncClient
        monkeypatch.setattr(
            fwd.httpx,
            "AsyncClient",
            lambda **kw: real(transport=httpx.MockTransport(handler)),
        )

    async def test_signed_webhook_fetches_and_stores(
        self, client, anon_client, db_session, test_user, monkeypatch
    ):
        await _applied_job(db_session, test_user)
        addr = await _address(client)
        assert addr.endswith("@k3x9.resend.app")
        seen: list = []
        self._resend(monkeypatch, _forwarded(addr), seen)
        body = json.dumps(
            {"type": "email.received", "data": {"email_id": "em_1", "to": [addr]}}
        ).encode()
        r = await anon_client.post(
            "/v1/email/inbound", content=body, headers=_svix(body)
        )
        assert r.status_code == 200, r.text
        assert r.json()["result"] == "update"
        assert seen == [
            "https://api.resend.com/emails/receiving/em_1",
            "https://cdn.example.test/raw/em_1",
        ]

    async def test_bad_or_old_signature_is_401(self, anon_client):
        body = b'{"type": "email.received", "data": {"email_id": "em_1"}}'
        bad = {**_svix(body), "svix-signature": "v1,AAAA"}
        r = await anon_client.post("/v1/email/inbound", content=body, headers=bad)
        assert r.status_code == 401
        old = _svix(body, ts=int(time.time()) - 3600)
        r = await anon_client.post("/v1/email/inbound", content=body, headers=old)
        assert r.status_code == 401

    async def test_other_events_and_unknown_addresses_are_not_retried(
        self, anon_client, monkeypatch
    ):
        body = b'{"type": "email.sent", "data": {}}'
        r = await anon_client.post(
            "/v1/email/inbound", content=body, headers=_svix(body)
        )
        assert r.status_code == 200 and r.json()["result"] == "ignored"
        self._resend(monkeypatch, _forwarded("jobs-zzzzzzzzzz@k3x9.resend.app"), [])
        body = json.dumps(
            {"type": "email.received", "data": {"email_id": "em_1"}}
        ).encode()
        r = await anon_client.post(
            "/v1/email/inbound", content=body, headers=_svix(body)
        )
        assert r.status_code == 200 and r.json()["result"] == "unknown_address"


@pytest.mark.asyncio
@pytest.mark.usefixtures("forwarding_on")
class TestReviewBlockers:
    async def test_forwarded_mail_never_moves_a_job(
        self, client, anon_client, db_session, test_user
    ):
        # Anyone with the address can forge the "original" inside a forward:
        # even sure evidence and IMAP auto-move on, it waits for the user.
        job, applied = await _applied_job(db_session, test_user)
        listing = await db_session.get(JobListing, job.job_listing_id)
        listing.apply_url = "https://jobs.acmecorp.example/postings/4471"
        acct = await _make_account(db_session, test_user)
        acct.auto_move = True
        await db_session.commit()
        addr = await _address(client)
        forged = _forwarded(addr).replace(
            b"candidates.",
            b"candidates.\r\n\r\nhttps://jobs.acmecorp.example/postings/4471",
        )
        r = await anon_client.post("/v1/email/inbound", content=forged, headers=AUTH)
        assert r.status_code == 200 and r.json()["result"] == "update"
        row = await db_session.scalar(
            select(DetectedEvent).where(DetectedEvent.saved_job_id == job.id)
        )
        assert row.status == STATUS_PENDING and row.match_evidence == "job_url"
        await db_session.refresh(job)
        assert job.pipeline_stage_id == applied.id
        # Nor does a later IMAP check's auto-move pick it up.
        from app.services import email_review

        assert await email_review.auto_apply(db_session, test_user.id, [row]) == []
        assert row.status == STATUS_PENDING

    async def test_the_forward_has_no_auto_move_switch(self, client):
        await _address(client)
        assert "auto_move" not in (await client.get("/v1/email/forward")).json()
        r = await client.patch("/v1/email/forward", json={"auto_move": True})
        assert r.status_code == 405

    async def test_unknown_address_is_refused_before_the_body_is_read(
        self, anon_client, monkeypatch
    ):
        def boom(*a, **k):
            raise AssertionError("parsed the body of an email to no one")

        monkeypatch.setattr(fwd, "_parse_message", boom)
        big = _forwarded(f"jobs-zzzzzzzzzz@{DOMAIN}") + b"x" * 2_000_000
        r = await anon_client.post("/v1/email/inbound", content=big, headers=AUTH)
        assert r.status_code == 404
