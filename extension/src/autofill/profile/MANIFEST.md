# Profile matcher client Manifest (`extension/src/autofill/profile/`)

Spec 084: Job Catcher's side of the answer matcher. It names the career
profile's field a box asks for (exact wordings at once from a per-user
index, everything else from `POST /v1/profile/resolve`), formats the
profile's answer for the box, and learns what the user keeps, types or
picks. Used only when the bundle's `matcher.mode` is `on` (`shadow` only
compares, after today's fill); with `off` every fill is today's, and the
`classify/` modules it replaces stay for that path (research D38).

**Rule:** `clean.js`, `matchIndex.js`, `match.js` and `values.js` are pure:
no `chrome.*`, no DOM, unit-tested. `resolveClient.js`, `save.js` and
`shadow.js` are pure too: the message to the background is handed in as
`send`. Nothing here sends a value, a label or a question's words to any
log or report; the fill record gets a catalog key (or `custom`) and a layer.

| Module | Does | Depends on |
|---|---|---|
| `clean.js` | `cleanQuestion(text)`: 083's `clean_question` (backend `profile/clean.py`), the index's key, with the app's own `synonyms_en.json` (imported with a `json` type, so plain Node reads it: `npm run score:084`). `legacyKey(text)`: today's `normalizeQuestion`. Tests: `test/profile-clean.spec.js` on 083's `clean_vectors.json`. | `classify/question.js`, `classify/answers.js` |
| `matchIndex.js` | `readIndex(index)`: checks the shape `GET /v1/profile/match-index` sends (wordings, fields with type, reuse, sensitive flag and legacy keys, attestation words, type and choice-set checks) and readies it; `wordingHit`, `fieldOf`, `CUSTOM_PREFIX`. | — |
| `match.js` | `optionSets` and `fits` (data-model 2.3 steps 1 and 2). `matchLocal(box, index)`: an exact wording (the user's, shared, catalog, seed) that fits the box gives `{field_key, layer, decision}` (`fill`, or `never` for a field never filled); a check box holding an attestation word steps aside unless its hit is an `attest_except` field; anything else is `null` (the server decides). Tests: `test/profile-match.spec.js` on `match_vectors.json` against the server's own index (`test/fixtures/match-index.json`). | `clean.js`, `matchIndex.js` |
| `values.js` | `valueFor(field, entry, box, transform)`: the answer formatted per catalog type and box kind (data-model section 7; a state or country in today's words), else `null`. `choiceForWriting(...)` (085 E W1): a custom answer of a choice type, or one that reads as a picked choice, is never written into a textarea (`no_answer`). `profileDecision(...)`: the decision for the kept `gate()`, keyed by the field's legacy key (D51), or a skip (`no_answer`, `confirm_sensitive`, the sponsorship note, `pay_range`). Tests: `test/profile-values.spec.js`. | `classify/answers.js`, `optionMatch.js`, `pay.js`, `years.js`, `profileKeys.js` (place forms) |
| `resolveClient.js` | One frame's fill on the new path: `start(fields)` (the local match, the rest in one `resolveQuestions` message), `decide(field, copy, legacy)` (fill or check through `values.js` and the gate; `ask` → `unsure_match` with two choices; `never` → `never_fill`; `unknown` → `new_question`; `fallback`, a failed or late call, a `no_answer` today's path fills itself, and a box today's guard keeps for the user (agreement, signature, secret, sign-up, an essay, a cover letter or résumé to paste or upload (085 E W1), two questions in one, a self-ID or private question for a plain field) → the legacy layer, D52; a legacy box read by a `not_` key names its field under `negate`), `decideChosen` ("Which is this?", layer `chosen`), `saysAlready`, `matchOf`. Used by `session.js` `fillKnown` as its decider. Tests: `test/profile-resolve-084.spec.js`. | `match.js`, `matchIndex.js`, `values.js`, `classify/precedence.js`, `classify/profileKeys.js` (`fieldGuard`), `classify/learnMeaning.js` (`isCompoundQuestion`) |
| `save.js` | What a page teaches (contracts 3.3, D33, D40, D49): `noticeFrom(boxes)` builds `profileAnswersNoticed` with `kept` (wordings to link, `rule` or `ai`, once a day), `typed` (a first answer saved at once, a changed one held for "Update your profile?"), `chosen` (linked `you`) and `unknown` (one `form-answers` batch; never a box the page marks `personal`); `savesFor(msg, ...)` turns it into the answer queue's `field:`, `wording:` and `form:` entries in the background (an answer waiting in `needs_confirm` counts as held, so a different one waits for the tap; 085-D: a field the index marks `sensitive` always waits for the tap, a first answer too; each waiting one names its account, and `pendingPicked` sends only the signed-in account's); `dayOf` is the browser's own date. Tests: `test/profile-save-084.spec.js`, `test/profile-save-page-084.spec.js`. | `clean.js`, `classify/answers.js` |
| `shadow.js` | Shadow mode (D42): after today's fill, the boxes it read matched the new way without the AI, and one `matcherShadow` report per page (no values; a cleaned wording only where the two disagree, by every legacy key of the field (`legacy_keys`), never a sensitive or personal one). The background posts it once to `POST /v1/profile/matcher-shadow` (`background/profileMatcher.js` `sendShadow`, PR 4). Tests: `test/profile-shadow-084.spec.js`. | `resolveClient.js`, `matchIndex.js`, `clean.js`, `session.js` (`personalQuestion`), `background/suggest.js` (`looksPersonal`) |

Browser tests: `e2e/profile-matcher-084.spec.js` ("Which is this?", the
legacy layer, shadow, the look-alike page) and `e2e/real-pages.spec.js`
with the switch on (SC-002). The bank on the new path: `npm run score:084`
(`test/questions/path084.js`, SC-001).
