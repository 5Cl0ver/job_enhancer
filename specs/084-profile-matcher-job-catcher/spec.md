# Feature Specification: Career profile, step two: the answer matcher and Job Catcher's rebuild

**Feature**: `084-profile-matcher-job-catcher`
**Created**: 2026-12-16
**Status**: Ready for the owner's approval. Not built.
**Builds on**: `083-career-profile-store` (one profile, one answer store, the `Matcher` and `FieldSuggester` seams, `POST /v1/profile/resolve`, shared wordings).
**Input**: The Claude Doc "Career profile: proposal" (2026-12-15), build order step 2: "Rules-first matcher, AI fallback, Job Catcher rebuilt around the profile." The owner's answers on 2026-12-15: "Obviously, this is gonna be for every job"; shared wordings; "we're going to be using my NVIDIA key"; "You make these decisions, go for it." On 2026-12-16 the owner asked for this part two spec.

## Why

After step one, every answer lives in one store, typed by a catalog of 94 fields. But Job Catcher still decides what a box is asking with its own code (`profileKeys.js`, `meaningLibrary.js`, `learnMeaning.js`, `resolve.js`), and the server can only match a question whose wording it has seen word for word (`ExactMatcher`). So the owner's core example still fails: "How old are you?", "What is your age?" and "Age" are one answer, but a fourth wording ("Your current age (in years)") is a new question to Job Catcher, and a box asking "Are you under 18?" can be filled with the wrong yes/no.

Step two gives the profile one matcher that every caller uses:

1. **Rules first.** Exact wordings (step one), then the box's own attributes, word rules, near wordings and the page's choices, each with a score, checked against the field's type, and turned into a decision: fill, fill and ask to check, ask, never fill, or "the rules don't know".
2. **AI only where the rules don't know,** with the owner's NVIDIA key, sending only the question's words and choice labels. It is never trusted to fill on its own and never sees a sensitive question.
3. **Matches the user confirms become their wordings,** and step one's daily job shares them once three people agree, so the next user gets them by rules.
4. **Job Catcher is rebuilt around the profile:** it reads the page's boxes, matches them, fills from the profile's `fields`, and shows what it filled and what it couldn't, with sensitive answers never guessed.

All of it ships behind one switch with a shadow mode, so nothing a user sees changes until the owner turns it on, first for their own account.

All design decisions are in [research.md](research.md) (D23 to D52), with the hiring-system research. Only one item waits on the owner (O1, the paid NVIDIA plan), and the step ships with the AI switched off so it doesn't wait on it.

## User Scenarios & Testing

### User Story 1: One answer for every wording of a question (P1)

As a user, when a form asks for something I've already answered, in any of the usual wordings, Job Catcher fills my answer.

**Acceptance**

1. Given my `age.years` answer is confirmed, when forms ask "How old are you?", "What is your age?", "Age" or "Your current age (in years)", then each box is filled with my age, and the run list shows "Age" as filled.
2. Given my `age.over_18` is Yes, when a form asks "Are you under 18?" with Yes/No, then No is picked.
3. Given my `auth.sponsorship` is No, when a form asks "Are you able to work in the US without visa sponsorship?", then Yes is picked.
4. Given a Greenhouse form whose first-name box has id `first_name` and no label text Job Catcher can read, then the box is filled with my first name.
5. Given a Workday form, an iCIMS form and a Lever form, then the standard contact boxes on each are filled from the box's own attributes even when the label is unusual.
6. Given "How many years of experience do you have with Python?", then my total years of experience is **not** filled; the box is left for me with "New question".

### User Story 2: Nothing sensitive is ever guessed (P1)

As a user, my work authorization, self-ID, age and criminal-record answers are only ever filled when the form plainly asks for them and I've confirmed the answer.

**Acceptance**

1. Given a self-ID question whose words are weak ("Please identify") but whose choices are the race list, then the box is not filled; the run list shows "Not sure which answer this asks for", and choosing "Race" there fills it.
2. Given a sensitive field I haven't confirmed, then the box is left with "Confirm this answer once in your profile".
3. No sensitive question's wording, and no question `never_sent` flags, is sent to the AI. A test proves it by recording every outgoing AI request.
4. A self-ID answer is never typed into a free-text box, and a state is never picked in a Yes/No list (layer 7).
5. "I certify that the information above is true" and "Signature" are recognised and never filled ("You fill this one").

### User Story 3: When the rules don't know, the AI suggests, and I decide (P2)

As a user, a question no rule recognises gets a suggestion from the AI, filled for me to check, and my check teaches the matcher.

**Acceptance**

1. Given the AI switch is on and the rules leave "Where can we find samples of your code?" at `fallback`, then the AI is asked once with the wording only, and its sure answer (`links.portfolio` or `links.github`) is filled with "Filled. Please check".
2. Given I keep that fill and submit, then the wording is saved as mine with `linked_by: "ai"` and `from_form: true`, and the next time I see that wording it fills by rules (layer 1) with no AI call.
3. Given the same question from another user within 7 days, then the AI is not asked again: the shared cache answers.
4. Given no key, a bad key (401), or NVIDIA rate-limiting (429), then the page still fills everything the rules know, the rest show "New question", and no error is shown to the user.
5. Given the AI switch is off (the shipped default), then no request reaches NVIDIA from this feature.

### User Story 4: What other people confirm helps me (P2)

As a user, a wording that three other people have confirmed for the same field fills for me by rules.

**Acceptance**

1. Given three users with accounts older than 7 days each kept a fill for "Will you be able to commute to our Austin office?" → `avail.on_site`, and nobody linked it elsewhere twice, then after the daily job runs, a fourth user's form fills it at layer 2 (`shared_wording`).
2. A wording only the AI suggested and nobody confirmed is never shared.
3. A shared wording carries no answer value (083 FR-009).

### User Story 5: I can see what was filled and what wasn't (P1)

As a user, after a fill the panel lists every box: filled, filled and to check, and left, with a reason in plain words for each one left.

**Acceptance**

1. Each "Filled" row names the profile field ("Email", "Phone"), not the page's wording.
2. Each row left shows one of the reasons in [contracts/extension-messages.md](contracts/extension-messages.md) section 4.
3. Tapping an "unsure" row shows the candidate fields to choose from ("Which is this?"). Choosing one fills the box and saves the wording as mine.
4. Undo still undoes the whole fill.

### User Story 6: The owner turns it on safely (P1)

As the owner, I can run the new matcher in shadow for everyone, see where it agrees with the old one, turn it on for my account only, check it in Chrome, then turn it on for everyone, and turn it off in one step.

**Acceptance**

1. With the switch `off`, every existing test passes and Job Catcher behaves exactly as today. The bundle's `matcher.mode` is `off`.
2. With `shadow`, Job Catcher fills exactly as today and sends one shadow report per page. The Admin card shows, per hiring system: boxes seen, how often old and new agreed, and the top disagreeing wordings (no values, no sensitive wordings).
3. With `pilot` and my id in `pilot_users`, only my Job Catcher uses the new path.
4. The Chrome test in [quickstart.md](quickstart.md) passes on my account before the switch goes to `on`.
5. Setting the switch back to `off` returns every user to the old path at their next bundle check (60 seconds at most), with no data change.

### Edge cases

- **The same page asks for a phone twice** (mobile and work): "Work phone" is a catalog wording for `contact.work_phone`, and the phone rule never fires on "work"; a second `contact.phone` box is filled with the same value, as today.
- **Two fields within 0.05 of each other** (the page's autocomplete says email, the label says phone): the box is not filled; it is an "unsure" row with both choices.
- **A question with no text** (an unlabeled box): attributes alone may fill it; otherwise it is left with "New question" and is never sent to the AI.
- **A select whose choices are all placeholders or "Decline"**: option sets see no labels and add nothing.
- **A field I answered but later forgot** (083 D15): it has no value in `fields`, so the box is "You haven't answered this yet".
- **A job-scoped answer** ("Why do you want to work here?"): filled only on the same job or company, from `job_fields`. Elsewhere it is "You haven't answered this yet".
- **The resolve call fails or is slow (over 8 seconds):** exact matches are already filled; the rest go to the legacy layer (research D52), so the page fills as it does today, and Job Catcher tries the server again on the next press.
- **The match index changes while a page is open** (the user saved a wording on another tab): the next press uses the new index (ETag), and the resolve cache is cleared.
- **A question in another language:** attributes still work; the rest goes to the AI if it's on, then to the legacy layer, and is left with "New question" if none of them knows it.
- **A Yes/No box whose question has two negations** ("Are you not unable to..."): the guard stops every pattern rule, so it goes to the AI or the user.
- **A taught box or a shared fill rule (072) covers the box:** it still wins, as today.
- **A look-alike of an eligibility question** ("Is your spouse a U.S. citizen?", "Are you 18 or younger?", "Are you eligible to work in Canada?" for a profile in the United States): the strict-field rules leave it, or the kept gate does (research D50, D51). It is never filled from the user's own eligibility answers.
- **A check box that certifies or agrees** ("I confirm I am 18 or older"): never ticked; the row says "You fill this one".
- **The legacy path and the new path disagree in shadow:** nothing changes for the user; the report records it.

## Requirements

### The matcher (server)

- **FR-001**: `backend/app/profile/matcher.py` provides `RulesMatcher`, implementing 083's `Matcher` protocol with the eight layers and the decision rules in research D24 to D29, exactly as [data-model.md](data-model.md) section 2 spells them out. `RulesMatcher` builds its own exact tables in the order data-model 2.3 step 3 gives (seed wordings before legacy keys, each layer with its own score). `ExactMatcher` stays, unchanged, for 083's callers.
- **FR-002**: The matcher reads six data files shipped in `backend/app/profile/data/`: `concepts_en.json`, `patterns_en.json`, `attributes.json`, `option_sets_en.json`, `type_compat.json` and `seed_wordings_en.json`, copied from this spec's `data/` folder. Each is validated when loaded (schema, every field key exists in the catalog, every `#concept` exists), and a broken file fails the app's start and the tests.
- **FR-003**: `data/match_vectors.json` (112 cases) is a test in `backend/tests/test_profile_matcher.py`. Every case passes. `backend/tests/test_profile_matcher_bank.py` runs `RulesMatcher` over Job Catcher's question bank (`extension/test/questions/public-bank.json`) as `tools/bank.py` does and fails on any wrong answer (research D50, data-model section 2.5).
- **FR-004**: 083's `clean_question`, `synonyms_en.json` and `clean_vectors.json` are unchanged (research D23).
- **FR-005**: `Question` gains `kind`, `attrs`, `system` and `company`; `Match` gains `decision`, `transform`, `runner_up`, `ai` and `hint_sensitive`. The `Layer` literal gains `seed_wording`, `attribute`, `pattern`, `near`, `options` and `ai`. Old callers keep working (all new fields have defaults).
- **FR-006**: `POST /v1/profile/resolve` uses `RulesMatcher` and returns the new fields (score, decision, transform, runner-up, AI status) as in [contracts/api.md](contracts/api.md) section 2. Old clients that ignore the new fields still work. It still drops an unconfirmed sensitive answer.
- **FR-007**: `GET /v1/profile/match-index` returns the user's exact-match index with an ETag, as in contracts section 3. `304` when unchanged.
- **FR-008**: The autofill bundle gains `matcher: {mode, index_etag, ai}` on every reply (also `{"changed": false}`), and, when the user's matcher mode is `on`, derived fields in `fields`, a `job_fields` list and a `needs_confirm` list (research D39). With `off` or `shadow` the rest of the bundle is 083's.

### The AI fallback

- **FR-009**: `backend/app/profile/suggest.py` provides `NvidiaSuggester`, implementing 083's `FieldSuggester` (widened to batches), with the limits, caching and error handling in research D30 to D32. It reuses `ai_boost`'s `strip_pii`, cache table, model order and HTTP call, and does not require Smart boost.
- **FR-010**: The suggester is called only for questions at `fallback`, only when `may_suggest` is true, only when the AI switch is on and a key is set, and offers only non-sensitive catalog fields. It never sends an answer, a profile value, or a custom field's label.
- **FR-011**: An AI match gives `check` when sure and `ask` when not. It never gives `fill`.

### Shared wordings

- **FR-012**: A confirmed match (research D33) is saved as the user's wording with `from_form: true` and `linked_by` `rule`, `ai` or `you`. 083's `shared.promote` job is unchanged and shares it by 083 D9.

### Job Catcher

- **FR-013**: A new module folder, `extension/src/autofill/profile/`, holds `clean.js`, `matchIndex.js`, `match.js`, `resolveClient.js`, `values.js`, `save.js` and `shadow.js`, as in [plan.md](plan.md). When the user's `matcher.mode` is `on`, `autofill.entry.js` uses them in place of the legacy classify and value code (research D38). The kept code (scan, widgets, drivers, option match, gate, fill records, Undo, taught boxes, fill rules) is unchanged.
- **FR-014**: `clean.js` gives the same output as 083's `clean_question` for every case in `clean_vectors.json`, and `match.js` agrees with the exact-layer cases in `match_vectors.json` (research D46).
- **FR-015**: The local match fills exact hits at once. All other boxes on the page go to the server in one `POST /v1/profile/resolve` call (100 boxes at most per call, more calls only for pages with more), with an 8 second time limit (the server gives the AI 5 seconds of it). Results are cached in `je_resolve_cache` (24 hours, cleared when the index ETag changes).
- **FR-016**: Values come from the bundle's `fields` and `job_fields`, formatted per type and box kind (research D39). `negate` flips a yes/no. A value is never filled into a box whose decision is `ask`, `never` or `fallback`.
- **FR-016a**: The kept `gate()` runs on every value with the legacy key of the matched field, so its country, sponsorship-rule, pay and signature checks hold on the new path (research D51). A box the server leaves at `fallback` is given to today's `resolve` and `gate()` as the last layer, recorded as `match_layer: legacy` (research D52).
- **FR-017**: Saves from forms go through `answerQueue` to `PUT /v1/profile/fields/{key}`, `POST /v1/profile/wordings` and the new `POST /v1/profile/form-answers` (contracts section 4).
- **FR-018**: The panel shows filled, to-check and left rows with the reasons in contracts/extension-messages.md section 4, and a "Which is this?" chooser for `ask` rows.
- **FR-019**: In `shadow`, Job Catcher fills by the legacy path and sends one report per page to `POST /v1/profile/matcher-shadow` (contracts section 5), with no values and no sensitive wordings.

### Rollout and records

- **FR-020**: The `profile_matcher` switch (`off`, `shadow`, `pilot`, `on`, with `pilot_users` and `ai`) decides the path per user, together with 083's `uses_store`. Admin endpoints set it (contracts section 6).
- **FR-021**: One Alembic revision on top of `g083a1b2c3d4` adds the `profile_matcher_shadow` table and two columns on `fill_box_outcomes` (`field_key`, `match_layer`), with upgrade and downgrade tested ([data-model.md](data-model.md) section 1).
- **FR-022**: The Admin card shows the switch, the shadow summary per hiring system, the AI breaker state and today's AI count.
- **FR-023**: The code map is updated as in plan.md "Code map update", and `extension/release-notices.txt` gets one line for the version that ships the new path.

## Success Criteria

- **SC-001**: All 112 cases in `match_vectors.json` pass in Python, and the exact-layer cases pass in JavaScript. The question bank gives no wrong answer from the rules, and `npm run score:084` (the bank scorer on the new path) gives no wrong answer and no fewer right answers than `extension/test/questions/score.json` records today.
- **SC-002**: On the repo's real-page fixtures (`extension/test/real/*.html`), with the switch on and a fixture profile, Job Catcher fills at least as many boxes as `baseline.json` records for the legacy path, with **zero** wrong fills of a sensitive field and zero type mismatches. `baseline.json` gains the new counts.
- **SC-003**: After one week of `shadow` on all users, the owner can read per system the agreement rate between the old and new paths. Switch-on for everyone waits until the new path's verified-fill rate (`verified_rate`, from `fill_box_outcomes`) on the owner's pilot is at least the legacy rate.
- **SC-004**: `POST /v1/profile/resolve` with 100 questions answers in under 300 ms at the 95th percentile without AI, and under 7 seconds with AI.
- **SC-005**: No request to NVIDIA from this feature contains an answer value, a profile value, a custom field label, or a sensitive question's wording (checked by a recording test over every vector).
- **SC-006**: All existing backend, frontend and extension test suites pass with the switch `off`, `shadow` and `on`.
- **SC-007**: In the Chrome test, the owner's account fills one live public posting on each of the five hiring systems (Workday, Greenhouse, Lever, Ashby, iCIMS; never submitted) and the look-alike test page with no wrong fill, at least as many boxes as the legacy path filled on the same page, and a reason on each box left. The saved fixtures of those systems are covered by SC-002.

## Out of scope (later steps)

- The Profile page, intake screens, Needs a look and import summary screens in the web app (step 3). This step adds only the panel's "Which is this?" chooser.
- The learning loop from outcomes and kept résumés (step 4). `emit` keeps logging only, and gains the `wording_linked` events this step causes.
- Deleting the legacy classify code (`profileKeys.js`, `meaningLibrary.js`, `learnMeaning.js`, `learnKeyFor`) and the legacy save endpoints. That happens in its own spec, one release after the switch is `on` for everyone.
- Languages other than English (research D47).
- An in-browser model as an AI fallback (O1's alternative). If the owner chooses it, it is its own spec behind the same `FieldSuggester` seam.
