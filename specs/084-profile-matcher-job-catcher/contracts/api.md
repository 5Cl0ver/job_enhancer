# Contracts: Career profile, step two (084): server

**Spec**: [../spec.md](../spec.md) | **Data model**: [../data-model.md](../data-model.md) | **Extension side**: [extension-messages.md](extension-messages.md)

083's conventions hold for every route here: auth is `get_user_or_pass` (the app and Job Catcher's pass); admin routes use the admin dependency; every `/v1/profile` route answers 409 `{"code": "PROFILE_STORE_OFF"}` when 083's `uses_store(user)` is false; a missing field key is 404 `UNKNOWN_FIELD`; a bad value is 422 `{"code": "BAD_VALUE", "field": key, "expected": type}`. A save made with Job Catcher's pass has source `form` (083 `switch.source_of`).

## 1. Python modules in `backend/app/profile/`

### 1.1 `interfaces.py` (widened, not replaced)

```python
Layer = Literal[
    "user_wording", "shared_wording", "catalog_example", "seed_wording", "legacy_key",
    "attribute", "pattern", "near", "options", "ai",
]
Decision = Literal["fill", "check", "ask", "never", "fallback", "unknown"]
AiStatus = Literal["off", "used", "cache", "busy", "cap", "timeout", "failed", "refused"]

@dataclass(frozen=True)
class Question: ...   # data-model 2.1: adds kind, attrs, system, company (all defaulted)

@dataclass(frozen=True)
class Match: ...      # data-model 2.4: adds decision, transform, runner_up, ai, hint_sensitive (all defaulted)

@dataclass(frozen=True)
class Suggestion:
    n: int                     # the question's place in the batch
    field_key: str | None
    sure: bool = False
    status: AiStatus = "used"  # "cache" when it came from the cache

class FieldSuggester(Protocol):
    async def suggest(self, wording: str, options: list[str], allowed: list[str]) -> str | None: ...
    async def suggest_many(self, db, user, items: list[tuple[str, list[str]]],
                           allowed: list[str]) -> list[Suggestion]: ...
```

`NullSuggester.suggest_many` returns a `Suggestion(n, None, False, "off")` for every item. `ExactMatcher` is unchanged except that its `Match` values carry `decision` (`fill` or `fallback`).

### 1.2 `matcher.py` (new)

```python
class RulesMatcher:
    """Layers 1 to 8 (research D24 to D29, data-model section 2)."""
    def __init__(self, data: MatchData | None = None): ...
    async def match(self, db, user_id, questions: list[Question]) -> list[Match]: ...

@dataclass(frozen=True)
class MatchData:
    concepts: dict[str, tuple[tuple[str, ...], ...]]   # name → cleaned phrases
    rules: tuple[PatternRule, ...]
    negation: frozenset[str]
    attributes: Attributes
    option_sets: OptionSets
    type_compat: TypeCompat
    seed: dict[str, str]                                 # cleaned → field_key
    version: str                                         # sha256 of the six files

def load(path: Path = DATA_DIR) -> MatchData: ...       # validates (data-model 3), raises DataError
@lru_cache(maxsize=1)
def data() -> MatchData: ...

def option_sets(labels: Sequence[str], d: MatchData) -> list[str]: ...   # step 1
def fits(field_key: str, kind: str, sets: list[str], custom: dict, d: MatchData) -> bool: ...  # step 2
def decide(cands: list[Candidate], sets: list[str], custom: dict, d: MatchData) -> Match: ...  # steps 9-10
```

`match` loads the user's wordings, shared wordings and legacy keys once per call (as `ExactMatcher` does), never one query per question. It never raises on a strange question: anything unexpected gives `fallback`, logged with the question's id only.

### 1.3 `suggest.py` (new)

```python
class NvidiaSuggester:
    """The AI fallback (research D30 to D32). Owner's key, wording and labels only."""
    async def suggest_many(self, db, user, items, allowed) -> list[Suggestion]: ...
    async def suggest(self, wording, options, allowed) -> str | None: ...  # one item, for 083 callers

def suggester(db_setting: dict) -> FieldSuggester: ...
    # NvidiaSuggester when settings.nvidia_api_key is set, profile_matcher.ai is "on"
    # and the breaker is not open for a refused key; NullSuggester otherwise.

def allowed_fields() -> list[str]: ...          # non-sensitive catalog fields, stored or derived
def build_messages(items: list[tuple[str, list[str]]]) -> list[dict]: ...   # data-model 4
def cache_key(wording: str, options: list[str]) -> str: ...                 # data-model 1.4
async def breaker(db) -> dict | None: ...       # the open breaker, or None
async def trip(db, why: Literal["auth", "rate"], retry_after: int | None) -> None: ...
```

It uses `ai_boost.strip_pii`, `ai_boost.cache_get_many` and `cache_put_many` with helper `match`, `ai_boost.models_to_try` and `ai_boost._post` (renamed to `post_chat` and made public in this step, with `_post` kept as an alias). It calls `allowance.boost_take(db, user, "boost_match")` once per batch that reaches NVIDIA, and `boost_refund` when nothing came back for a reason other than a timeout (as `ai_boost.ask` does). Rate limiting is a module-level token bucket of `settings.ai_match_rpm` requests a minute (new setting, env `AI_MATCH_RPM`, default 30). The server runs one uvicorn process today (`backend/Dockerfile` CMD), so one bucket is the whole server; if workers are ever added, this setting must be divided by their number.

An HTTP 401 or 403 calls `trip(db, "auth", None)` and opens one outage report through the existing path, `bug_reports.service_down(db, "NVIDIA question matching", "The key was refused (HTTP 401/403). AI matching is paused for an hour.")`, which the Admin page already shows; the first good answer after the breaker closes calls `service_up`. `noticed` in the breaker stops a second report for the same outage. A 429 calls `trip(db, "rate", retry_after)`.

### 1.4 `matcher_switch.py` (new)

```python
SETTING_KEY = "profile_matcher"
MODES = ("off", "shadow", "pilot", "on")

async def setting(db) -> dict: ...              # {"mode", "pilot_users", "ai"} with defaults
async def set_setting(db, *, mode=None, pilot_users=None, ai=None) -> dict: ...
async def mode_for(db, user) -> Literal["off", "shadow", "on"]: ...   # data-model 1.3 table
async def ai_for(db) -> Literal["off", "on"]: ...  # "off" when the switch is off, no key, or the breaker is open for a refused key (a rate limit: "on", calls say busy)
```

### 1.5 `write.py` (one new function)

```python
async def save_form_answers(db, user_id, items: list[FormAnswer], *, site: str | None) -> list[FormAnswerResult]: ...
```

For each item: if `field_key` is given and exists, `set_answer(..., source="form")` and link the wording; otherwise find the user's custom field whose wording cleans the same (reuse it), else `create_custom_field(label=wording, type=from the box kind, created_from="form")`, link the wording, then `set_answer`. Secrets and junk are refused per item, as `set_answer` does, and reported in the result (the batch still saves the rest). It emits `answer_saved` and `wording_linked` through `emit`.

Box kind to custom field type: `textarea` and `editable` → `long_text`; `date` and `month` → `date`; `select`, `combobox`, `radio`, `buttons` → `choice` (with the options kept); `checkbox_list`, `chips` → `multi_choice` (this step adds `multi_choice` to 083's `write.CUSTOM_TYPES`; `write.coerce` already handles it for catalog fields); `checkbox` → `yes_no`; `text` → `text`; `file` → never saved.

### 1.6 `shadow.py` (new)

```python
async def record(db, user_id, report: ShadowIn) -> None: ...    # strips anything section 5 forbids
async def summary(db, days: int = 7) -> dict: ...               # per system: pages, boxes, agree rate, top 20 disagreeing cleaned wordings
async def purge(session_factory) -> int: ...                    # rows older than 30 days
```

## 2. `POST /v1/profile/resolve` (changed)

Request (old fields unchanged, new ones optional):

```json
{
  "questions": [
    {
      "id": "b7",
      "text": "Are you under 18?",
      "options": ["Yes", "No"],
      "site": "boards.greenhouse.io",
      "kind": "radio",
      "attrs": {"autocomplete": null, "type": null, "name": "question_123", "id": "question_123", "automation": null},
      "system": "greenhouse"
    }
  ],
  "company": "Larkspur",
  "saved_job_id": null,
  "company_key": "larkspur",
  "ai": true
}
```

- `questions`: at most 100. `kind` is one of the scan kinds (default `text`). `attrs` values are strings of at most 200 characters; unknown keys are dropped. `system` matches `^[a-z0-9_]{1,24}$`.
- `company`: the page's company name, at most 200 characters, or null. It is copied to every `Question.company` and used only as neutral words for strict fields (research D50). It is never stored. It is never sent to the AI: where a wording holds it, the AI sees "the company" in its place (data-model section 4).
- `saved_job_id` and `company_key`: the job open in the tab, as the bundle's job lookup finds it (both optional). They pick the job-scoped answers (083 D13) and are never sent to the AI.
- `ai`: whether the caller wants the AI fallback for this call (default `true`). Job Catcher sends `false` in shadow mode. The AI runs only when this is true **and** `matcher_switch.ai_for(db)` is `on`.

Response:

```json
{
  "matches": [
    {
      "id": "b7",
      "field_key": "age.over_18",
      "layer": "pattern",
      "score": 0.93,
      "decision": "fill",
      "transform": "negate",
      "runner_up": null,
      "ai": null,
      "answer": {"id": "…", "field_key": "age.over_18", "value": true, "value_text": "Yes", "source": "you", "confirmed": true, "scope": "everywhere"}
    }
  ],
  "ai": "off",
  "data_version": "3f9c0d…"
}
```

- `answer` is 083's `AnswerOut`, or null: when there is no answer, when the field is sensitive and the answer is unconfirmed (083 D14), when the decision is `ask`, `never`, `fallback` or `unknown`, and when the field is job-scoped and neither the request's `saved_job_id` nor its `company_key` matches the answer's.
- Top-level `ai` is the AI state for this call: `off`, `used`, `cache`, `busy`, `cap`, `timeout`, `failed`. Per-match `ai` is set only on matches the AI was asked about.
- `data_version` is the matcher's data version (data-model section 3).
- A 083 client that reads only `id`, `field_key`, `layer` and `answer` keeps working.
- Rate limit: 30 a minute per user (slowapi), like `fill-assist`.

## 3. `GET /v1/profile/match-index` (new)

The exact-match index Job Catcher fills from at once (research D25). `If-None-Match` gives 304 when unchanged.

```json
{
  "version": 1,
  "data_version": "3f9c0d…",
  "catalog_version": 1,
  "wordings": {
    "first name": ["contact.first_name", "catalog_example"],
    "what name go by": ["contact.preferred_name", "seed_wording"],
    "first pet name": ["custom.ab12cd34", "user_wording"]
  },
  "fields": {
    "contact.first_name": {"type": "text", "reuse": "everywhere", "sensitive": false, "label": "First name", "legacy_key": "first_name", "legacy_not_key": null, "legacy_keys": ["first_name"]},
    "auth.citizen": {"type": "yes_no", "reuse": "everywhere", "sensitive": true, "label": "U.S. citizen", "legacy_key": "citizen", "legacy_not_key": "not_citizen", "legacy_keys": ["citizen", "not_citizen"]},
    "custom.ab12cd34": {"type": "text", "reuse": "everywhere", "sensitive": false, "label": "What's the name of your first pet?", "legacy_key": null, "legacy_not_key": null, "legacy_keys": []}
  },
  "attest": ["certify", "attest", "confirm", "…"],
  "attest_except": ["consent.sms"],
  "type_compat": {"types": {"…": ["…"]}, "fields": {"consent.sms": ["checkbox", "radio", "select", "buttons"]}},
  "option_sets": {"placeholders": ["…"], "decline": ["…"], "sets": {"…": {"labels": ["…"], "share": 0.8, "min": 2}}, "veto": {"…": ["…"]}, "veto_fields": {"…": ["…"]}}
}
```

- `wordings` is keyed by the cleaned wording. When two layers hold the same cleaned wording, the higher one wins, in the order user, shared, catalog, seed (as data-model 2.3 step 3). A user or shared wording that reads its `yes_no` field's opposite is left out, as the server's exact layers leave it out.
- `fields` lists every catalog field and the user's custom fields (not merged away). It holds no answers. `legacy_key` is the catalog field's first `legacy.profile_keys` entry and `legacy_not_key` its second when that one starts with `not_` or `no_` (both null when the field has none); Job Catcher hands them to the kept gate (research D51). `legacy_keys` is the whole `legacy.profile_keys` list (`[]` for a custom field), for shadow mode's agreement (extension-messages section 5 step 3).
- `attest` and `attest_except` are `patterns_en.json`'s lists, cleaned. The local match uses them only to step aside: a check box whose question holds an `attest` word goes to the server, unless its exact hit is an `attest_except` field. Step 0 itself (data-model 2.3) runs on the server, because it needs the pattern rules.
- `option_sets` holds only what the local fit check needs (no scores, no `discover`).
- ETag: `"` + the first 32 hex characters of SHA-256 over `data_version`, `catalog_version`, and the user's newest wording and custom field `updated_at` + the shared wordings' newest `updated_at` + `"`. The bundle carries the same value as `matcher.index_etag`.
- Size guard: at most 5,000 shared wordings (newest first by `people`, then `updated_at`). The rest are still matched on the server.

## 4. `POST /v1/profile/form-answers` (new)

Answers a user typed into boxes on a form, in one batch (research D40).

```json
{
  "site": "jobs.lever.co",
  "saved_job_id": null,
  "company_key": "acme",
  "items": [
    {"wording": "What's the name of your first pet?", "kind": "text", "options": null, "value": "Rex", "field_key": null, "widget": "text"},
    {"wording": "Shoe size", "kind": "select", "options": ["8", "9", "10"], "value": "9", "field_key": null, "widget": "select"}
  ]
}
```

- At most 50 items. `field_key` is optional: when set, it must be a field the user has, and the call is the same as `PUT /v1/profile/fields/{key}` with that wording.
- Response: `{"results": [{"n": 0, "field_key": "custom.ab12cd34", "created": true, "changed": true}, {"n": 1, "field_key": null, "error": "SECRET"}]}`. Errors per item: `SECRET`, `JUNK`, `BAD_VALUE`, `UNKNOWN_FIELD`, `FILE`, and two of 083's, each with the item's `field_key`: `NOT_SAVED` (the field is never kept: `reuse: never` or not stored, such as `legal.agreement`) and `NEEDS_JOB` (a field kept per job, sent with neither `saved_job_id` nor `company_key` nor a company question's job). Neither stops the batch.
- With `field_key` null, a wording the user already linked (to a catalog field or a custom one) saves to that field; otherwise the question gets its custom field (one per question, 083 D19).
- Company-specific wordings (083 D13's company pattern) are saved job-scoped with `company_key` and `saved_job_id`.

`PUT /v1/profile/fields/{key}` and `POST /v1/profile/wordings` are unchanged (083), but for one guard: a wording that reads its `yes_no` field's opposite ("Are you under 18?" for `age.over_18`, data-model 2.3 step 3) is never linked. `POST /v1/profile/wordings` and `PATCH /v1/profile/wordings/{id}` answer 422 `{"code": "NEGATED_WORDING"}` for it; `PUT /v1/profile/fields/{key}` and this route save the answer and skip the link. Job Catcher treats `NEGATED_WORDING` as done (the server matches that wording by its pattern each time, with `transform: "negate"`). Job Catcher uses `POST /v1/profile/wordings` with its pass to save a kept fill's wording: the source `form` sets `from_form: true`. This step adds one optional key to its body: `linked_by` (`rule` | `ai` | `you`), accepted only with the pass. Without it, the pass keeps 083's rule (`linked_by` = the source, `form`); from the app it is always `you`.

## 5. `POST /v1/profile/matcher-shadow` (new)

One report per page in shadow mode (research D42). Answers 204, or 409 `MATCHER_NOT_SHADOW` when the user's mode isn't `shadow`.

```json
{
  "system": "greenhouse",
  "host": "boards.greenhouse.io",
  "extension_version": "0.83.0",
  "boxes": [
    {"kind": "text", "legacy": "first_name", "field_key": "contact.first_name", "decision": "fill", "layer": "catalog_example", "score": 0.97, "agree": true, "cleaned": null},
    {"kind": "radio", "legacy": null, "field_key": "avail.relocate", "decision": "fill", "layer": "pattern", "score": 0.93, "agree": false, "cleaned": "open relocat austin tx"}
  ]
}
```

The server re-checks every box: it drops `cleaned` when `agree` is true, when `field_key` or the `legacy` key maps to a sensitive field, or when `answer_suggest.never_sent(cleaned, [])` is true; it rejects any key not listed in data-model 1.1 (422); and it cuts `boxes` to 200. Rate limit: 60 a minute per user.

## 6. Admin

| Method + path | Body | Response |
|---|---|---|
| GET `/v1/admin/profile-matcher` | | `{setting: {mode, pilot_users, ai}, breaker: {until, why} \| null, ai_today: {calls}, data_version, shadow: summary(7) \| null}`. PR 1 returns `breaker: null`, `ai_today: {calls: 0}` and `shadow: null`; PR 2 fills `breaker` and `ai_today.calls` (today's `boost_match` count from `allowance`); PR 4 fills `shadow`. |
| PUT `/v1/admin/profile-matcher` | `{mode?, pilot_users?, ai?}` | `{setting}`. `pilot_users` must be existing user ids. Turning `ai` on while no key is set gives 422 `NO_AI_KEY`. |
| POST `/v1/admin/profile-matcher/breaker/reset` | | `{breaker: null}`. Closes the breaker now. (PR 2) |
| GET `/v1/admin/profile-matcher/shadow` | `?days=7&system=` | `summary(days)`, filtered by system. (PR 4) |

The Admin page's existing settings area gets one card with these (frontend `pages/Admin`), in the style of the fill-rules card.

## 7. The autofill bundle (changed)

`GET /v1/autofill/bundle`:

- Every reply, including `{"changed": false}`, gains `"matcher": {"mode": "off" | "shadow" | "on", "index_etag": "…" | null, "ai": "off" | "on"}`. `index_etag` is null when the mode is `off`.
- When the user's matcher mode is `on` (section 1.4), the full bundle's `fields` gains derived fields, and two lists are added: `job_fields` and `needs_confirm` (data-model section 5). With `off` or `shadow` the bundle is 083's, plus `matcher`.
- Optional query `today` (ISO date `YYYY-MM-DD`, the user's own day; no length limit, anything else is ignored, never a 422): read only when the mode is `on`, for the derived age in `fields` and the day in the version. Used when it is within one day of the server's UTC date; otherwise (absent, not a date, or further off) the server's UTC date is used and the call never fails for it. With `off` or `shadow` it changes nothing.
- Nothing else in the bundle changes. The legacy keys (`profile`, `answers`, `taught`, ...) stay, because the legacy path and shadow mode still read them.

## 8. `POST /v1/fill-records` (changed)

Each box may carry `field_key` and `match_layer` (data-model 1.2). The server keeps `field_key` only when it is a catalog key or the word `custom`, and `match_layer` only when it is one of the listed values; anything else is stored as null. The fill-record admin view gains a breakdown of `verified_rate` by `match_layer`.

## 9. MCP tools

None change. `get_master_profile`, `get_apply_brief` and the apply tools keep reading the store through 083's service. Apply with Claude's page filling (`fill_page`) goes through Job Catcher, so it gets the new path when the user's mode is `on`.
