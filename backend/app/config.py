"""Application configuration loaded from environment variables."""

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Database
    database_url: str

    # Auth — Supabase project. Tokens are verified against the project's public
    # JWKS at {supabase_url}/auth/v1/.well-known/jwks.json, so supabase_url is
    # required. supabase_jwt_secret is legacy (HS256) and no longer used.
    supabase_url: str
    supabase_jwt_secret: str = ""

    # AI
    nvidia_api_key: str
    # NVIDIA NIM models, in order: the first that answers is used, the next
    # ones are fallbacks (spec 049 R6). NVIDIA retires model ids on an EOL
    # schedule ([410] Gone, e.g. meta/llama-3.2-11b-vision-instruct on
    # 2026-11-05), so the list is config, not code, and a daily check marks a
    # retired one for the owner. NVIDIA_MODELS is a comma-separated list.
    # 091 FR-501: the first default of 090 (nemotron-3.5-bolt-e4b) never
    # answered (12 of 12 timeouts, again on 2026-12-24); these two answer a
    # short draft in 1 to 4 s with thinking off.
    nvidia_models_raw: str = Field(
        default="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning,qwen/qwen4-35b-a3b",
        validation_alias="NVIDIA_MODELS",
    )
    # Optional single-model override (older deployments set NVIDIA_MODEL):
    # when set, it goes first, ahead of the list above.
    nvidia_model: str = ""
    # AI is ON (owner, 2026-12-17: "we should be using AI"; the 2026-11-24
    # pause of spec 019 R13 is over). Reading a résumé into the application
    # profile may use the AI. With no NVIDIA key the AI simply isn't offered.
    ai_in_profile_fill: bool = True
    # Writing documents and the Autofill AI pass (Smart boost). Set
    # AI_WRITING_ON=false on the server to pause it again.
    ai_writing_on: bool = True
    # The career profile's AI fallback (spec 084, D31): one server-wide token
    # bucket of this many NVIDIA requests a minute (under the trial key's 40).
    # The server runs one uvicorn process; with more workers, divide by them.
    ai_match_rpm: int = Field(default=30, ge=1)

    # Job APIs — OPTIONAL. Adzuna + JSearch need keys; without them those two
    # sources just return nothing (the app still aggregates from the keyless
    # sources: Remotive, RemoteOK, Jobicy, The Muse). Empty = source disabled.
    adzuna_app_id: str = ""
    adzuna_app_key: str = ""
    jsearch_api_key: str = ""
    # Brave Search API — OPTIONAL. Job bots' "Local companies" asks it for
    # employers near the user's place; empty = that step is off (the bot still
    # uses open map data and the user's own companies).
    brave_search_api_key: str = ""

    # Email auto-status. Fernet key (url-safe base64, 32 bytes) used to encrypt
    # a user's mailbox app-password at rest before it's stored in the database.
    # Generate one with `python -c "from cryptography.fernet import Fernet;
    # print(Fernet.generate_key().decode())"` and keep it OUT of the repo. Empty
    # disables the whole email-connect feature (we refuse to store a plaintext
    # secret), so connecting an inbox is off until this is configured.
    mail_enc_key: str = ""

    # MCP connector (Claude custom connector). The PUBLIC ORIGIN of the backend,
    # WITHOUT a path — e.g. "https://job-enhancer.onrender.com". FastMCP appends
    # the "/mcp" endpoint path itself, so the URL the user pastes into Claude is
    # this value + "/mcp". Empty disables the connector (skips mounting it).
    mcp_public_url: str = ""

    # OPTIONAL read-only GitHub token for the Job Catcher release check (raises
    # GitHub's rate limit). Not needed: one cached call every 30 minutes fits
    # the unauthenticated limit. Never give it write access.
    github_token: str = ""

    # OPTIONAL: the oldest Job Catcher version still allowed to fill (spec
    # 060), such as "0.65.0". An older install refuses to fill and says
    # "Update Job Catcher to fill". Empty = no block.
    min_fill_version: str = ""

    # Morning summary (spec 046 E). All OPTIONAL: each channel is off while
    # its settings are empty, and the in-app "Today" card always works.
    # - notify_secret: signs unsubscribe and one-tap keep links (any long
    #   random string; email links are off without it).
    # - resend_api_key + digest_from: the email digest through Resend's free
    #   tier (digest_from e.g. "Job Enhancer <summary@your-domain>").
    # - vapid_public_key / vapid_private_key (base64url, raw P-256) +
    #   vapid_subject ("mailto:you@your-domain"): web push.
    # - app_public_url: the app's address for links in the summary; empty =
    #   the first allowed origin.
    notify_secret: str = ""
    resend_api_key: str = ""
    digest_from: str = ""
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = ""
    app_public_url: str = ""

    # Shared title links (spec 049 G): the key for the anonymous "how many
    # people" sketch (any long random string, set once, never changed). Empty
    # = keeps and applies are not counted into shared title links at all.
    title_links_key: str = ""

    # Forward your job emails (spec 070). Both OPTIONAL: forwarding is off
    # (POST /v1/email/inbound answers 404 and the app hides the choice) until
    # both are set.
    # - inbound_domain: the domain mail is received on ("in.example.com"); each
    #   user forwards to jobs-<token>@<inbound_domain>.
    # - inbound_secret: the long random string the mail service (the
    #   Cloudflare Email Worker) sends with each message. Never in the repo.
    inbound_domain: str = ""
    inbound_secret: str = ""

    # Server
    debug: bool = False
    # Comma-separated origins in .env (e.g. "http://localhost:5173,http://x.com").
    # Kept as a plain string so pydantic-settings doesn't try to JSON-parse it.
    allowed_origins: str = "http://localhost:5173"
    admin_email: str = ""

    @property
    def nvidia_models(self) -> list[str]:
        """The models to try, in order, without repeats."""
        ids = [self.nvidia_model, *self.nvidia_models_raw.split(",")]
        return list(dict.fromkeys(m.strip() for m in ids if m.strip()))

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]


settings = Settings()  # type: ignore[call-arg]
