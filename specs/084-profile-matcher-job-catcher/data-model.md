# Data model: Career profile, step two (084)

**Spec**: [spec.md](spec.md) | **Decisions**: [research.md](research.md)

Step two adds one table, two columns and two settings. Almost everything else it needs is a data file shipped with the code, because matching rules should be reviewed by pull request like the catalog (research D34).

## 1. Database

One Alembic revision, `h084a1b2c3d4_profile_matcher.py`, with `down_revision = "g083a1b2c3d4"`. If another migration lands on `g083a1b2c3d4` first, re-point `down_revision` at the new head. Tests run on in-memory SQLite, so use `JSON`, not `JSONB`, as 083 does.

### 1.1 New table `profile_matcher_shadow`

One row per page Job Catcher filled in `shadow` mode (research D42). No answer values, ever.

| Column | Type | Notes |
|---|---|---|
| `id` | UUID, primary key | |
| `user_id` | UUID, FK `users.id` ON DELETE CASCADE, indexed | Whose page. Deleted with the account. |
| `system` | String(24) | `fillRecord.systemOf(url)`: `greenhouse`, `lever`, `workday`, `generic`, ... |
| `host` | String(255) | The page's host only (no path, query or port), as `fillRecord.hostOf`. |
| `extension_version` | String(16) | From the manifest. |
| `boxes` | JSON | List of box rows, below. At most 200. |
| `boxes_seen` | Integer | Count of rows. |
| `boxes_agree` | Integer | Rows where `agree` is true. |
| `created_at` | DateTime(timezone) | Server time. Indexed. Rows older than 30 days are deleted by the daily job `profile_matcher_shadow_purge`. |

A box row:

| Key | Type | Notes |
|---|---|---|
| `kind` | string | The scan kind (`text`, `select`, ...). |
| `legacy` | string or null | The legacy path's profile key or meaning for this box (`first_name`, `@m:...`, `site|...` becomes the word `site`, a taught box becomes `taught`), or null if it left the box. |
| `field_key` | string or null | The new path's field. A custom field is the word `custom`. |
| `decision` | string | `fill`, `check`, `ask`, `never`, `fallback`. |
| `layer` | string or null | The layer that decided. |
| `score` | number | Rounded to 2 places. |
| `agree` | boolean | True when both paths name the same field (by the catalog's `legacy.profile_keys`) or both left the box. |
| `cleaned` | string or null | The cleaned wording, **only** when `agree` is false, the field (either side's) is not sensitive, and `may_suggest`'s `never_sent` check passes. Otherwise null. |

### 1.2 New columns on `fill_box_outcomes`

| Column | Type | Notes |
|---|---|---|
| `field_key` | String(80), nullable | The catalog field Job Catcher filled from, or the word `custom`. Null on the legacy path. |
| `match_layer` | String(20), nullable | `user_wording`, `shared_wording`, `catalog_example`, `seed_wording`, `legacy_key`, `attribute`, `pattern`, `near`, `options`, `ai`, `chosen` (picked by the user in "Which is this?"), `legacy` (the new path's last layer, research D52). Null on the legacy path. |

Both are nullable, so every old row and every legacy-path record stays valid. `fill_records` intake (`POST /v1/fill-records`) accepts the two new keys per box and validates them against the catalog and the list above.

### 1.3 Settings (`AppSetting`, no migration needed)

**`profile_matcher`** (research D41):

```json
{"mode": "off", "pilot_users": [], "ai": "off"}
```

- `mode`: `off` | `shadow` | `pilot` | `on`. Missing row = `off`.
- `pilot_users`: list of user id strings, at most 50. Used only in `pilot`.
- `ai`: `off` | `on`. Missing = `off`.

What a user gets (`matcher_switch.mode_for(db, user)`):

| `profile_matcher.mode` | 083 `uses_store(user)` | In `pilot_users` | User's mode |
|---|---|---|---|
| any | false | any | `off` |
| `off` | true | any | `off` |
| `shadow` | true | any | `shadow` |
| `pilot` | true | yes | `on` |
| `pilot` | true | no | `shadow` |
| `on` | true | any | `on` |

In `pilot`, everyone not in the list runs `shadow`, so the owner gets comparison data from everyone while only their account uses the new path.

**`ai_model_health`** (existing, 060): gains the key `match_breaker`:

```json
{"match_breaker": {"until": "2026-12-16T05:00:00Z", "why": "auth", "noticed": true}}
```

`why` is `auth` (401 or 403: 1 hour) or `rate` (429: `Retry-After` or 60 seconds). `noticed` stops a second outage report for the same breaker.

### 1.4 Existing stores reused

- **`profile_wordings`** (083): unchanged. Confirmed matches are saved with `linked_by` `rule`, `ai` or `you` and `from_form: true` (research D33).
- **AI cache** (`ai_boost`'s cache table): a new helper name `match` (`HELPERS["match"] = "boost_match"`). Key: SHA-256 of `catalog.VERSION`, the cleaned wording and the sorted cleaned option labels, joined by `\n`. Value: `{"field_key": "...", "sure": true}` or `{"field_key": null}`. Kept 7 days (`ai_boost.CACHE_DAYS`, unchanged), then asked again.
- **Allowances** (`services/allowance.py`): a new kind `boost_match`, default 40 a day, added to `BOOST_KINDS`, named "Matching help for new questions". It also spends `boost_app_day` like every Smart boost call.

## 2. The matcher, exactly

This is the algorithm `RulesMatcher.match` implements. `tools/proto.py` is a working copy of it that passes all 112 vectors, and `tools/bank.py` runs it over Job Catcher's question bank (section 2.5).

### 2.1 Inputs

One `Question` per box:

```python
@dataclass(frozen=True)
class Question:
    id: str
    text: str                                   # the box's question, as scan.js read it
    options: tuple[str, ...] = ()               # choice labels, in page order
    site: str | None = None                     # host
    page_attrs: dict = field(default_factory=dict)  # 083's name, kept
    kind: str = "text"                          # scan.js kind
    attrs: dict = field(default_factory=dict)   # autocomplete, type, name, id, automation
    system: str | None = None                   # fillRecord.systemOf(url)
    company: str | None = None                  # the page's company name (one per resolve call, copied to each question)
```

`page_attrs` from 083 is read as `attrs` when `attrs` is empty, so old callers keep working.

### 2.2 Prepared once per process

- `C` = `clean_question(text)`; `T` = `C.split()` (a token list).
- For every concept phrase and every literal word in a pattern rule: `clean_question(phrase).split()`. A phrase that cleans to nothing (a stopword such as "your" or "what", or a word the cleaner strips such as "required") is skipped: it can never occur in `T`, so it neither helps nor blocks a rule. `tools/proto.py` does the same.
- The exact tables: the user's wordings (`cleaned → field_key`), shared wordings, catalog examples and labels (083 `catalog.example_field`), seed wordings (cleaned). A seed wording that cleans to a catalog example, or to a wording of another seed field, is a load error.
- The near pool: the token sets of every catalog example, label and seed wording (weight 0.88), and of the user's own wordings (weight 0.90).

### 2.3 Steps

0. **Attestation.** When the box `kind` is `checkbox` and `T` holds a token of `patterns.attest` (certify, attest, confirm, acknowledge, agree, consent, signature, sign, declare, swear), the result is `field_key = "legal.agreement"`, layer `pattern`, score 0.97, decision `never`, and no other step runs. The one exception: when an exact wording or a pattern rule names a field in `patterns.attest_except` (`consent.sms`), matching goes on as usual.
1. **Option sets.** Clean every option label. Drop labels that clean to a placeholder or a decline label (`option_sets_en.json` `placeholders`, `decline`). For each set: skip if fewer than `min` labels are left. Share = labels in the set's `labels` (cleaned) / labels left; for `yes_no_long`, share = labels whose first token is `yes` or `no` / labels left. The set is **detected** when share ≥ the set's `share`.
2. **Fits.** A field fits the box when all hold:
   - the field's `reuse` is `never` (these skip the check), or
   - the box `kind` is in `type_compat.fields[field]` if present, else in `type_compat.types[field.type]`; **and** no detected set is in `option_sets.veto[field.type]` or `option_sets.veto_fields[field]`.
   A custom field (not in the catalog) always fits.
3. **Exact.** In this order, the first hit wins: user wording (1.00, `user_wording`), shared wording (0.97, `shared_wording`), catalog example (0.97, `catalog_example`), seed wording (0.96, `seed_wording`), legacy key (0.95, `legacy_key`, as `ExactMatcher` does it). If the hit fits, it is the only candidate: go to step 9. A user or shared wording that reads its `yes_no` catalog field's opposite (`matcher.negated`, a true reversal only: a `negate` rule names the field for it, or no plain rule for the field reads it but one does once the negation words are taken out, with a negation word at most 3 tokens before a word that rule reads; or, when no plain rule for the field reads it even then and none reads the words before the first negation, a negation word at most 3 tokens before one of the field's own words (its plain rules' items, catalog examples and seed wordings, cleaned, common words left out); never a catalog example or seed wording of that field, and a negation elsewhere in the wording, such as "will not disqualify you", leaves it plain) is left out of the exact tables and of step 6's pool, so step 5 decides it with its transform; such a link is never made, shared or put in the match index either.
4. **Attributes** (layer 3), only when no exact hit fits:
   - each `attrs.autocomplete` token (space-separated) in `attributes.autocomplete`: that field, 0.95;
   - `attrs.type` in `attributes.input_type` (`email`, `tel`): that field, 0.90;
   - when `system` has an entry in `attributes.systems`: `attrs.id`, `attrs.name` and `attrs.automation` (after removing `strip_prefix` if the system has one) looked up in that system's `id`, `name` and `automation` maps: 0.97. A value that is only digits, or holds a UUID, is never looked up.
5. **Patterns** (layer 4). For each rule in `patterns_en.json`:
   - skip if `max_tokens` is set and `len(T) > max_tokens`;
   - an *item* is a `#concept` (any of its phrases) or a literal; an item is *present* when its cleaned token sequence occurs in `T` as consecutive tokens; record the positions it covered;
   - every `all` item present; at least one `any` item present (when `any` is given); no `none` item present;
   - **negation guard:** if any token of `T` is in `patterns.negation` (cleaned like `T`: "unwilling" is `unwill`; a word that cleans to more than one token, "can't" as `can t`, counts only as that whole sequence, never "can" alone, and the rule is skipped when any of its positions is not covered) and its position was not covered by an `all` or `any` item, skip;
   - when `only` is given: every position in `T` must be covered by an `all`, `any` or `only` item;
   - **strict fields** (`patterns.strict_fields`: the yes/no facts about the applicant where a look-alike has another answer): every position in `T` must be covered by an `all`, `any` or `only` item **or** by an item of `patterns.filler`. The filler item `{company}` stands for the tokens of `clean_question(company)` when a company was sent, and for nothing otherwise;
   - then: candidate (rule's `field`, rule's `score`, `pattern`, rule's `transform`).
6. **Near** (layer 5). For each entry in the near pool: skip unless the pivot words and number tokens of the entry equal those of `T` (pivots are 083's list); overlap = |entry ∩ T| / |entry ∪ T|; if overlap ≥ 0.60, candidate (field, weight × overlap rounded to 3 places, `near`).
7. **Options** (layer 6). For each detected set with `discover: true`: candidate (set's `field`, set's `score`, `options`).
8. **Drop** every candidate whose field doesn't fit (step 2), and every candidate for a strict field from a layer other than the four exact ones when `clean_question(text)` holds a token of `patterns.subjects` (the question asks about a spouse, a parent, a reference, a household...), and (spec 085, O3) every candidate for a field in `patterns.here_fields` (worked, applied, relatives or referred here: facts about THIS company) from a layer other than the user's, catalog and seed wordings when the question isn't about this company. That is read on the raw lower-case words of the sentence that asks (the first holding a "?"), not the cleaned tokens: an anchor is a phrase of `patterns.here_anchors` (here, us, this company / agency / organization, the page's company with or without its legal suffix from `company_suffixes`; with no company sent, a capitalised name after a `here_name_after` word), not counted after a `here_skip_after` word ("the US", "tell us", "list it here"), after "of" unless a `here_of` word stands before it ("employee of Larkspur" counts, "a competitor of Larkspur" does not), or before a `patterns.elsewhere` phrase or a possessive ("a Larkspur vendor", "Larkspur's clients"). A `here_anchored` field (worked, applied, relatives here) needs an anchor; referred by is dropped only when the question holds an `elsewhere` phrase (the company's name taken out first) and no anchor. The match index leaves shared wordings for here fields to the server. These drops also apply to the AI's answer (step 11).
9. **Score.** Per field keep the best candidate. Then:
   - if two or more different layers named the field, and the best one is not `near`, or two or more non-`near` layers did: +0.03;
   - for each detected set whose `field` is this field, when the best layer is not `options`: +0.02;
   - never above 0.99.
10. **Decide.** Rank fields by score. Let the best be `F` with score `s`. The rules below are read in order; the first that applies decides.
    - no candidates: `field_key = null`, decision `fallback` (or `unknown` when `C` is empty or the box kind is `file`);
    - `F.reuse == "never"`: `never`, at any score (a `never` field is never filled by any path, the legacy layer included);
    - `s < 0.75`: as "no candidates", whatever the runner-up (two weak guesses are no question for the user);
    - a runner-up of a different field with score ≥ `s - 0.05`: `ask`, with `runner_up` set;
    - `F.reuse == "offer"` (a custom field): `ask`;
    - `F` sensitive: `s ≥ 0.90` and the layer is one of `user_wording`, `shared_wording`, `catalog_example`, `seed_wording`, `legacy_key`, `attribute`, `pattern` → `fill`; otherwise `ask`;
    - `s ≥ 0.90`: `fill`; otherwise (`0.75 ≤ s < 0.90`): `check`.
11. **AI** (after the matcher, in `resolve`): questions at `fallback` go to the suggester when allowed (section 4). An AI answer sets `field_key`, layer `ai`, score 0.80 if sure else 0.60, decision `check` if sure else `ask`, and is then put through step 2's fit check (a misfit AI answer is dropped). The AI never answers a strict field (it is never offered one, and one named is dropped: research D50, Notes from the build), and a sure answer for a `reuse: never` field is `never`, as in step 10 (an unsure one names no field).
12. **Answer.** As 083's resolve: the user's answer for `field_key`, dropped if sensitive and unconfirmed. `transform: "negate"` is returned only for `yes_no` fields.

### 2.4 Output

```python
@dataclass(frozen=True)
class Match:
    id: str
    field_key: str | None
    layer: Layer | None
    score: float
    decision: Decision = "fallback"      # fill | check | ask | never | fallback | unknown
    transform: str | None = None         # "negate" or None
    runner_up: str | None = None         # the other field when decision is "ask"
    ai: AiStatus | None = None           # off | used | cache | busy | cap | timeout | failed | refused
    hint_sensitive: bool = False         # a sensitive field was a candidate, even if cut (never sent to the AI)
```

### 2.5 Job Catcher's question bank

`extension/test/questions/public-bank.json` (spec 057) holds 490 invented wordings, 275 of them look-alikes judged per invented applicant. Today's Job Catcher answers it with no wrong answer (`extension/test/questions/score.json`). `tools/bank.py` runs `tools/proto.py`, with a model of the kept `gate()`'s country rules (research D51), over the bank. At the time of writing it gives, for the scored meanings, 196 right, 0 wrong and 19 left; and for the 312 judged yes/no look-alike answers, 312 right and 0 wrong. The 19 left go to the AI when it is on, and to the legacy layer while it exists (research D52). The bank is a build gate: `backend/tests/test_profile_matcher_bank.py` runs `RulesMatcher` the same way and fails on any wrong answer.

`ExactMatcher` keeps returning `decision` `fill` for a hit and `fallback` otherwise, so 083 callers and tests are unchanged.

## 3. Data files

Shipped in `backend/app/profile/data/`, copied byte for byte from this spec's `data/`. Job Catcher gets what it needs through `GET /v1/profile/match-index` and never ships its own copy. Every file has `version` (an integer, bumped on every change) and `note`. The matcher's data version is the SHA-256 of the six files, used in the match-index ETag.

| File | Holds | Size now |
|---|---|---|
| `concepts_en.json` | `concepts`: name → list of phrases. About 75 concepts. | 7.2 KB |
| `patterns_en.json` | `negation`: words for the guard. `attest`, `attest_except`: step 0. `subjects`, `strict_fields`, `filler`: the strict-field rules (steps 5 and 8). `here_fields`, `here_anchored`, `here_anchors`, `here_skip_after`, `here_of`, `company_suffixes`, `here_name_after`, `here_not_names`, `elsewhere`: the employer drop (step 8; spec 085, O3; raw words, not cleaned). `rules`: list of `{id, field, all, any?, none?, only?, max_tokens?, score, transform?}`. 98 rules. | 26 KB |
| `attributes.json` | `autocomplete`: token → field. `autocomplete_ignored`: tokens never used (`on`, `off`, `new-password`, ...). `input_type`: `email`, `tel` → field. `systems`: system → `{id?, name?, automation?, strip_prefix?, from}`. | 6 KB |
| `option_sets_en.json` | `placeholders`, `decline`, `sets` (name → `{labels?, share, min, discover, field?, score?, fits_types}`), `veto` (type → set names), `veto_fields` (field → set names). | 9.7 KB |
| `type_compat.json` | `kinds`, `types` (catalog type → scan kinds), `fields` (field → scan kinds, overriding its type). | 1.8 KB |
| `seed_wordings_en.json` | `wordings`: field → list of wordings. 110 wordings. | 5.2 KB |
| `match_vectors.json` | Test cases only, not loaded by the app: `{id, question, kind, options?, attrs?, system?, company?, user_wordings?, shared_wordings?, expect: {field_key, decision, layer?, transform?}, note?}`. 112 cases. | 30 KB |

Load-time checks (each one a test too):

- every `field` named anywhere exists in the catalog and is stored or derived;
- every `#name` exists in `concepts`;
- every rule id is unique; `score` is between 0.80 and 0.99; `transform` is only `negate` and only on a `yes_no` field;
- every `strict_fields`, `here_fields` and `attest_except` entry is a catalog field, and every strict field is `yes_no`;
- every `veto` key is a catalog type; every `veto_fields` key is a catalog field; every set name used exists;
- every `type_compat.types` key is a catalog type or a 083 custom-field type (`write.CUSTOM_TYPES`, which adds `essay`), and every kind is a scan kind;
- no seed wording collides with a catalog example (section 2.2).

## 4. The AI fallback's message

Built by `suggest.build_messages(questions)`. One system message and one user message, the reply validated by a Pydantic schema.

- **System:** "You match job application questions to profile fields. Answer with JSON only." plus the list of allowed fields as `key: label` lines (non-sensitive catalog fields whose `store` is true or whose `derive` is set, 70 or so lines), plus "Use none when no field fits."
- **User:** a JSON list, one item per question: `{"n": 1, "q": "<wording after strip_pii>", "choices": ["<label>", ...]}`. Before `strip_pii`, the page's `company`, where the wording holds it, is replaced by "the company", so the same question at two employers shares one cache entry and the employer is not sent. At most 25 items. At most 20 choices each, each cut to 80 characters. Nothing else: no site, no company, no user, no answer.
- **Reply schema:** `{"answers": [{"n": 1, "field": "<key or none>", "sure": true}]}`. A `field` not in the allowed list counts as `none`. A missing `n` counts as `none` for that question.

Refusal before sending (`ai: "refused"`): `may_suggest` is false; the cleaned wording is empty; the box kind is `file`; or `hint_sensitive` is true (a sensitive field was among the candidates in steps 3 to 7, even if it was cut later).

## 5. The bundle's new parts

On every bundle reply, including `{"changed": false}`:

```json
"matcher": {"mode": "on", "index_etag": "\"3f9c...\"", "ai": "off"}
```

`mode` is the user's mode (section 1.3). `index_etag` is the current ETag of the user's match index, so Job Catcher refetches it only when it changes. `ai` is the switch as it applies right now (`off` while the breaker is open for a refused key; a rate limit's hold leaves it `on`, and resolve says `busy`).

When the user's matcher mode is `on` (section 1.3), the full bundle's `fields` also holds (with `off` or `shadow` the bundle is 083's, plus `matcher`):

- every **derived** field with a value (083 `read._derived_answer`), with `source: "derived"` and `confirmed` true only when every field it comes from is confirmed;
- and a new list **`job_fields`**: `[{field_key, value, value_text, saved_job_id, company_key, confirmed}]` for every job-scoped answer that passes `_fill_ok`. Job Catcher uses an entry only on a page whose saved job or company matches.

- and a new list **`needs_confirm`**: the field keys where the user has a sensitive answer that isn't confirmed yet (keys only, no values), so Job Catcher can say "Confirm this answer once in your profile" instead of "You haven't answered this yet".

`bundle_version` changes when `fields`, `job_fields` or `needs_confirm` change, as it does today.

## 6. Job Catcher's storage

| Key | Holds | Lifetime |
|---|---|---|
| `je_match_index` | The match index (contracts/api.md section 3) and its ETag. | Until the ETag changes. Cleared on sign-out. |
| `je_resolve_cache` | `{"<sha1 of cleaned wording + kind + sorted cleaned options + system + attrs + the page's company, lowercased>": {field_key, decision, layer, score, transform, runner_up, ai, at, ai_on?}}`, at most 2,000 entries, oldest dropped first. AI-made entries are kept too (their decision is already `check` or `ask`). A `fallback` carries `ai_on` (the bundle's `matcher.ai` when it was made) and is asked again once that differs; one the AI didn't get to (`busy`, `cap`, `timeout`, `failed`, `refused`) is never kept. | 24 hours each. Cleared when `je_match_index`'s ETag changes and on sign-out. |
| `je_answer_queue` | Unchanged rules (074), plus the new key prefixes `field:`, `wording:` and `form:` beside `profile:` (contracts/extension-messages.md section 3.4). | Until sent. |

No value from the profile is stored in either new key. The cache holds field keys and decisions only.

## 7. Values per type and box

`profile/values.js` `valueFor(field, entry, box, transform)` returns what the driver should put in the box, or `null` (leave it).

| Catalog type | Stored value (083 `write.coerce`) | Text, textarea, editable | Select, combobox, radio, buttons | Check box, check list, chips | Date, month |
|---|---|---|---|---|---|
| `text`, `long_text`, `essay` | string | the string | the string (option match picks) | null | null |
| `yes_no` | boolean | "Yes"/"No" | the choice that means yes or no (option match's yes/no rules); `negate` flips first | lone check box: ticked for yes, left for no | null |
| `choice` | string | the string | the string | the one matching choice | null |
| `multi_choice`, `list` | list of strings | joined with ", " | the first that matches | every matching choice | null |
| `number` | number, or `{value, unit}` | the number as text | the choice whose range or number holds it (`classify/years.js` does this for years today) | null | null |
| `money` | `{amount, currency, period}` | the yearly amount without separators. A box that asks per hour or per month (`pay.js`'s period words) is left for the user, as the gate's pay check does today | the range that holds the yearly amount (`pay.js`) | null | null |
| `date` | ISO date string, or words | `MM/DD/YYYY` when the box's placeholder or label shows that order, else ISO; words as typed | the matching month, day and year selects (split dates: the driver) | null | `YYYY-MM-DD` or `YYYY-MM` |
| `place` | `{text, ...}` | `text` | `text` | null | null |
| `self_id` | `{on, choices}` | null (never typed) | when `on`: the matching choice; when not `on`: the decline choice if the list has one, else null | a lone check box (such as `consent.sms`): ticked when `on`, left when not; a check list: when `on`, the matching choices | null |
| `languages` | list of `{language, level?}` or strings | names joined with ", " | the first name that matches | every matching name | null |
| `file` | (not in `fields`) | null | null | null | null |

Anything not in this table returns `null`, and the box is left with "You haven't answered this yet". The existing helpers (`pay.js`, `years.js`, `degree.js`, `languages.js`, `optionMatch.js`) are called from `values.js`; none of them changes.
