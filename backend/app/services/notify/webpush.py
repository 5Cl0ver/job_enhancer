"""Web push (spec 046 E): send a short note to a device that said yes.

Built on ``cryptography`` alone (already a dependency), following the two
standards every browser's push service speaks:

- RFC 8291 — the note is encrypted for that device (``aes128gcm``) with the
  keys its browser gave us, so the push service can't read it.
- RFC 8292 — VAPID: each request carries a short signed claim with the
  server's public key, so the push service knows who sends it.

``encrypt`` and ``vapid_header`` are pure; ``send`` does one request.
"""

from __future__ import annotations

import base64
import json
import os
import time
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

RECORD_SIZE = 4096
# How long a push service keeps trying to deliver (a day: a morning note
# that arrives the next morning is no use).
TTL_SECONDS = 86400
# Most push services take up to 4 KB; a summary note stays well under.
MAX_PAYLOAD = 3000


# The browsers' own push services: a device's endpoint must be on one of
# these, so the server never posts to an address a user made up (SSRF).
PUSH_HOSTS = frozenset(
    {
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
        "web.push.apple.com",
    }
)
PUSH_HOST_SUFFIXES = (".notify.windows.com", ".push.apple.com")


def push_host_ok(endpoint: str) -> bool:
    """An https endpoint on a known push service (no port, no user info)."""
    try:
        parts = urlsplit(endpoint or "")
        port = parts.port
    except ValueError:
        return False
    host = (parts.hostname or "").lower()
    if parts.scheme != "https" or port not in (None, 443) or parts.username:
        return False
    if parts.password is not None or "@" in parts.netloc:
        return False
    return host in PUSH_HOSTS or any(
        host.endswith(s) and len(host) > len(s) for s in PUSH_HOST_SUFFIXES
    )


def b64d(text: str) -> bytes:
    text = (text or "").strip()
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _hkdf(salt: bytes, ikm: bytes, info: bytes, length: int) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt, info=info).derive(
        ikm
    )


def _raw_public(key: ec.EllipticCurvePublicKey) -> bytes:
    return key.public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )


def encrypt(
    p256dh: str,
    auth: str,
    payload: bytes,
    *,
    sender_key: ec.EllipticCurvePrivateKey | None = None,
    salt: bytes | None = None,
) -> bytes:
    """The request body for one note (RFC 8291 §3–4, one record)."""
    ua_public_raw = b64d(p256dh)
    auth_secret = b64d(auth)
    if len(ua_public_raw) != 65 or len(auth_secret) < 16:
        raise ValueError("Bad device keys")
    ua_public = ec.EllipticCurvePublicKey.from_encoded_point(
        ec.SECP256R1(), ua_public_raw
    )
    as_private = sender_key or ec.generate_private_key(ec.SECP256R1())
    as_public_raw = _raw_public(as_private.public_key())
    shared = as_private.exchange(ec.ECDH(), ua_public)
    ikm = _hkdf(
        auth_secret,
        shared,
        b"WebPush: info\x00" + ua_public_raw + as_public_raw,
        32,
    )
    salt = salt or os.urandom(16)
    cek = _hkdf(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf(salt, ikm, b"Content-Encoding: nonce\x00", 12)
    # One record: the note, then the last-record delimiter (no padding).
    sealed = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)
    header = (
        salt
        + RECORD_SIZE.to_bytes(4, "big")
        + len(as_public_raw).to_bytes(1, "big")
        + as_public_raw
    )
    return header + sealed


def private_key(raw_b64: str) -> ec.EllipticCurvePrivateKey:
    """The server's VAPID key from its raw 32-byte private value."""
    raw = b64d(raw_b64)
    if len(raw) != 32:
        raise ValueError("VAPID private key must be 32 bytes, base64url")
    return ec.derive_private_key(int.from_bytes(raw, "big"), ec.SECP256R1())


def vapid_header(
    endpoint: str,
    key: ec.EllipticCurvePrivateKey,
    subject: str,
    *,
    now: float | None = None,
) -> str:
    """The ``Authorization`` value for one push request (RFC 8292)."""
    parts = urlsplit(endpoint)
    audience = f"{parts.scheme}://{parts.netloc}"
    issued = int(now if now is not None else time.time())
    header = b64e(json.dumps({"typ": "JWT", "alg": "ES256"}).encode())
    claims = b64e(
        json.dumps(
            {"aud": audience, "exp": issued + 12 * 3600, "sub": subject},
            separators=(",", ":"),
        ).encode()
    )
    signing_input = f"{header}.{claims}".encode()
    r, s = decode_dss_signature(key.sign(signing_input, ec.ECDSA(hashes.SHA256())))
    signature = b64e(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
    public = b64e(_raw_public(key.public_key()))
    return f"vapid t={header}.{claims}.{signature}, k={public}"


@dataclass(frozen=True)
class Device:
    endpoint: str
    p256dh: str
    auth: str


class Gone(Exception):
    """The device unsubscribed (404/410): forget it."""


async def send(
    client: httpx.AsyncClient,
    device: Device,
    note: dict,
    *,
    key: ec.EllipticCurvePrivateKey,
    subject: str,
) -> None:
    """Send one note. Raises ``Gone`` when the device is gone, httpx errors
    (or ``RuntimeError`` on other refusals) for the caller to count."""
    payload = json.dumps(note, separators=(",", ":")).encode()
    if len(payload) > MAX_PAYLOAD:
        raise ValueError("Note too long for a push")
    if not push_host_ok(device.endpoint):
        # Checked again before each send, not only on subscribe: a row that
        # isn't a known push service is forgotten, never posted to.
        raise Gone()
    resp = await client.post(
        device.endpoint,
        follow_redirects=False,
        content=encrypt(device.p256dh, device.auth, payload),
        headers={
            "Authorization": vapid_header(device.endpoint, key, subject),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            "TTL": str(TTL_SECONDS),
            "Urgency": "normal",
        },
        timeout=15,
    )
    if 300 <= resp.status_code < 400:
        raise RuntimeError(f"push redirected ({resp.status_code})")
    if resp.status_code in (404, 410):
        raise Gone()
    if resp.status_code >= 400:
        raise RuntimeError(f"push refused ({resp.status_code})")
