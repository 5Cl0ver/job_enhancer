"""The morning summary (spec 046 E): signed links, web push encryption and
VAPID, the digest's words, settings, device ownership, sending at the
user's own time, and the unsubscribe / keep pages. No real push service or
email provider: fakes only."""

import json
import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
import pytest_asyncio
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from sqlalchemy import select

from app.api.v1 import notify as notify_api
from app.config import settings
from app.models.bots import SiteHealth
from app.models.notify import NotifyPrefs, PushSubscription
from app.models.resume_track import ResumeTrack
from app.models.saved_job import SavedJob
from app.models.scout import (
    DRIVER_BOT,
    PICKED,
    RUN_DONE,
    ScoutCapture,
    ScoutFinding,
    ScoutRun,
)
from app.services.notify import digest as words
from app.services.notify import service, tokens, webpush
from app.services.scout_rules.score import SCORE_VERSION
from tests.api.test_scout_tracks import _other_user

SECRET = "test-secret-for-signing-links-only"


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _raw_pub(key) -> bytes:
    return key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )


def _device_keys():
    """A fake browser: its key pair and auth secret, as it would send them."""
    priv = ec.generate_private_key(ec.SECP256R1())
    auth = b"0123456789abcdef"
    return priv, webpush.b64e(_raw_pub(priv)), webpush.b64e(auth)


def _decrypt(priv, auth_b64: str, body: bytes) -> bytes:
    """What the browser does with a note (RFC 8291), to check ours."""
    salt, idlen = body[:16], body[20]
    as_pub = body[21 : 21 + idlen]
    sealed = body[21 + idlen :]
    shared = priv.exchange(
        ec.ECDH(),
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_pub),
    )

    def hk(salt_, ikm, info, n):
        return HKDF(hashes.SHA256(), n, salt_, info).derive(ikm)

    ikm = hk(
        webpush.b64d(auth_b64),
        shared,
        b"WebPush: info\x00" + _raw_pub(priv) + as_pub,
        32,
    )
    cek = hk(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = hk(salt, ikm, b"Content-Encoding: nonce\x00", 12)
    plain = AESGCM(cek).decrypt(nonce, sealed, None)
    assert plain.endswith(b"\x02")
    return plain[:-1]


@pytest.fixture(autouse=True)
def _channels(monkeypatch):
    notify_api._limiter.reset()
    vapid = ec.generate_private_key(ec.SECP256R1())
    raw = vapid.private_numbers().private_value.to_bytes(32, "big")
    monkeypatch.setattr(settings, "notify_secret", SECRET)
    monkeypatch.setattr(settings, "vapid_private_key", webpush.b64e(raw))
    monkeypatch.setattr(settings, "vapid_public_key", webpush.b64e(_raw_pub(vapid)))
    monkeypatch.setattr(settings, "vapid_subject", "mailto:owner@example.com")
    monkeypatch.setattr(settings, "resend_api_key", "")
    monkeypatch.setattr(settings, "digest_from", "")
    monkeypatch.setattr(settings, "app_public_url", "https://app.example.com")
    monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://api.example.com")


@pytest_asyncio.fixture
async def finds(db_session, test_user):
    """A finished bot run with three new jobs (each with its page copy)."""
    track = ResumeTrack(id=uuid.uuid4(), user_id=test_user.id, name="IT Support")
    run = ScoutRun(
        id=uuid.uuid4(),
        user_id=test_user.id,
        track_id=track.id,
        criteria={"name": "IT near home", "min_fit": 6, "driver": DRIVER_BOT},
        playbook_version="bot-1",
        status=RUN_DONE,
        driver=DRIVER_BOT,
    )
    db_session.add_all([track, run])
    out = []
    for n, (title, fit) in enumerate(
        (("Help Desk Analyst", 9), ("IT Support <Tech>", 7), ("Desk Aide", 3))
    ):
        url = f"https://jobs.example.com/{n}"
        f = ScoutFinding(
            id=uuid.uuid4(),
            user_id=test_user.id,
            run_id=run.id,
            track_id=track.id,
            source="greenhouse",
            url=url,
            url_key=url,
            company="Quillfeather Labs",
            title=title,
            company_key="quillfeather labs",
            title_key=title.lower(),
            fit_score=fit,
            why_fit="Title matches Help Desk Analyst; Has 3 of 4 key skills: "
            "Windows; Pay is under your minimum",
            outcome=PICKED,
            # Scored under today's rules: Today doesn't score it again.
            score_version=SCORE_VERSION,
        )
        db_session.add(f)
        db_session.add(
            ScoutCapture(
                id=uuid.uuid4(),
                user_id=test_user.id,
                run_id=run.id,
                url_key=url,
                url=url,
                title=title,
                company="Quillfeather Labs",
                description="Support our office.",
            )
        )
        out.append(f)
    await db_session.commit()
    return out


# --------------------------------------------------------------------------- #
# Signed links (pure)
# --------------------------------------------------------------------------- #
def test_tokens_round_trip_and_refuse_changes():
    user, job = uuid.uuid4(), uuid.uuid4()
    t = tokens.make(SECRET, tokens.KEEP, user, job, now=1000)
    assert tokens.read(SECRET, t, tokens.KEEP, now=1001) == (user, job)
    with pytest.raises(tokens.BadToken):
        tokens.read(SECRET, t, tokens.UNSUBSCRIBE, now=1001)  # other purpose
    with pytest.raises(tokens.BadToken):
        tokens.read("another-secret", t, tokens.KEEP, now=1001)
    with pytest.raises(tokens.BadToken, match="expired"):
        tokens.read(SECRET, t, tokens.KEEP, now=1000 + tokens.TTL[tokens.KEEP] + 1)
    forged = t.replace(user.hex, uuid.uuid4().hex)
    with pytest.raises(tokens.BadToken):
        tokens.read(SECRET, forged, tokens.KEEP, now=1001)
    with pytest.raises(tokens.BadToken):
        tokens.read(SECRET, "garbage", tokens.KEEP)
    with pytest.raises(ValueError):
        tokens.make("", tokens.KEEP, user)


# --------------------------------------------------------------------------- #
# Web push (pure)
# --------------------------------------------------------------------------- #
def test_push_note_is_encrypted_for_the_device():
    priv, p256dh, auth = _device_keys()
    body = webpush.encrypt(p256dh, auth, b'{"title":"3 great jobs"}')
    assert int.from_bytes(body[16:20], "big") == webpush.RECORD_SIZE
    assert b"great" not in body
    assert _decrypt(priv, auth, body) == b'{"title":"3 great jobs"}'
    with pytest.raises(ValueError):
        webpush.encrypt("short", auth, b"x")


def test_vapid_header_is_signed_by_the_server_key():
    key = ec.generate_private_key(ec.SECP256R1())
    value = webpush.vapid_header(
        "https://fcm.googleapis.com/fcm/send/abc",
        key,
        "mailto:owner@example.com",
        now=100,
    )
    token = value.split("t=")[1].split(",")[0]
    head, claims, sig = token.split(".")
    payload = json.loads(webpush.b64d(claims))
    assert payload == {
        "aud": "https://fcm.googleapis.com",
        "exp": 100 + 12 * 3600,
        "sub": "mailto:owner@example.com",
    }
    raw = webpush.b64d(sig)
    der = encode_dss_signature(
        int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")
    )
    key.public_key().verify(
        der, f"{head}.{claims}".encode(), ec.ECDSA(hashes.SHA256())
    )  # raises when wrong
    assert value.endswith(f"k={webpush.b64e(_raw_pub(key))}")


def test_only_known_push_services():
    ok = (
        "https://fcm.googleapis.com/fcm/send/abc",
        "https://updates.push.services.mozilla.com/wpush/v2/abc",
        "https://wns2-par02p.notify.windows.com/w/?token=abc",
        "https://web.push.apple.com/abc",
        "https://api.push.apple.com/abc",
    )
    for url in ok:
        assert webpush.push_host_ok(url), url
    for url in (
        "https://push.apple.com/x",  # the suffix alone isn't a host
        "https://notify.windows.com.example.com/x",
        "https://example.com/fcm.googleapis.com",
        "http://fcm.googleapis.com/x",
        "https://10.0.0.1/x",
        "",
    ):
        assert not webpush.push_host_ok(url), url


@pytest.mark.asyncio
async def test_send_checks_the_host_again_and_never_follows_redirects():
    import httpx

    calls = []

    def handler(request):
        calls.append(str(request.url))
        return httpx.Response(302, headers={"location": "https://10.0.0.1/"})

    _, p256dh, auth = _device_keys()
    key = ec.generate_private_key(ec.SECP256R1())
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        # A stored row that isn't a push service is never posted to.
        with pytest.raises(webpush.Gone):
            await webpush.send(
                client,
                webpush.Device("https://10.0.0.1/x", p256dh, auth),
                {"title": "t"},
                key=key,
                subject="mailto:owner@example.com",
            )
        assert calls == []
        # A redirect from a push service is refused, not followed.
        with pytest.raises(RuntimeError, match="redirected"):
            await webpush.send(
                client,
                webpush.Device("https://fcm.googleapis.com/fcm/send/a", p256dh, auth),
                {"title": "t"},
                key=key,
                subject="mailto:owner@example.com",
            )
        assert calls == ["https://fcm.googleapis.com/fcm/send/a"]


# --------------------------------------------------------------------------- #
# The words (pure)
# --------------------------------------------------------------------------- #
def test_digest_words():
    top = words.TopJob(
        "1", "IT <Support>", "Orchard & Row", 9, "best", "lever", ("Title matches",)
    )
    d = words.Digest(
        new=14, great=3, filtered=6, needs_you=("Indeed wants you",), top=(top,)
    )
    assert words.headline(d) == "3 great jobs · 14 new · 1 thing needs you"
    assert words.headline(words.Digest()) == "Nothing new today"
    assert not words.Digest(filtered=4).has_news
    assert words.why_chips(
        "Title matches X; Pay is under your minimum; Posted today"
    ) == (
        "Title matches X",
        "Posted today",
    )
    page = words.html_body(
        d,
        app_url="https://app.example.com",
        keep_links={"1": "https://api.example.com/v1/notify/keep?t=a"},
        unsubscribe_url="https://api.example.com/v1/notify/unsubscribe?t=b",
    )
    assert "IT &lt;Support&gt;" in page and "<Support>" not in page
    # One verb everywhere (spec 066): Save, never Keep.
    assert ">Save</a>" in page and ">Keep</a>" not in page
    assert "Orchard &amp; Row" in page and "Stop these emails" in page
    note = words.push_note(d, "https://app.example.com/")
    assert note["url"] == "https://app.example.com/find/results?status=new"
    assert "IT <Support> at Orchard & Row (9/10)" in note["body"]


# --------------------------------------------------------------------------- #
# Settings and devices
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_prefs(client, monkeypatch):
    r = await client.get("/v1/notify/prefs")
    assert r.json() == {
        "time": "08:00",
        "tz": "UTC",
        "push_on": False,
        "email_on": False,
        "push_ready": True,
        "email_ready": False,
        "vapid_key": settings.vapid_public_key,
        "devices": 0,
    }
    r = await client.put(
        "/v1/notify/prefs",
        json={"time": "07:15", "tz": "America/Chicago", "push_on": True},
    )
    assert r.status_code == 200 and r.json()["time"] == "07:15"
    assert r.json()["push_on"] is True
    assert (
        await client.put("/v1/notify/prefs", json={"tz": "Mars/Base"})
    ).status_code == 422
    assert (
        await client.put("/v1/notify/prefs", json={"time": "25:00"})
    ).status_code == 422
    # Email isn't set up on this server: it can't be turned on.
    assert (
        await client.put("/v1/notify/prefs", json={"email_on": True})
    ).status_code == 422
    monkeypatch.setattr(settings, "vapid_private_key", "")
    assert (
        await client.put("/v1/notify/prefs", json={"push_on": True})
    ).status_code == 422


@pytest.mark.asyncio
async def test_devices_belong_to_their_owner(client, db_session, test_user):
    _, p256dh, auth = _device_keys()
    sub = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/one",
        "keys": {"p256dh": p256dh, "auth": auth},
        "label": "Chrome on Android",
    }
    assert (await client.post("/v1/notify/push/devices", json=sub)).status_code == 201
    # Again: the same device, not a second one.
    assert (await client.post("/v1/notify/push/devices", json=sub)).status_code == 201
    rows = list(await db_session.scalars(select(PushSubscription)))
    assert len(rows) == 1 and rows[0].user_id == test_user.id

    for endpoint in (
        "http://fcm.googleapis.com/x",
        "https://169.254.169.254/latest/meta-data",
        "https://localhost:8000/v1/admin",
        "https://fcm.googleapis.com.evil.example/x",
        "https://user@fcm.googleapis.com/x",
        "https://fcm.googleapis.com:8443/x",
    ):
        bad = {**sub, "endpoint": endpoint}
        r = await client.post("/v1/notify/push/devices", json=bad)
        assert r.status_code == 422, endpoint
    bad = {**sub, "keys": {"p256dh": "A" * 40, "auth": auth}}
    assert (await client.post("/v1/notify/push/devices", json=bad)).status_code == 422

    # Someone else can't remove it.
    other = await _other_user(db_session)
    await db_session.commit()
    assert not await service.remove_device(db_session, other.id, sub["endpoint"])
    assert (await db_session.scalar(select(PushSubscription))) is not None
    # The owner can.
    r = await client.post("/v1/notify/push/devices/remove", json=sub)
    assert r.status_code == 204
    db_session.expunge_all()
    assert (await db_session.scalar(select(PushSubscription))) is None


@pytest.mark.asyncio
async def test_today(client, db_session, test_user, finds):
    db_session.add(
        SiteHealth(
            id=uuid.uuid4(), user_id=test_user.id, site="indeed", status="needs_you"
        )
    )
    await db_session.commit()
    r = await client.get("/v1/notify/today")
    assert r.status_code == 200, r.text
    today = r.json()
    # The one count leaves the long shot (Desk Aide, 3) out (spec 082 FR-004).
    assert today["counts"] == {"new": 3, "great": 2, "filtered": 0, "to_review": 2}
    assert [j["title"] for j in today["top"]] == [
        "Help Desk Analyst",
        "IT Support <Tech>",
        "Desk Aide",
    ]
    assert today["top"][0]["why"] == [
        "Title matches Help Desk Analyst",
        "Has 3 of 4 key skills: Windows",
    ]
    # Enough to look at the job before keeping it (spec 050): every reason,
    # good and not, and the posting.
    assert today["top"][0]["url"] == "https://jobs.example.com/0"
    assert today["top"][0]["reasons"][-1] == {
        "text": "Pay is under your minimum",
        "plus": False,
    }
    assert today["needs_you"][0].startswith("Indeed wants you to confirm")
    assert today["headline"] == "2 great jobs · 3 new · 1 thing needs you"


# --------------------------------------------------------------------------- #
# Sending at the user's own time
# --------------------------------------------------------------------------- #
class FakeMail:
    def __init__(self):
        self.sent = []

    async def send(self, email):
        self.sent.append(email)


@pytest.mark.asyncio
async def test_send_due_once_a_day_at_their_time(db_session, test_user, finds):
    db_session.add(
        NotifyPrefs(
            user_id=test_user.id,
            digest_time="08:00",
            tz="America/Chicago",
            push_on=True,
            email_on=True,
        )
    )
    priv, p256dh, auth = _device_keys()
    db_session.add_all(
        [
            PushSubscription(
                id=uuid.uuid4(),
                user_id=test_user.id,
                endpoint="https://fcm.googleapis.com/fcm/send/ok",
                p256dh=p256dh,
                auth=auth,
            ),
            PushSubscription(
                id=uuid.uuid4(),
                user_id=test_user.id,
                endpoint="https://fcm.googleapis.com/fcm/send/gone",
                p256dh=p256dh,
                auth=auth,
            ),
        ]
    )
    await db_session.commit()
    mail, pushed = FakeMail(), []

    async def push(device, note):
        if device.endpoint.endswith("gone"):
            raise webpush.Gone()
        pushed.append(note)

    # 7:59 in Chicago: not yet.
    early = datetime(2026, 12, 1, 13, 59, tzinfo=UTC)
    assert await service.send_due(db_session, early, mail=mail, push=push) == 0
    assert mail.sent == [] and pushed == []

    at = datetime(2026, 12, 1, 14, 5, tzinfo=UTC)  # 8:05 in Chicago
    assert await service.send_due(db_session, at, mail=mail, push=push) == 1
    assert pushed[0]["title"] == "2 great jobs · 3 new"
    email = mail.sent[0]
    assert email.to == test_user.email and email.subject == "2 great jobs · 3 new"
    assert "IT Support &lt;Tech&gt;" in email.html
    assert email.headers["List-Unsubscribe-Post"] == "List-Unsubscribe=One-Click"
    assert "https://api.example.com/v1/notify/keep?t=" in email.text
    # The device that's gone is forgotten.
    ends = {s.endpoint for s in await db_session.scalars(select(PushSubscription))}
    assert ends == {"https://fcm.googleapis.com/fcm/send/ok"}
    p = await db_session.get(NotifyPrefs, test_user.id)
    assert p.last_sent_on == date(2026, 12, 1)

    # Later the same day: nothing more.
    later = at + timedelta(hours=3)
    assert await service.send_due(db_session, later, mail=mail, push=push) == 0
    assert len(mail.sent) == 1

    # The next morning with nothing new: a quiet day sends nothing.
    nxt = at + timedelta(days=1)
    assert await service.send_due(db_session, nxt, mail=mail, push=push) == 0
    assert len(mail.sent) == 1 and len(pushed) == 1


@pytest.mark.asyncio
async def test_a_second_server_never_sends_twice(engine, db_session, test_user, finds):
    """Two servers (or one after a restart) see the same summary due: only
    the one that claims it first sends."""
    from sqlalchemy import update
    from sqlalchemy.ext.asyncio import async_sessionmaker

    db_session.add(
        NotifyPrefs(user_id=test_user.id, digest_time="08:00", tz="UTC", email_on=True)
    )
    await db_session.commit()
    at = datetime(2026, 12, 1, 8, 5, tzinfo=UTC)
    # This server read the row as not sent yet...
    stale = await db_session.get(NotifyPrefs, test_user.id)
    assert service.is_due(stale, at)
    # ...then the other server claimed and sent it.
    other = async_sessionmaker(bind=engine, expire_on_commit=False)
    async with other() as db2:
        assert await service.claim(db2, test_user.id, date(2026, 12, 1)) is True
        assert await service.claim(db2, test_user.id, date(2026, 12, 1)) is False
    mail = FakeMail()
    assert await service.send_due(db_session, at, mail=mail) == 0
    assert mail.sent == []

    # A new day is claimable again.
    async with other() as db2:
        await db2.execute(
            update(NotifyPrefs)
            .where(NotifyPrefs.user_id == test_user.id)
            .values(last_sent_on=None)
        )
        await db2.commit()
    assert await service.send_due(db_session, at, mail=mail) == 1
    assert len(mail.sent) == 1


# --------------------------------------------------------------------------- #
# The email's links
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_unsubscribe_link(anon_client, db_session, test_user):
    db_session.add(NotifyPrefs(user_id=test_user.id, email_on=True, push_on=False))
    await db_session.commit()
    t = tokens.make(SECRET, tokens.UNSUBSCRIBE, test_user.id)

    # Opening the link changes nothing (mail scanners open links).
    r = await anon_client.get(f"/v1/notify/unsubscribe?t={t}")
    assert r.status_code == 200 and "Stop the emails" in r.text
    db_session.expunge_all()
    assert (await db_session.get(NotifyPrefs, test_user.id)).email_on is True

    r = await anon_client.post(f"/v1/notify/unsubscribe?t={t}")
    assert r.status_code == 200 and "no more summary emails" in r.text
    db_session.expunge_all()
    assert (await db_session.get(NotifyPrefs, test_user.id)).email_on is False

    bad = tokens.make(SECRET, tokens.KEEP, test_user.id, uuid.uuid4())
    assert (
        await anon_client.post(f"/v1/notify/unsubscribe?t={bad}")
    ).status_code == 400
    assert (await anon_client.get("/v1/notify/unsubscribe?t=nope")).status_code == 400


@pytest.mark.asyncio
async def test_keep_link(anon_client, db_session, test_user, finds):
    job = finds[0]
    t = tokens.make(SECRET, tokens.KEEP, test_user.id, job.id)
    r = await anon_client.get(f"/v1/notify/keep?t={t}")
    assert r.status_code == 200 and "Help Desk Analyst" in r.text
    assert "Save this job?" in r.text and "Keep" not in r.text
    assert (await db_session.scalar(select(SavedJob))) is None

    r = await anon_client.post(f"/v1/notify/keep?t={t}")
    assert r.status_code == 200, r.text
    assert "Saved to My Jobs" in r.text
    saved = await db_session.scalar(select(SavedJob))
    assert saved is not None and saved.user_id == test_user.id
    assert f"/jobs/{saved.job_listing_id}" in r.text

    # Another user's job can't be kept with a link made for someone else.
    other = await _other_user(db_session)
    await db_session.commit()
    t = tokens.make(SECRET, tokens.KEEP, other.id, finds[1].id)
    assert (await anon_client.get(f"/v1/notify/keep?t={t}")).status_code == 404
    assert (await anon_client.post(f"/v1/notify/keep?t={t}")).status_code == 404
