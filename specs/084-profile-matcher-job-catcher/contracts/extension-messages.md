# Contracts: Career profile, step two (084): Job Catcher

**Spec**: [../spec.md](../spec.md) | **Server side**: [api.md](api.md) | **Data model**: [../data-model.md](../data-model.md)

This file is the contract between Job Catcher's parts (page frames, background, panel) for the new path, and what each part may store. Message names follow the existing `{type: "...", ...}` style handled in `background.entry.js`. Every message below is new unless it says "changed". When the user's `matcher.mode` is `off`, none of the new messages is sent and nothing here changes behaviour.

## 1. Which path a fill takes

At the start of `fill()` in `autofill.entry.js`, after `getAutofillCopy`:

```js
const mode = copy.matcher?.mode || "off";   // from the bundle (api.md section 7)
// "off"    → the legacy path, exactly as today.
// "shadow" → the legacy path, then shadow.run(...) (section 5). Fills nothing more.
// "on"     → the new path (section 2).
```

`copy.matcher` is kept with the autofill copy (`je_autofill`) and refreshed with it every 60 seconds and on `refreshAutofillCopy`, so turning the switch off reaches every browser within a minute.

## 2. The new path, step by step

For each frame's scan (unchanged `scan.js` descriptors):

1. **Kept first.** Taught boxes and shared fill rules (072) for this page are applied exactly as today (`session.fillKnown`). Boxes they fill are not matched.
2. **Local match.** `profile/match.js` `matchLocal(box, index)` cleans the box's question with `profile/clean.js`, looks it up in the index's `wordings`, and checks the fit (`type_compat`, option-set vetoes) exactly as data-model 2.3 steps 1 to 3. Before the lookup it steps aside for a possible statement: a `checkbox` whose cleaned question holds a word of the index's `attest` list gives `null`, unless the exact hit's field is in `attest_except` (the server then runs step 0). A hit that fits gives `{field_key, layer, decision: "fill"}`, or `never` for a field the catalog marks never filled. Anything else gives `null` ("ask the server").
3. **Server match.** All boxes with `null` go in one `resolveQuestions` message (section 3.2) to the background, which checks `je_resolve_cache`, sends the rest to `POST /v1/profile/resolve`, and answers. Pages with more than 100 such boxes are sent in calls of 100.
4. **Decide.** Per box: `fill` and `check` → get the value (step 5); `ask` → leave it, row `unsure_match` with the two choices; `never` → leave it, row `never_fill`; `unknown` → leave it, row `new_question`; `fallback`, and every box whose server call failed or timed out → the legacy layer (step 4a).
4a. **Legacy layer** (research D52). Today's `resolve(field, copy)` and `gate()`, unchanged. A fill is recorded with `match_layer: "legacy"` and shows the row today's path shows; a skip shows today's reason, or `new_question` when today's path gives none.
5. **Value.** `profile/values.js` `valueFor(field, entry, box, transform)` with `entry` from `copy.fields[field_key]`, else the matching `copy.job_fields` entry, else none. No entry: row `no_answer`, or `confirm_sensitive` when the field is sensitive and the user has an answer the bundle left out (the index's `fields[key].sensitive` and the bundle's `needs_confirm` list, section 6).
6. **Gate.** The existing `gate()` runs on every value before it is typed (pay, legal, `choiceSafety`, `secrets`). The decision handed to it has `key` = the field's first `legacy.profile_keys` entry from the catalog (sent in the index's `fields[key].legacy_key`, section 6), or the `not_` form under `negate` (`legacy_not_key`), or the catalog key when the field has none; `values: [the formatted value]`; `source: "profile"`. `copy.values` is built by `profileValues` exactly as today (research D51). A gate refusal is the same row as today.
7. **Fill.** `fillOne` and the drivers, unchanged. The fill record box gets `field_key` (or `custom`) and `match_layer` (data-model 1.2).
8. **Report.** `fillStatus` and `sessionUpdate` carry the rows (section 4) to the panel, as today.

The local step fills before the server answers, so the name, email and phone boxes fill as fast as today. The server's answers fill the rest when they arrive (within the 8 second limit). A box the user has started typing in is never filled by a late answer (the existing `userEdit` check).

## 3. Messages to the background

### 3.1 `getMatchIndex`

Frame → background. `{type: "getMatchIndex"}` → `{ok: true, index}` or `{ok: false, why: "off" | "signed_out" | "offline"}`.

The background keeps the index in `je_match_index` with its ETag. When `copy.matcher.index_etag` differs from the stored one, it fetches `GET /v1/profile/match-index` with `If-None-Match`, stores the new index, and clears `je_resolve_cache`. One fetch at a time (a promise shared by concurrent callers).

### 3.2 `resolveQuestions`

Frame → background.

```js
{
  type: "resolveQuestions",
  ai: true,                      // false in shadow mode
  system: "greenhouse",          // fillRecord.systemOf(location.href)
  site: "boards.greenhouse.io",
  company: "Larkspur",           // the saved job's company, else the page's (as the bundle's job lookup finds it), else null
  saved_job_id: null,            // the saved job open in the tab, if any
  company_key: "larkspur",       // its company key, if known
  questions: [{id, text, options, kind, attrs: {autocomplete, type, name, id, automation}}]
}
```

Answer: `{ok: true, matches: [...as api.md section 2...], ai: "off"}` or `{ok: false, why: "timeout" | "offline" | "error"}`.

The background: looks up each question in `je_resolve_cache` (key in data-model 6); sends the misses in one request with an 8 second `AbortController` timeout (the server's AI part stops at 5 seconds, so its answers arrive in time); stores each answer in the cache **without** its `answer` part (no values in the cache); and returns matches with answers. A cache hit has no answer, so the frame takes the value from `copy.fields` (step 5), which is the same data.

Attributes sent are only those five, each cut to 200 characters. Placeholder text, help text and the page's other text are never sent.

### 3.3 `profileAnswersNoticed`

Frame → background, in place of `answersNoticed` and `profileNoticed` on the new path, at the same moments (the user moved on from a box; the page was submitted). Never during an Apply with Claude run (as today).

```js
{
  type: "profileAnswersNoticed",
  site, companyKnown, savedJobId, companyKey,
  kept:    [{field_key, wording, layer}],                         // fills the user kept unchanged
  typed:   [{field_key, wording, value, options, kind, widget}],  // a named field the user typed or changed
  chosen:  [{field_key, wording}],                                // picked in "Which is this?"
  unknown: [{wording, value, options, kind, widget}]              // a question no field covers
}
```

The background turns these into queue entries (section 3.4):

- `kept`: link the wording (`POST /v1/profile/wordings`, `linked_by` = `rule` for layers 3 to 6, `ai` for `ai`). Not sent for layers 1 and 2 (already the user's or shared). Only once per wording per day.
- `typed` for a field with **no** answer in the copy: save it (`PUT /v1/profile/fields/{key}` with the wording).
- `typed` for a field whose answer **differs**: hold it for the panel's existing "Update your profile?" tap (as `profileNoticed` does today, research D49), then save on the tap.
- `chosen`: link the wording with `linked_by: "you"`.
- `unknown`: one `POST /v1/profile/form-answers` batch per page.

### 3.4 Queue entries (changed: new kinds)

`background/answerQueue.js` keeps its rules (one entry per key, newest wins, owner, `QUEUE_MAX`). It gains three key prefixes beside 074's `profile:`:

| Key | Holds | Sent as |
|---|---|---|
| `field:<field_key>` | `{value, question_text, options?, widget?, host}` | `PUT /v1/profile/fields/{field_key}` |
| `wording:<cleaned>` | `{field_key, question_text, linked_by, host}` | `POST /v1/profile/wordings` |
| `form:<cleaned>` | `{question_text, value, options?, kind, widget?, host, company_key?, saved_job_id?}` | batched into `POST /v1/profile/form-answers` (50 per call) |

The queue's kept-keys list (`MORE`, today `options`, `widget`, `host`) gains `field_key`, `linked_by`, `kind`, `company_key` and `saved_job_id`, so the new entries keep them. `withoutSecrets` runs on every `field:` and `form:` value before it is queued, as it does today. An entry the server answers with `SECRET`, `JUNK` or `BAD_VALUE` is dropped, not retried.

### 3.5 `matcherShadow`

Frame → background: `{type: "matcherShadow", report}` with the report in api.md section 5. The background posts it once (no queue, no retry: a lost shadow report doesn't matter).

## 4. What the panel shows (changed)

The panel's data keeps today's shape: `session.report()` sends filled boxes in `entries` and boxes for the user in `need_you` (`[{reason, key, kind, label, options?, required?, flag?}]`), and `Apply.tsx` shows each `need_you` item by `WHY[need.reason]`. This step adds these `reason` values to `WHY`, and one optional key, `choices`, on `unsure_match` items. `key` is the catalog field key.

| `reason` | Panel text (`Apply.tsx` `WHY`) | When |
|---|---|---|
| (none: an `entries` row) | the field's label ("Email") | `fill` |
| (none: an `entries` row with `unsure: true` and `check_note: "Filled. Please check"`) | "Filled. Please check" | `check` (from near, options or the AI). The box is filled and listed in `entries` only, marked to check; the panel shows it with the rows to check (as it shows today's unsure fills), never under Need you. No `check_match` item is sent (`WHY.check_match` stays, unused). |
| `unsure_match` | "Not sure which answer this asks for" | `ask`. `choices`: the field and the runner-up as `[{field_key, label}]`, plus "Something else". |
| `confirm_sensitive` | "Confirm this answer once in your profile" | a sensitive field whose answer isn't confirmed |
| `no_answer` | "You haven't answered this yet" | a named field with no value |
| `never_fill` | "You fill this one" | `never` |
| `new_question` | "New question" | `unknown`, `fallback` that the legacy layer didn't fill either, or a value `valueFor` can't place |

Existing reasons from `gate()` (pay, legal, choice safety, secrets) are unchanged.

**"Which is this?"** Tapping an `unsure_match` row shows its `choices`. Picking a field sends `{type: "fillChosen", box, field_key}` to the frame, which fills the box from `copy.fields` (or shows `no_answer`) and adds the box to `chosen` in the next `profileAnswersNoticed`. "Something else" leaves the box; the answer the user then types goes in as `unknown`. The fill record's `match_layer` for that box is `chosen`.

A `confirm_sensitive` row links to the web app's profile page for that field (`/me/profile#<field_key>`, which step 3 builds; until then, the existing Me page that holds the answer).

## 5. Shadow mode

`profile/shadow.js` `run(scan, legacyRows, index)` after the legacy fill finishes:

1. For every box the legacy path saw: the legacy key (`legacy` in data-model 1.1).
2. `matchLocal` for each box, then one `resolveQuestions` with `ai: false` for the rest.
3. `agree` per box: true when the new field's catalog `legacy.profile_keys` include the legacy key (the index's `legacy_keys`), or both left it.
4. `cleaned` only where `agree` is false and the field on either side isn't sensitive (the server checks again).
5. One `matcherShadow` message. Nothing is filled, saved or shown.

Shadow never delays the legacy fill: it starts after the legacy path's `fillStatus` is sent, and a failure is logged and ignored.

## 6. Storage keys

| Key | Area | Holds | Notes |
|---|---|---|---|
| `je_autofill` (changed) | local | The bundle, now with `matcher`, `fields` (with derived), `job_fields`, and `needs_confirm`: the field keys whose answer exists but is sensitive and unconfirmed (no values). | `needs_confirm` is added to the bundle by `read.autofill_bundle` when the user is on the store. |
| `je_match_index` (new) | local | `{etag, index}` | Cleared on sign-out and account switch. |
| `je_resolve_cache` (new) | local | data-model section 6 | Cleared on sign-out, account switch, and index change. |
| `je_answer_queue` (changed) | local | New key prefixes (section 3.4) | |

Nothing here stores a profile value outside `je_autofill` and the queue, which already hold them today.

## 7. Release

The version that ships the new path (0.83.0 if nothing else ships first) adds one line to `extension/release-notices.txt`: `0.83.0: Job Catcher can now recognise the same question asked in different words. It stays off until it's switched on for your account.` The manifest's permissions don't change.
