"""Email providers: the ONE list the connect picker and the connect path use.

Given a user's email address (or the provider they picked) we know how to
connect their inbox:

* Gmail, Yahoo, AOL and iCloud connect over IMAP with an app password. Each
  has its own numbered steps and a direct link to make the app password.
* "Other email" is any standard IMAP server: the user types its host.
* Outlook / Hotmail is ``not_yet``: Microsoft removed app-password IMAP for
  personal accounts and needs a sign-in we haven't added. The picker says so
  plainly instead of showing a form that would fail.
* Proton has no IMAP without its paid desktop Bridge, so it's ``forward``:
  forward job emails to a Gmail or Yahoo you connect.

``GET /v1/email/providers`` returns :func:`picker` as is, so adding a provider
is one change here. Pure data and functions, no network.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field, replace

# connect_method values the frontend branches on.
APP_PASSWORD = "app_password"  # app password + IMAP (the secure path we have)
OAUTH = "oauth"  # a provider sign-in (none yet; kept for later connectors)
FORWARD = "forward"  # no IMAP: forward job emails to an inbox we can read
# Forward job emails to the user's own address at the app (spec 070); listed
# only while the server has forwarding set up.
FORWARD_ADDRESS = "forward_address"
NOT_YET = "not_yet"  # can't connect today; the picker explains why

# Methods that can't connect with an app password alone.
CANT_CONNECT = (FORWARD, NOT_YET)


@dataclass(frozen=True)
class ProviderInfo:
    provider: str  # stable key we store ("yahoo", "gmail", "imap"…)
    label: str  # name shown in the picker ("Gmail")
    connect_method: str  # APP_PASSWORD | OAUTH | FORWARD | NOT_YET
    imap_host: str  # "" when the user types it, or it can't connect
    imap_port: int
    guide: str  # old setup-guide key, kept for older clients ("" if none)
    order: int = 99  # place in the picker (lower first)
    steps: tuple[str, ...] = field(default=())  # numbered, plain steps
    app_password_url: str | None = None  # direct link to make an app password
    link_text: str | None = None  # what that link says
    note: str | None = None  # one honest line (a limit, or the alternative)
    login_help: str | None = None  # shown when the mail server says no
    needs_host: bool = False  # the user types the IMAP host and port

    def as_dict(self) -> dict:
        d = asdict(self)
        d["steps"] = list(self.steps)
        d["name"] = self.label
        return d


_APP_PASSWORD_LOGIN_HELP = (
    "The mail server said no. Make a new app password and paste it here "
    "(your normal password won't work)."
)

# Per-provider connection facts. ``imap`` is the generic fallback.
_PROVIDERS: dict[str, ProviderInfo] = {
    "gmail": ProviderInfo(
        "gmail",
        "Gmail",
        APP_PASSWORD,
        "imap.gmail.com",
        993,
        "gmail",
        order=1,
        steps=(
            "Turn on 2-Step Verification for your Google account.",
            "Open App passwords and make one named Job Enhancer.",
            "Copy the 16-letter password and paste it below.",
        ),
        app_password_url="https://myaccount.google.com/apppasswords",
        link_text="Open Google App passwords",
        note=(
            "Work or school Gmail may block app passwords. If it does, "
            "use a personal address."
        ),
        login_help=(
            "Gmail said no. Check that 2-Step Verification is on, then make a "
            "new app password and paste all 16 letters (spaces are fine). Your "
            "normal Google password won't work here. Work or school Gmail may "
            "block app passwords."
        ),
    ),
    "yahoo": ProviderInfo(
        "yahoo",
        "Yahoo / AOL",
        APP_PASSWORD,
        "imap.mail.yahoo.com",
        993,
        "yahoo",
        order=2,
        steps=(
            "Open Account Security for your Yahoo account.",
            "Choose Generate app password and name it Job Enhancer.",
            "Copy the password and paste it below.",
        ),
        app_password_url="https://login.yahoo.com/account/security",
        link_text="Open Yahoo Account Security",
        note="On AOL it's the same steps at login.aol.com/account/security.",
        login_help=_APP_PASSWORD_LOGIN_HELP,
    ),
    "aol": ProviderInfo(
        "aol",
        "AOL",
        APP_PASSWORD,
        "imap.aol.com",
        993,
        "aol",
        order=90,  # shown under "Yahoo / AOL", picked by the address
        steps=(
            "Open Account Security for your AOL account.",
            "Choose Generate app password and name it Job Enhancer.",
            "Copy the password and paste it below.",
        ),
        app_password_url="https://login.aol.com/account/security",
        link_text="Open AOL Account Security",
        login_help=_APP_PASSWORD_LOGIN_HELP,
    ),
    "icloud": ProviderInfo(
        "icloud",
        "iCloud",
        APP_PASSWORD,
        "imap.mail.me.com",
        993,
        "icloud",
        order=3,
        steps=(
            "Sign in to your Apple Account (two-factor must be on).",
            "Open Sign-In and Security, then App-Specific Passwords.",
            "Make one named Job Enhancer and paste it below.",
        ),
        app_password_url="https://account.apple.com/account/manage",
        link_text="Open your Apple Account",
        login_help=_APP_PASSWORD_LOGIN_HELP,
    ),
    "imap": ProviderInfo(
        "imap",
        "Other email",
        APP_PASSWORD,
        "",
        993,
        "generic",
        order=4,
        steps=(
            "Make an app password in your email's security settings.",
            "Find your provider's IMAP server name (often imap.yourdomain.com).",
            "Enter the server, the port (usually 993) and the app password below.",
        ),
        note="Any email with IMAP and an app password works.",
        login_help=_APP_PASSWORD_LOGIN_HELP,
        needs_host=True,
    ),
    "outlook": ProviderInfo(
        "outlook",
        "Outlook / Hotmail",
        NOT_YET,
        "outlook.office365.com",
        993,
        "outlook",
        order=5,
        note=(
            "Not yet: Microsoft needs a sign-in we haven't added. Forward job "
            "emails to a Gmail or Yahoo you connect."
        ),
    ),
    "proton": ProviderInfo(
        "proton",
        "Proton",
        FORWARD,
        "",
        993,
        "proton",
        order=6,
        note=(
            "Proton can't be read from a server. Forward job emails to a Gmail "
            "or Yahoo you connect."
        ),
    ),
}

# Which webmail domains map to which provider preset.
_DOMAIN_TO_PROVIDER: dict[str, str] = {
    "yahoo.com": "yahoo",
    "ymail.com": "yahoo",
    "rocketmail.com": "yahoo",
    "aol.com": "aol",
    "icloud.com": "icloud",
    "me.com": "icloud",
    "mac.com": "icloud",
    "gmail.com": "gmail",
    "googlemail.com": "gmail",
    "outlook.com": "outlook",
    "hotmail.com": "outlook",
    "live.com": "outlook",
    "msn.com": "outlook",
    "proton.me": "proton",
    "protonmail.com": "proton",
    "pm.me": "proton",
}

# AOL sits under "Yahoo / AOL" in the picker and is chosen by the address.
_HIDDEN_FROM_PICKER = {"aol"}


def detect_provider(email_address: str) -> ProviderInfo:
    """Pick the connection preset for an email address by its domain.

    Unknown domains return the generic ``imap`` preset (blank host — the user
    supplies it), so we always return *something* usable.
    """
    domain = (email_address or "").rsplit("@", 1)[-1].strip().lower()
    provider = _DOMAIN_TO_PROVIDER.get(domain, "imap")
    return _PROVIDERS[provider]


def get_provider(provider: str) -> ProviderInfo:
    """Look up a preset by its stable key, falling back to generic IMAP."""
    return _PROVIDERS.get(provider, _PROVIDERS["imap"])


def provider_for_connect(email_address: str, picked: str | None) -> ProviderInfo:
    """The preset a connect uses: the address's own provider when its domain is
    known (a hotmail.com address is Outlook whatever was picked), else the one
    picked in the picker (a Gmail on a custom domain), else generic IMAP."""
    by_address = detect_provider(email_address)
    if by_address.provider != "imap" or not picked or picked not in _PROVIDERS:
        return by_address
    return _PROVIDERS[picked]


# Forward your job emails (spec 070): first in the picker when it's on.
FORWARD_CHOICE = ProviderInfo(
    "forward",
    "Forward your job emails",
    FORWARD_ADDRESS,
    "",
    0,
    "",
    order=0,
    note="Any email, no password",
)
# With forwarding on, Outlook and Proton point at it instead of another inbox.
_FORWARD_NOTE = "Use “Forward your job emails” instead: it works with any email."


def picker(forwarding: bool = False) -> list[ProviderInfo]:
    """The connect picker, in order. ``forwarding``: the server can receive
    forwarded email, so that choice comes first and Outlook / Proton say so."""
    shown = [p for k, p in _PROVIDERS.items() if k not in _HIDDEN_FROM_PICKER]
    if forwarding:
        shown = [
            replace(p, note=_FORWARD_NOTE) if p.connect_method in CANT_CONNECT else p
            for p in shown
        ]
        shown.append(FORWARD_CHOICE)
    return sorted(shown, key=lambda p: p.order)
