"""Forward your job emails (spec 070): the pure parts.

Unwrapping each mail app's forward (Gmail, Outlook, Apple Mail, Yahoo,
Proton, Thunderbird, forward-as-attachment), the dates in forward headers,
the private address and its token, the shared-secret check, and the request
shapes mail services post. Every email here is invented.
"""

import base64
import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta, timezone

import pytest

from app.config import settings
from app.services import email_forward as fwd
from app.services.email_scan import logical_key

DOMAIN = "in.example.test"
SECRET = "test-inbound-secret-4f9a2c7e"


@pytest.fixture(autouse=True)
def forwarding_on(monkeypatch):
    monkeypatch.setattr(settings, "inbound_domain", DOMAIN)
    monkeypatch.setattr(settings, "inbound_secret", SECRET)


def _raw(
    body: str,
    subject: str = "Fwd: Update on your application",
    sender: str = "Sam Rivera <sam.rivera@mailbox.example>",
    to: str = f"jobs-abcde12345@{DOMAIN}",
    ctype: str = "text/plain",
    extra: str = "",
) -> bytes:
    return (
        f"From: {sender}\r\n"
        f"To: {to}\r\n"
        f"Subject: {subject}\r\n"
        "Date: Wed, 10 Dec 2026 15:02:00 +0000\r\n"
        "Message-ID: <fwd-1@mailbox.example>\r\n"
        "MIME-Version: 1.0\r\n"
        f"{extra}"
        f'Content-Type: {ctype}; charset="utf-8"\r\n'
        "\r\n" + body.replace("\n", "\r\n")
    ).encode()


REJECTION = (
    "Hi Sam,\n\nThank you for applying for the Backend Engineer role at Acme "
    "Corp. Unfortunately we have decided to move forward with other "
    "candidates.\n\nThe Acme Corp Talent Team"
)

GMAIL = f"""FYI

---------- Forwarded message ---------
From: Acme Corp Careers <careers@acmecorp.example>
Date: Mon, Dec 1, 2026 at 9:14 AM
Subject: Update on your application to Acme Corp
To: <sam.rivera@mailbox.example>


{REJECTION}
"""

OUTLOOK = f"""see below

________________________________
From: Acme Corp Careers <careers@acmecorp.example>
Sent: Monday, December 1, 2026 9:14 AM
To: Sam Rivera <sam.rivera@mailbox.example>
Subject: Update on your application to Acme Corp

{REJECTION}
"""

OUTLOOK_DESKTOP = f"""-----Original Message-----
From: Acme Corp Careers [mailto:careers@acmecorp.example]
Sent: Monday, December 1, 2026 9:14 AM
To: Sam Rivera
Subject: Update on your application to Acme Corp

{REJECTION}
"""

APPLE = f"""

Begin forwarded message:

From: Acme Corp Careers <careers@acmecorp.example>
Subject: Update on your application to Acme Corp
Date: December 1, 2026 at 9:14:00 AM PST
To: Sam Rivera <sam.rivera@mailbox.example>

{REJECTION}
"""

YAHOO = f"""

----- Forwarded Message -----
From: Acme Corp Careers <careers@acmecorp.example>
To: Sam Rivera <sam.rivera@mailbox.example>
Sent: Monday, December 1, 2026, 09:14:00 AM PST
Subject: Update on your application to Acme Corp

{REJECTION}
"""

PROTON = f"""

------- Forwarded Message -------
From: Acme Corp Careers <careers@acmecorp.example>
Date: On Monday, December 1st, 2026 at 9:14 AM
Subject: Update on your application to Acme Corp
To: sam.rivera@mailbox.example

{REJECTION}
"""

THUNDERBIRD = f"""

-------- Forwarded Message --------
Subject: Update on your application to Acme Corp
Date: Mon, 1 Dec 2026 09:14:00 -0800
From: Acme Corp Careers <careers@acmecorp.example>
To: sam.rivera@mailbox.example

{REJECTION}
"""


@pytest.mark.parametrize(
    "name,body",
    [
        ("gmail", GMAIL),
        ("outlook_web", OUTLOOK),
        ("outlook_desktop", OUTLOOK_DESKTOP),
        ("apple_mail", APPLE),
        ("yahoo", YAHOO),
        ("proton", PROTON),
        ("thunderbird", THUNDERBIRD),
    ],
)
def test_each_forward_format_is_unwrapped(name, body):
    read = fwd.read_email(_raw(body))
    msg = read.msg
    assert read.wrapped, name
    assert msg.from_addr == "Acme Corp Careers <careers@acmecorp.example>", name
    assert msg.subject == "Update on your application to Acme Corp", name
    assert msg.date is not None and (msg.date.year, msg.date.month, msg.date.day) == (
        2026,
        12,
        1,
    ), name
    assert msg.body.startswith("Hi Sam,"), name
    assert "FYI" not in msg.body and "see below" not in msg.body
    assert "Unfortunately" in msg.classify_text
    assert msg.folder == fwd.FORWARDED_FOLDER and msg.uidvalidity is None
    assert msg.key.startswith("fwd:") and logical_key(msg) == msg.key


def test_gmail_html_only_forward_is_unwrapped():
    html = (
        "<div>FYI</div><br><div class='gmail_quote'>"
        "<div>---------- Forwarded message ---------<br>"
        "From: <strong>Acme Corp Careers</strong> "
        "<span>&lt;careers@acmecorp.example&gt;</span><br>"
        "Date: Mon, Dec 1, 2026 at 9:14 AM<br>"
        "Subject: Update on your application to Acme Corp<br>"
        "To: &lt;sam.rivera@mailbox.example&gt;<br></div><br><br>"
        "<p>Hi Sam,</p><p>Thank you for applying for the Backend Engineer role "
        "at Acme Corp. Unfortunately we have decided to move forward with other "
        "candidates.</p></div>"
    )
    msg = fwd.read_email(_raw(html, ctype="text/html")).msg
    assert msg.subject == "Update on your application to Acme Corp"
    assert "careers@acmecorp.example" in msg.from_addr
    assert "Unfortunately" in msg.body


def test_outlook_times_and_zones():
    apple = fwd.read_email(_raw(APPLE)).msg
    assert apple.date == datetime(2026, 12, 1, 17, 14, tzinfo=UTC)
    tb = fwd.read_email(_raw(THUNDERBIRD)).msg
    assert tb.date == datetime(2026, 12, 1, 17, 14, tzinfo=UTC)


def test_forward_as_attachment_reads_the_attached_email():
    inner = (
        "From: Acme Corp Careers <careers@acmecorp.example>\r\n"
        "Subject: Update on your application to Acme Corp\r\n"
        "Date: Mon, 01 Dec 2026 09:14:00 -0800\r\n"
        "Message-ID: <orig-7@acmecorp.example>\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n\r\n" + REJECTION
    )
    raw = (
        "From: Sam Rivera <sam.rivera@mailbox.example>\r\n"
        f"To: jobs-abcde12345@{DOMAIN}\r\n"
        "Subject: Fwd: Update on your application to Acme Corp\r\n"
        "Date: Wed, 10 Dec 2026 15:02:00 +0000\r\n"
        "Message-ID: <fwd-2@mailbox.example>\r\n"
        "MIME-Version: 1.0\r\n"
        'Content-Type: multipart/mixed; boundary="b1"\r\n\r\n'
        "--b1\r\nContent-Type: text/plain\r\n\r\n\r\n"
        "--b1\r\nContent-Type: message/rfc822\r\n"
        'Content-Disposition: attachment; filename="update.eml"\r\n\r\n'
        f"{inner}\r\n--b1--\r\n"
    ).encode()
    read = fwd.read_email(raw)
    assert read.wrapped
    assert read.msg.from_addr == "Acme Corp Careers <careers@acmecorp.example>"
    assert read.msg.subject == "Update on your application to Acme Corp"
    assert "Unfortunately" in read.msg.body


def test_a_rule_forward_is_read_as_it_is():
    # A forwarding rule resends the email untouched: nothing to unwrap.
    raw = _raw(
        REJECTION,
        subject="Update on your application to Acme Corp",
        sender="Acme Corp Careers <careers@acmecorp.example>",
        to="sam.rivera@mailbox.example",
    )
    read = fwd.read_email(raw)
    assert not read.wrapped
    assert read.msg.from_addr == "Acme Corp Careers <careers@acmecorp.example>"
    # Known by its Message-ID: the same email resent is the same key.
    assert read.msg.key == fwd.read_email(raw).msg.key


def test_the_same_forward_twice_has_one_key_but_another_email_does_not():
    one = fwd.read_email(_raw(GMAIL)).msg.key
    again = fwd.read_email(_raw(GMAIL, extra="X-Retry: 1\r\n")).msg.key
    other = fwd.read_email(_raw(GMAIL.replace("Backend", "Frontend"))).msg.key
    assert one == again and one != other


def test_not_an_email_is_refused():
    with pytest.raises(fwd.NotAnEmail):
        fwd.read_email(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")


def test_an_image_only_email_has_no_text():
    raw = (
        "From: Sam Rivera <sam.rivera@mailbox.example>\r\n"
        f"To: jobs-abcde12345@{DOMAIN}\r\nSubject: \r\n"
        "Content-Type: image/png\r\nContent-Transfer-Encoding: base64\r\n\r\n"
        "iVBORw0KGgo=\r\n"
    ).encode()
    msg = fwd.read_email(raw).msg
    assert msg.body == "" and msg.subject == ""


@pytest.mark.parametrize(
    "text,expected",
    [
        ("Mon, Dec 1, 2026 at 9:14 AM", datetime(2026, 12, 1, 9, 14, tzinfo=UTC)),
        (
            "December 1, 2026 at 9:14:00 AM PST",
            datetime(2026, 12, 1, 17, 14, tzinfo=UTC),
        ),
        ("Monday, December 1, 2026 9:14 AM", datetime(2026, 12, 1, 9, 14, tzinfo=UTC)),
        (
            "On Monday, December 1st, 2026 at 9:14 AM",
            datetime(2026, 12, 1, 9, 14, tzinfo=UTC),
        ),
        (
            "Mon, 1 Dec 2026 09:14:00 -0800",
            datetime(2026, 12, 1, 9, 14, tzinfo=timezone(timedelta(hours=-8))),
        ),
        ("1 December 2026 at 09:14", datetime(2026, 12, 1, 9, 14, tzinfo=UTC)),
        ("whenever", None),
        ("", None),
    ],
)
def test_wrapper_dates(text, expected):
    got = fwd.parse_wrapper_date(text)
    assert got == expected


class TestAddress:
    def test_token_is_random_and_readable(self):
        tokens = {fwd.new_token() for _ in range(200)}
        assert len(tokens) == 200
        assert all(len(t) == 10 and t.isalnum() and t == t.lower() for t in tokens)

    def test_address_round_trip(self):
        addr = fwd.address_of("abcde12345")
        assert addr == f"jobs-abcde12345@{DOMAIN}"
        assert fwd.token_from_address(addr) == "abcde12345"
        assert fwd.token_from_address(f"Me <JOBS-ABCDE12345@{DOMAIN.upper()}>") == (
            "abcde12345"
        )

    @pytest.mark.parametrize(
        "addr",
        [
            "jobs-abcde12345@elsewhere.example",  # another domain
            f"jobs-abc@{DOMAIN}",  # too short
            f"jobs-abcde123456@{DOMAIN}",  # too long
            f"someone@{DOMAIN}",
            "",
        ],
    )
    def test_not_ours(self, addr):
        assert fwd.token_from_address(addr) is None

    def test_plus_addressing_of_a_service(self):
        assert fwd.token_from_address(f"hash+jobs-abcde12345@{DOMAIN}") == (
            "abcde12345"
        )

    def test_first_token_reads_lists(self):
        assert (
            fwd.first_token(
                [f"a@b.example, Jobs <jobs-zzzzz99999@{DOMAIN}>", "x@y.example"]
            )
            == "zzzzz99999"
        )


class TestAuthorized:
    BODY = b"From: a@b.example\r\n\r\nhi"

    def test_secret_header(self):
        assert fwd.authorized({"X-Inbound-Secret": SECRET}, self.BODY)

    def test_missing_or_wrong(self):
        assert not fwd.authorized({}, self.BODY)
        assert not fwd.authorized({"X-Inbound-Secret": "nope"}, self.BODY)
        assert not fwd.authorized({"Authorization": "Bearer nope"}, self.BODY)

    def test_off_never_authorizes(self, monkeypatch):
        monkeypatch.setattr(settings, "inbound_secret", "")
        assert not fwd.authorized({"X-Inbound-Secret": ""}, self.BODY)

    def test_hmac_signature_and_its_age(self):
        now = 1_800_000_000
        sig = hmac.new(
            SECRET.encode(), f"{now}.".encode() + self.BODY, hashlib.sha256
        ).hexdigest()
        headers = {
            "X-Inbound-Signature": f"sha256={sig}",
            "X-Inbound-Timestamp": str(now),
        }
        assert fwd.authorized(headers, self.BODY, now=now + 10)
        assert not fwd.authorized(headers, self.BODY, now=now + 3600)  # replayed
        assert not fwd.authorized(headers, self.BODY + b"!", now=now)  # changed

    def test_bearer_and_basic(self):
        assert fwd.authorized({"Authorization": f"Bearer {SECRET}"}, self.BODY)
        basic = base64.b64encode(f"inbound:{SECRET}".encode()).decode()
        assert fwd.authorized({"Authorization": f"Basic {basic}"}, self.BODY)
        bad = base64.b64encode(b"inbound:wrong").decode()
        assert not fwd.authorized({"Authorization": f"Basic {bad}"}, self.BODY)

    def test_mailgun_signature(self):
        now = 1_800_000_000
        form = {"timestamp": str(now), "token": "t0k3n"}
        form["signature"] = hmac.new(
            SECRET.encode(), f"{now}t0k3n".encode(), hashlib.sha256
        ).hexdigest()
        assert fwd.authorized({}, b"", form, now=now)
        assert not fwd.authorized({}, b"", {**form, "token": "other"}, now=now)


class TestPayload:
    def test_raw_with_envelope_header(self):
        p = fwd.read_payload(
            "message/rfc822", _raw(GMAIL), {"X-Envelope-To": f"jobs-q@{DOMAIN}"}
        )
        assert p.recipients[0] == f"jobs-q@{DOMAIN}" and p.raw.startswith(b"From:")

    def test_postmark_json(self):
        body = json.dumps(
            {
                "RawEmail": _raw(GMAIL).decode(),
                "OriginalRecipient": f"jobs-abcde12345@{DOMAIN}",
                "ToFull": [{"Email": "other@x.example"}],
            }
        ).encode()
        p = fwd.read_payload("application/json", body, {})
        assert f"jobs-abcde12345@{DOMAIN}" in p.recipients
        assert b"Forwarded message" in p.raw

    def test_forward_email_json(self):
        body = json.dumps(
            {"raw": _raw(GMAIL).decode(), "recipients": [f"jobs-abcde12345@{DOMAIN}"]}
        ).encode()
        assert fwd.read_payload("application/json", body, {}).recipients == [
            f"jobs-abcde12345@{DOMAIN}"
        ]

    def test_mailgun_form(self):
        form = {"body-mime": _raw(GMAIL).decode(), "recipient": f"jobs-x@{DOMAIN}"}
        p = fwd.read_payload("multipart/form-data", b"", {}, form)
        assert p.recipients == [f"jobs-x@{DOMAIN}"]

    def test_json_without_a_message(self):
        with pytest.raises(fwd.NotAnEmail):
            fwd.read_payload("application/json", b'{"subject": "hi"}', {})
        with pytest.raises(fwd.NotAnEmail):
            fwd.read_payload("application/json", b"not json", {})


def test_gmail_confirmation_is_recognized():
    body = (
        "sam.rivera@mailbox.example has requested to automatically forward mail "
        f"to your email address jobs-abcde12345@{DOMAIN}.\n"
        "Confirmation code: 912345678\n\n"
        "To allow sam.rivera@mailbox.example to automatically forward mail to "
        "your address, please click the link below to confirm the request:\n\n"
        "https://mail-settings.google.com/mail/vf-%5Bexample%5D-invented\n"
    )
    read = fwd.read_email(
        _raw(
            body,
            subject="(#912345678) Gmail Forwarding Confirmation - Receive Mail from "
            "sam.rivera@mailbox.example",
            sender="Gmail Team <forwarding-noreply@google.com>",
        )
    )
    c = read.confirmation
    assert c is not None and c.code == "912345678"
    assert c.link and c.link.startswith("https://mail-settings.google.com/")


def test_a_confirmation_link_to_another_site_is_not_shown():
    body = (
        "Please verify your forwarding address. Verification code: 4455\n"
        "https://phish.example/confirm\n"
    )
    c = fwd.read_email(
        _raw(body, subject="Verify your forwarding address")
    ).confirmation
    assert c is not None and c.code == "4455" and c.link is None


# --- Review blockers (070 D review) ---------------------------------------- #
def test_a_huge_body_of_markers_is_read_fast():
    import time as _time

    marker = "---------- Forwarded message ---------\n"
    body = marker * (2_000_000 // len(marker))
    start = _time.perf_counter()
    fwd.read_email(_raw(body))
    assert _time.perf_counter() - start < 1.0


def test_unwrap_alone_on_a_huge_body_is_fast():
    import time as _time

    from app.services.email_scan import EmailMessage

    marker = "----- Forwarded Message -----\nnot a header\n"
    msg = EmailMessage(
        uid="x",
        from_addr="a@b.example",
        subject="Fwd: x",
        body=marker * (2_000_000 // len(marker)),
    )
    start = _time.perf_counter()
    fwd.unwrap(msg)
    assert _time.perf_counter() - start < 1.0


def _confirm(link: str, sender: str = "Gmail Team <forwarding-noreply@google.com>"):
    body = f"Confirmation code: 912345678\n\n{link}\n"
    return fwd.read_email(
        _raw(
            body,
            subject="(#912345678) Gmail Forwarding Confirmation - Receive Mail from "
            "sam.rivera@mailbox.example",
            sender=sender,
        )
    ).confirmation


@pytest.mark.parametrize(
    "link",
    [
        "https://sites.google.com/view/invented-phish",
        "https://script.google.com/macros/s/invented/exec",
        "https://www.google.com/url?q=https://phish.example",
        "https://google.com/url?q=https://phish.example",
        "https://docs.google.com/forms/d/invented",
        "https://mail-settings.google.com.phish.example/mail/vf-x",
        "http://mail-settings.google.com/mail/vf-x",
    ],
)
def test_only_the_exact_gmail_confirm_link_is_kept(link):
    c = _confirm(link)
    assert c is not None and c.code == "912345678" and c.link is None


def test_a_real_looking_link_from_another_sender_is_dropped():
    c = _confirm(
        "https://mail-settings.google.com/mail/vf-invented",
        sender="Gmail Team <forwarding-noreply@google.com.phish.example>",
    )
    assert c is not None and c.code == "912345678" and c.link is None
