"""The shape of Job Catcher's rule map (072 D1): data only, checked strictly.

A rule says "on this applicant system, the box that looks like THIS asks for
THAT profile answer" — never an answer itself, never a regex, never code.
Job Catcher fills it through the same path as a box the user taught
(``fingerprint.js`` ``matchTaught`` → ``taughtDecision`` → ``gate``), so every
guard still applies.

The allowlist of meanings is mirrored in ``extension/src/autofill/rulesSchema.js``
(``test/fill-rules-072.spec.js`` reads this file and compares).
"""

from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

SCHEMA = 1
MAX_FIELDS = 2000
MAX_VOTES = 2000
MAX_SYSTEMS = 100
MAX_TEXT = 200
# Job Catcher's system id for a page on no known applicant system
# (fillRecord.js systemOf).
GENERIC = "generic"

# Profile answers a shared rule may point a box at: who the person is, how to
# reach them, where they live, their links, schooling and current job. Never a
# legal fact (work authorization, sponsorship, citizenship, age), pay, a
# self-identification question, a conviction or health: those are only ever
# the person's own choice, box by box.
ALLOWED_MEANINGS = frozenset(
    {
        "email",
        "phone",
        "phone_country",
        "phone_type",
        "contact_method",
        "first_name",
        "last_name",
        "full_name",
        "middle_name",
        "preferred_name",
        "preferred_last_name",
        "address_line1",
        "address_line2",
        "city",
        "state",
        "postal_code",
        "country",
        "location",
        "linkedin_url",
        "github_url",
        "portfolio_url",
        "school",
        "degree",
        "field_of_study",
        "graduation_year",
        "current_company",
        "current_title",
        "skills",
    }
)

Id = Annotated[
    str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_.-]{0,63}$", max_length=64)
]
SystemId = Annotated[
    str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,31}$", max_length=32)
]
# A domain suffix only ("ashbyhq.com"): no scheme, port, path or wildcard.
Host = Annotated[
    str,
    StringConstraints(
        pattern=r"^[a-z0-9]([a-z0-9-]{0,62}\.)+[a-z]{2,63}$", max_length=MAX_TEXT
    ),
]
# A path prefix ("/careers"): plain characters, no regex.
PathPrefix = Annotated[
    str, StringConstraints(pattern=r"^/[A-Za-z0-9/_.-]{0,199}$", max_length=MAX_TEXT)
]
Text = Annotated[str, StringConstraints(max_length=MAX_TEXT)]
Kind = Annotated[str, StringConstraints(pattern=r"^[a-z_]{1,20}$")]
Sha = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


def _meaning_ok(meaning: str) -> str:
    if meaning not in ALLOWED_MEANINGS:
        raise ValueError(f"meaning {meaning!r} is not one a shared rule may fill")
    return meaning


class System(_Strict):
    id: SystemId
    hosts: list[Host] = Field(min_length=1, max_length=20)
    paths: list[PathPrefix] = Field(default_factory=list, max_length=20)


class Match(_Strict):
    """A subset of a taught box's fingerprint (``fingerprint.js``)."""

    label: Text | None = None
    name: Text | None = None
    id: Text | None = None
    testid: Text | None = None
    autocomplete: Text | None = None
    aria: Text | None = None
    placeholder: Text | None = None
    section: Text | None = None
    kind: Kind

    @model_validator(mode="after")
    def _says_which_box(self) -> "Match":
        if not (self.label or self.name or self.id or self.testid):
            raise ValueError("a rule matches by label, name, id or testid")
        return self


class FieldRule(_Strict):
    id: Id
    system: SystemId
    match: Match
    meaning: str
    # True: the rule wins over what Job Catcher's own reading says.
    override: bool = False
    widget: Annotated[str, StringConstraints(pattern=r"^[a-z_]{1,24}$")] | None = None

    @model_validator(mode="after")
    def _allowed(self) -> "FieldRule":
        _meaning_ok(self.meaning)
        return self


class VoteRule(_Strict):
    """A meaning enough people agreed on (072 D4): hashes only, never words."""

    system: SystemId
    label_sha: Sha
    options_sha: Sha | Literal[""]
    kind: Kind
    meaning: str

    @model_validator(mode="after")
    def _allowed(self) -> "VoteRule":
        _meaning_ok(self.meaning)
        return self


class RuleMap(_Strict):
    schema_version: Literal[1] = Field(alias="schema")
    version: Annotated[str, StringConstraints(pattern=r"^[0-9A-Za-z.-]{1,40}$")]
    enabled: bool
    systems: list[System] = Field(max_length=MAX_SYSTEMS)
    fields: list[FieldRule] = Field(max_length=MAX_FIELDS)
    votes: list[VoteRule] = Field(default_factory=list, max_length=MAX_VOTES)

    model_config = ConfigDict(
        extra="forbid", strict=True, frozen=True, populate_by_name=False
    )

    @model_validator(mode="after")
    def _consistent(self) -> "RuleMap":
        systems = {s.id for s in self.systems}
        if len(systems) != len(self.systems):
            raise ValueError("a system is listed twice")
        ids = [f.id for f in self.fields]
        if len(set(ids)) != len(ids):
            raise ValueError("a rule id is used twice")
        for f in self.fields:
            if f.system not in systems:
                raise ValueError(f"rule {f.id!r} names an unknown system")
        for v in self.votes:
            if v.system not in systems and v.system != GENERIC:
                raise ValueError("a vote names an unknown system")
        return self

    def body(self) -> dict:
        return self.model_dump(by_alias=True, exclude_none=True)
