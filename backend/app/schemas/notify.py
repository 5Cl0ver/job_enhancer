"""Morning summary API shapes (spec 046 E)."""

import uuid

from pydantic import BaseModel, Field, field_validator

from app.services.notify.webpush import push_host_ok


class PrefsIn(BaseModel):
    time: str | None = Field(None, max_length=5)
    tz: str | None = Field(None, max_length=64)
    push_on: bool | None = None
    email_on: bool | None = None


class PrefsOut(BaseModel):
    time: str
    tz: str
    push_on: bool
    email_on: bool
    # Whether the server has each channel set up at all.
    push_ready: bool
    email_ready: bool
    # The server's VAPID public key, for the browser's subscribe call.
    vapid_key: str | None = None
    devices: int = 0


class DeviceKeys(BaseModel):
    p256dh: str = Field(..., min_length=40, max_length=200)
    auth: str = Field(..., min_length=16, max_length=100)


class DeviceIn(BaseModel):
    """A browser's PushSubscription (``subscription.toJSON()``)."""

    endpoint: str = Field(..., min_length=12, max_length=2000)
    keys: DeviceKeys
    label: str | None = Field(None, max_length=60)

    @field_validator("endpoint")
    @classmethod
    def _push_service(cls, v: str) -> str:
        # Only the browsers' own push services: never an address of the
        # user's choosing for the server to post to.
        if not push_host_ok(v):
            raise ValueError("Not a known push service")
        return v


class RemoveDeviceIn(BaseModel):
    endpoint: str = Field(..., min_length=12, max_length=2000)


class DeviceOut(BaseModel):
    id: uuid.UUID
    label: str | None


class TodayReason(BaseModel):
    text: str
    plus: bool


class TodayJob(BaseModel):
    id: uuid.UUID
    title: str
    company: str
    fit: int
    band: str
    source: str
    why: list[str]
    url: str = ""
    location: str | None = None
    ai_note: str | None = None
    reasons: list[TodayReason] = []


class TodayCounts(BaseModel):
    new: int
    great: int
    filtered: int
    # Found jobs waiting on the user, all runs (Results' New count).
    to_review: int = 0


class TodayOut(BaseModel):
    headline: str
    counts: TodayCounts
    needs_you: list[str]
    top: list[TodayJob]
