# Contracts: Career profile, step one (083)

Three layers: the Python profile service that every reader and writer calls, the new REST API under `/v1/profile`, and the old endpoints kept as adapters. Later steps plug in through the interfaces in section 5.

## 1. The profile service: `backend/app/profile/`

The package is new. Nothing outside it imports the five new models directly. Routers and services call these functions. Each function takes `db: AsyncSession` and the user id; routers own the commit, and functions only `flush` (the house rule in `services/MANIFEST.md`).

```
backend/app/profile/
  __init__.py        # re-exports the public functions below
  catalog.py         # load + validate catalog_v1.json; Field, Section; field(key) -> Field | CustomField
  catalog_v1.json
  clean.py           # clean_question(text, lang="en") -> str; legacy_key(text) -> str (the old normalizeQuestion)
  synonyms_en.json   # the shared synonym list (how old/age -> age; salary/compensation/pay/wage -> pay; ...)
  models.py          # ProfileCustomField, ProfileAnswer, ProfileAnswerHistory, ProfileWording, ProfileImportRun
  store.py           # low-level read/write of answers, history and wordings (the only writer)
  read.py            # the read API
  write.py           # the write API
  search.py          # search
  legacy.py          # adapters: legacy shapes <-> store (import, compat endpoints, write-back)
  migrate.py         # import (dry run / apply), write-back (rollback), CLI: python -m app.profile.migrate
  shared.py          # shared wording promotion (D9)
  switch.py          # uses_store(db, user) -> bool (AppSetting profile_store + users.profile_store_since)
  interfaces.py      # Matcher, FieldSuggester, LearningEvent (section 5)
```

### 1.1 Read API (`read.py`)

| Function | Returns | Replaces |
|---|---|---|
| `get_profile(db, user, *, include_sensitive: bool) -> ProfileView` | Every section with its fields. Each field has its answer (value, value_text, source, confirmed, last_used_at, use_count), job-scoped answers, `also_answers` (linked wordings) and `needs_look`. | GET application-profile + custom-answers + profile-facts, read together |
| `answer_for(db, user_id, field_key, *, saved_job_id=None, company_key=None) -> Answer \| None` | Job scope first when given, then everywhere. Derived fields are computed. Forgotten answers return None. | Scattered `p.<column>` reads |
| `values(db, user_id, keys: Iterable[str]) -> dict[str, Answer]` | Batch form of `answer_for`, one query | |
| `autofill_bundle(db, user) -> dict` | The same top-level keys as today's `build_bundle` (`changed, version, email, profile, answers, taught, promoted, history, years_experience, resume, ...`), built from the store, plus two additive keys Job Catcher ignores until step 2: `catalog_version` and `fields` (`{field_key: {value, value_text, source, confirmed, scope, company_key}}`) | `services/autofill_bundle.build_bundle` |
| `bundle_version(db, user) -> str` | A hash of `BUNDLE_SHAPE="083"`, `contact.email`, `max(updated_at)` and count of answers and user wordings, the taught count and newest change, the master and usual résumé stamps | `services/autofill_bundle.bundle_version` |
| `master_profile_text(db, user) -> str` | The same text layout as today's `profile_text`, built from the store. It never includes sensitive fields or forgotten answers. Email comes from `contact.email`. Each answer line ends with `[id: <answer uuid>]` so Claude can call `edit_fact` on it. | `services/master_profile.profile_text` |
| `tailoring_context(db, user) -> TailoringContext` | Names (goes-by and for-file), contact line, links, master résumé, skills, non-sensitive answers | Name and contact reads in cover_letters / apply_resume / apply_tailor |
| `search_settings(db, user, *, track=None, bot=None, mission=None) -> Effective` | The same `Effective` as `effective_settings.resolve` today, with the profile floor read from `pay.expected` and place, radius, remote, avoid and skip read from `wants.*`. Overrides keep their order (bot → type → profile; a mission's `min_pay` as today). | `effective_settings.load_profile` + `resolve` |
| `experience(db, user_id) -> Experience` | The master résumé (`master_resume()`), its parsed history, years, skills | Direct `is_active` reads used for history (D12) |
| `ai_safe_answers(db, user_id) -> list[Answer]` | Non-sensitive, non-forgotten, non-secret answers: the only list an AI or Claude may be shown | `without_personal(without_secrets(...))` |
| `personal_details(db, user) -> list[str]` | The strings to strip before any AI call (names, emails, phones, address lines) | `ai_boost._personal` |

`ProfileView`, `Answer`, `Experience` and `TailoringContext` are frozen dataclasses in `read.py`.

### 1.2 Write API (`write.py`)

All writers go through `store.save_answer`, which writes history, keeps `legacy_keys`, applies the rules in research D1, D13, D14 and D15, and touches `updated_at` (which moves the bundle version).

```python
async def set_answer(
    db, user_id, field_key: str, value: Any, *,
    source: Literal["you","form","claude","resume","account","import","restore","derived"],
    saved_job_id: UUID | None = None,
    company_key: str | None = None,       # required when the field's reuse is "job" and no saved_job_id
    wording: str | None = None,           # the question as asked; links it (user wording, linked_by you/form)
    site: str | None = None,              # host; goes to wording.sites_seen
    options: list[str] | None = None,
    widget: str | None = None,
    legacy_key: str | None = None,        # appended to legacy_keys
) -> AnswerChange                          # {answer, changed: bool, previous_value, history_id}
```

Rules, all enforced in `set_answer`:

1. The scope comes from the field. `reuse="job"` means job scope, and both `saved_job_id` and `company_key` are needed (company_key is derived from the saved job when omitted). `reuse="never"` raises `NotSaved`. Every other reuse value means `everywhere`. Callers cannot pick the scope (D1).
2. Source `claude` never replaces an answer whose source is `you`, `form` or `import`. It returns `changed=False`. It also never re-adds a forgotten answer.
3. Source `you`, `form` or `restore` sets `confirmed_at = now` and clears `needs_look`. Sources `claude`, `resume` and `account` leave it null. `import` keeps whatever the legacy row implied (data-model section 9).
4. A sensitive field saved unconfirmed gets `needs_look = "unconfirmed_sensitive"`.
5. The same value again only bumps `seen_count` (spec 060 behaviour). It writes no history.
6. Saving a value un-forgets the answer.
7. Saving `age.birth_date` recomputes `age.over_18` and `age.over_21` (source `derived`).
8. A value that `secret_answers.is_secret_answer` flags, or that `has_page_break_words` flags, is refused with `SecretAnswer` / `JunkAnswer`. Today's endpoints refuse them too.
9. The value is validated against the field type, and `value_text` is computed. Money is `{amount: int>0, currency: ISO-4217, period: "year"|"hour"|"month"}`.

Other writers:

| Function | Does |
|---|---|
| `forget_answer(db, user_id, field_key, *, saved_job_id=None, company_key=None)` | D15 |
| `confirm_answer(db, user_id, answer_id)` | Sets `confirmed_at` and clears `unconfirmed_sensitive` |
| `restore(db, user_id, history_id)` | Puts that history row's old value back, with source `restore` |
| `mark_used(db, user_id, *, answer_ids=(), legacy_keys=(), field_keys=())` | `use_count += 1`, `last_used_at = now` |
| `link_wording(db, user_id, text, field_key, *, site=None, from_form: bool, linked_by)` | Upsert on `(user_id, cleaned)`. Re-linking to another field moves it. |
| `unlink_wording(db, user_id, wording_id)` | Deletes the user's row (shared rows can't be deleted by users) |
| `create_custom_field(db, user_id, label, *, type, reuse, sensitive=False, options=None, created_from) -> CustomField` | |
| `merge_fields(db, user_id, from_key: custom key, into_key)` | Moves wordings and answers. A clash keeps the newer answer and sends the other to history (`reason="merge"`). Sets `merged_into`. |
| `resolve_needs_look(db, user_id, answer_id, action: "keep"\|"change"\|"delete", value=None)` | |

### 1.3 Search (`search.py`)

`search(db, user_id, q: str, *, limit=20, include_values=True) -> list[Hit]`

`Hit = {field_key, label, section, match: "label"|"wording"|"synonym"|"value"|"example", matched_text, answer (value_text, source, confirmed) | None, score}`

- Cleans `q` with `clean_question`, then scores each candidate. Field label exact = 1.0. User wording exact = 0.95. Catalog example or shared wording exact = 0.9. Prefix = 0.8. Token overlap (Jaccard on cleaned tokens) times 0.7. Value contains `q` = 0.6 (only for non-sensitive fields, or when `include_values` and the caller is the user).
- One hit per field, keeping the best score, sorted by score then section order. Custom and essay fields are included. Merged and forgotten fields are not.
- Pure Python over at most a few thousand rows per user, with no new index needed. The query loads the user's wordings once (a cached catalog index plus one SELECT).
- Test vectors: "address" → `address.line1` first; "how old" → `age.years`; "veteran" → `selfid.veteran`; "salary" → `pay.expected`; "how did you hear" → `app.how_heard`; a custom question's own wording → that custom field.

### 1.4 The cleaner (`clean.py`)

`clean_question(text, lang="en")`:

1. Unicode NFKC, then casefold.
2. Fold accents (NFKD, drop combining marks).
3. Drop leading numbering (`^\s*(\d+|[a-z])[\).:-]\s+`), `(required)`, `required`, `optional`, and `*`.
4. Replace everything but `\p{L}\p{N}` and spaces with a space (non-Latin letters are kept: D6).
5. Drop filler words (`synonyms_en.json` → `filler`: what, is, are, you, your, please, do, does, the, a, an, of, to, for, in).
6. Apply synonyms (multi-word first).
7. Light stemming (`ing|ion|ions|ed|es|s` endings on words longer than 4 letters).
8. Collapse spaces and cut to 255 characters.

Pivot words (`not, never, no, now, future, current, previous` and numbers) are never dropped.

`legacy_key(text)` is exactly today's `apply_learn.normalize` plus `cleanQuestion`'s numbering step, so the adapters compute the same keys Job Catcher sends. The vectors live in `backend/tests/data/clean_vectors.json` (input, `clean_question`, `legacy_key`). Step 2 runs the same file against the JavaScript copy.

## 2. New REST API: `backend/app/api/v1/profile.py`, prefix `/v1/profile`

Auth: `get_user_or_pass` (the app and Job Catcher's pass), as `/v1/users/me/application-profile` uses today. Admin routes use the admin dependency. Every route answers 409 `{"code": "PROFILE_STORE_OFF"}` when `uses_store(user)` is false, except `GET /catalog`. A missing field key gives 404 `UNKNOWN_FIELD`. A bad value gives 422 with `{"code": "BAD_VALUE", "field": key, "expected": type}`.

| Method + path | Body / query | Response |
|---|---|---|
| GET `/v1/profile` | `?sensitive=true` (default true for the app) | `ProfileView` as JSON: `{catalog_version, sections:[{id,label,fields:[{key,label,type,sensitive,reuse,answer?,job_answers[],also_answers[{id,text,sites_seen,linked_by}],needs_look?}]}], needs_look_count}` |
| GET `/v1/profile/catalog` | `If-None-Match` | The catalog JSON with its cleaned examples, plus an ETag (304 when unchanged) |
| GET `/v1/profile/search` | `?q=&limit=20` | `{hits: Hit[]}` |
| GET `/v1/profile/fields/{field_key}` | | One field as in `GET /v1/profile`, plus `history` (the last 20) |
| PUT `/v1/profile/fields/{field_key}` | `{value, saved_job_id?, company_key?, wording?, site?, options?, widget?}`. Source is `you` from the app and `form` with Job Catcher's pass. | `{answer, changed, previous_value}` |
| DELETE `/v1/profile/fields/{field_key}` | `?saved_job_id=&company_key=` | 204 (forget) |
| POST `/v1/profile/answers/{answer_id}/confirm` | | `{answer}` |
| POST `/v1/profile/history/{history_id}/restore` | | `{answer}` |
| POST `/v1/profile/used` | `{answer_ids?: [], field_keys?: [], legacy_keys?: []}` (≤200) | 204 |
| POST `/v1/profile/wordings` | `{text, field_key, site?}` | `{wording}`. Re-linking moves it. |
| PATCH `/v1/profile/wordings/{id}` | `{field_key}` | `{wording}` |
| DELETE `/v1/profile/wordings/{id}` | | 204 |
| POST `/v1/profile/custom-fields` | `{label, type, reuse?, options?}` | `{field}` |
| POST `/v1/profile/custom-fields/{key}/merge` | `{into}` | `{field}` (the target) |
| POST `/v1/profile/resolve` | `{questions:[{id, text, options?, site?}]}` (≤100) | `{matches:[{id, field_key \| null, layer: "user_wording"\|"shared_wording"\|"catalog_example"\|"legacy_key"\|null, answer?}]}`. Step one is exact matching only. The `Matcher` (section 5) replaces it in step 2 with the same shape. |
| GET `/v1/profile/needs-look` | | `{items:[{answer, field, reason}]}` |
| POST `/v1/profile/needs-look/{answer_id}` | `{action: "keep"\|"change"\|"delete", value?}` | `{answer \| null}` |
| GET `/v1/profile/import-summary` | | The user's newest `apply` run: `{counts, finished_at}`. The step-3 screen shows it as "N answers moved, N joined a shared field, N need a look". |
| POST `/v1/admin/profile-import` | `{mode: "dry_run"\|"apply"\|"rollback", user_id?: uuid}` | `{run_ids: [...]}`. Runs in the background for all users. |
| GET `/v1/admin/profile-import/{run_id}` | | The run row, with its report |
| PUT `/v1/admin/profile-store` | `{mode: "off"\|"shadow"\|"on"}` | `{mode}` |

## 3. Old endpoints, kept as adapters

When `uses_store(user)` is true, each of these reads and writes the store through `legacy.py`. When it is false, today's code runs unchanged. The response shapes don't change, so the extension and frontend need no change.

| Endpoint (file:line today) | Adapter behaviour when on |
|---|---|
| GET `/v1/users/me/application-profile` (`api/v1/users.py:93`) | `legacy.profile_row(store)` → `ApplicationProfileSchema`: each column from the field whose `legacy.column` names it. `desired_salary` = `pay.expected` converted to a yearly amount (`bots/config.yearly`), rounded. `sensitive_answers` is rebuilt from `selfid.*` and `consent.sms`. |
| PUT `/v1/users/me/application-profile` (`users.py:107`) | Each field sent → `set_answer(field, value, source = "form" if pass else "you")`. `desired_salary` sets `pay.expected = {amount, "USD", "year"}`. `rescore.after_change` is still queued. |
| POST `/v1/users/me/application-profile/from-resume` (`users.py:131`) | Fills only empty fields, with source `resume` (unconfirmed). Reads the master résumé (D12). |
| GET / PUT `/v1/users/me/looking-for` (`api/v1/looking_for.py:27`, `:54`) | `wants.*` and `pay.expected` (min_pay) |
| GET `/v1/users/me/custom-answers` (`users.py:179`) | `legacy.custom_answer_rows(store)`: one row per (answer, legacy key). A legacy key is each key in `legacy_keys`; otherwise the computed key (`@<profile_key>` for a catalog field with one, `legacy_key(label)` for a custom field, `site|…` for a job-scope answer, `essay|…` for an essay). `source` maps as `claude` → "claude" and everything else → null. Profile-column fields are excluded, exactly as today. |
| PUT `/v1/users/me/custom-answers` (`users.py:192`) | Each item → `legacy.key_to_field(question_key, question_text)` (data-model section 9) → `set_answer(..., legacy_key=question_key, wording=question_text, site=host, options, widget)`. `confirmed=true` only bumps `seen_count`. The response echoes the items in today's shape. |
| POST `/v1/users/me/custom-answers/used` (`users.py:275`) | `mark_used(legacy_keys=...)` |
| DELETE `/v1/users/me/custom-answers/{question_key}` (`users.py:303`) | Find the answer by `legacy_keys` or the computed key → `forget_answer` |
| GET `/v1/profile-facts` (`api/v1/apply.py:701`) | Answers whose `source_detail` starts with `profile_facts:`, or whose source is `you`/`claude` from chat, shaped as facts: `{id: answer id, question: newest wording or label, answer: value_text, saved_job_id}` |
| PATCH / DELETE `/v1/profile-facts/{id}` (`apply.py:712`, `:726`) | Accept an answer id, or an old fact id resolved through `source_detail` → `set_answer(source="you")` / `forget_answer` |
| GET `/v1/autofill/bundle` (`api/v1/autofill.py:45`) | `read.autofill_bundle`. See the bundle rules below. |
| POST `/v1/autofill/taught` and PATCH / DELETE `/v1/autofill/taught/{id}` (`autofill.py:139`, `:222`, `:243`) | Still write `taught_fields` (site hints), and also set `field_key`. A typed `answer` is also saved with `set_answer(source="form", wording=fingerprint label, site)`. |
| POST `/v1/autofill/promoted` (`autofill.py:434`) | Unchanged |
| GET `/v1/users/me/export` (`users.py:376`) | Adds a `profile` block: answers, history, wordings and custom fields. The legacy blocks are kept and built from the store. |

### Bundle rules when the store is on

1. `email` = `contact.email` (D11).
2. `profile` = `legacy.profile_row` (as above). `desired_salary` comes from `pay.expected`, so pay is one figure (D2).
3. `answers` = for each non-forgotten, non-junk, non-secret answer of a stored field that has no profile column:
   - one entry per user wording linked to its field (`question_key = legacy_key(original)`, `question_text = original`),
   - plus one entry per `legacy_keys` value,
   - plus the computed `@key` for catalog fields that have one.

   Each entry carries `answer: value_text`, plus `options`, `source` and `updated_at`. **Facts now reach Job Catcher this way.**
4. `site|` entries are emitted only for job-scope answers (`company_key` as the site). Pay is never one of them, so the old "this site's answer beats the profile for pay" path (`resolve.js:679`) has nothing to read (D2).
5. `history` and `years_experience` come from the master résumé. `resume` (the file stamp) stays the usual résumé (D12).
6. `taught` is unchanged. `promoted`, `ai_writing`, `smart_boost` and `rules` are unchanged.
7. Two keys are added: `catalog_version` and `fields`.
8. The bundle is capped at 2,000 answer entries, newest used first. It logs a warning when the cap cuts any.

## 4. MCP tools (`backend/app/mcp_server.py`)

Names and signatures stay the same.

| Tool (line) | Change |
|---|---|
| `get_master_profile` (`:349`) | `read.master_profile_text` |
| `get_apply_brief` (`:747`) | `apply_runs.brief` (`:2012`) reads `master_profile_text`, and `ai_safe_answers` instead of `facts()` |
| `add_fact` (`:1724`) | Unchanged until confirmed. On confirm (`services/actions/profile.py:49`): the question is matched to a field through `legacy.key_to_field`, else a custom field is made → `set_answer(source="you", wording=question)`. The user confirmed in the app, so the answer is confirmed. The 300 cap (`MAX_FACTS`) no longer applies to the store. |
| `edit_fact` (`:1733`) | `fact_id` may be an answer id or an old fact id. On confirm → `set_answer(source="you")`. `_own_fact` (`profile.py:83`) checks ownership through the store. |
| `user_said` (`:972`) | `record_answers` saves the user's chat answers with `set_answer(source="you", saved_job_id=run.saved_job_id, wording=question)`, and a take-back calls `forget_answer`. `decide` → `apply_learn.learn` saves with source `claude` (rule 2 keeps it from overwriting). |
| `build_letter` (`:1604`), `build_resume` (`:1588`), `match_job` (`:1580`), `start_apply_for_me` (`:1660`) | Name and contact from `tailoring_context`. The master résumé is unchanged. |
| `list_bots` (`:1531`), `run_bot` (`:1538`), `get_scout_brief` (`:507`), `report_job` (`:574`) | Search settings via `read.search_settings` |

## 5. Interfaces later steps plug into (`profile/interfaces.py`)

Step one defines these and ships the simplest working implementation of each, so later steps replace an implementation without changing callers.

```python
class Matcher(Protocol):           # step 2 (rules matcher). Step one: ExactMatcher.
    async def match(self, db, user_id, questions: list[Question]) -> list[Match]: ...
    # Question = {id, text, options?, site?, page_attrs?}; Match = {id, field_key|None, layer, score}

class FieldSuggester(Protocol):    # step 2+ AI fallback (D4). Step one: NullSuggester (always None).
    async def suggest(self, wording: str, options: list[str], allowed: list[str]) -> str | None: ...
    # Receives only the wording and choice labels. Callers must first check
    # services/answer_suggest.never_sent(wording, options) and the field's `sensitive` flag;
    # either one true means it is never called.

LearningEvent = Literal["answer_saved","answer_changed","wording_linked","job_outcome","resume_kept"]
async def emit(db, user_id, event: LearningEvent, payload: dict) -> None: ...
    # Step one: writes nothing but a debug log. Step 4 (learning loop) subscribes here.
```

The intake screens (step 3) need nothing new. They use `GET /v1/profile`, `PUT /v1/profile/fields/{key}` and `GET /v1/profile/import-summary`. The `wants.mode` field is already in the catalog.
