# Research and decisions: Career profile, step two (084)

**Spec**: [spec.md](spec.md) | **Date**: 2026-12-16 | **Repo read at**: commit `c64eb8c` (branch `083-d-shared-codemap`, the top of 083's stack)

The owner handed every product and design decision to Claude on 2026-12-15 ("You make these decisions, go for it"), and on 2026-12-16 asked for the part two spec. Each decision below is final for this step and says why, so the coding chat never has to ask. Decisions continue 083's numbering (083 ended at D22). The only item still waiting on the owner is O1 (the paid NVIDIA plan), and this step is built so that nothing waits on it: the AI fallback ships switched off.

## Settled before this step (from the owner and 083)

| # | Decision | Where it came from |
|---|---|---|
| D3 | Links from a wording to a field are shared once enough people agree. Answers are never shared. | Owner, 2026-12-15; 083 D9 sets the rule (3 people, 7-day accounts, no rival with 2). |
| D4 | The owner's NVIDIA key powers the AI fallback for all users. Only the question's wording and its choice labels are sent, never an answer. | Owner, 2026-12-15. |
| D14 | A sensitive answer fills only once the user has confirmed it. | 083. Unchanged here. |
| Step 2 scope | Rules matcher (layers 3 to 8), the AI fallback, and Job Catcher's rebuild around `fields` and `/v1/profile/resolve`. | 083 spec, "Out of scope (later steps)". |

## Decisions Claude made for step two

### The matcher

**D23. 083's cleaner and synonym file stay frozen. Matching adds "concepts" on top, at match time only.** `clean_question` and `synonyms_en.json` are not changed by this step. A new data file, `concepts_en.json`, groups phrases that mean the same thing ("authorized", "eligible", "permitted"; "salary", "compensation", "pay"). The matcher cleans each phrase with `clean_question` and matches the cleaned token sequence. *Why:* every stored `profile_wordings.cleaned` value and every shared wording was made by today's cleaner. Changing it would silently break exact matches for every user until a re-clean job ran. Concepts give the same reach without touching stored keys.

**D24. The matcher is eight layers, numbered on from 083, scored on one scale.**

| Layer | Name in code | What it reads | Score |
|---|---|---|---|
| 1 | `user_wording` | The user's own wording rows (083) | 1.00 |
| 2 | `shared_wording` | Shared wording rows (083 D9) | 0.97 |
| 2 | `catalog_example` | Catalog examples and labels (083) | 0.97 |
| 2 | `seed_wording` | `seed_wordings_en.json` (new, D34) | 0.96 |
| 2 | `legacy_key` | The legacy key the user's answers carry (083) | 0.95 |
| 3 | `attribute` | The box's own attributes (`attributes.json`, D35) | 0.97 system id or name, 0.95 autocomplete, 0.90 input type |
| 4 | `pattern` | Word rules over concepts (`patterns_en.json`) | the rule's own score, 0.90 to 0.95 |
| 5 | `near` | Overlap with a known wording (Jaccard over cleaned tokens) | 0.90 × overlap against the user's wordings, 0.88 × overlap against catalog and seed wordings; only when overlap is at least 0.60 and the pivot words and numbers are the same |
| 6 | `options` | What the choices are (`option_sets_en.json`, D36) | the set's own score, 0.85 to 0.92 |
| 7 | (check) | Box kind and choices must suit the field's type (`type_compat.json`, D27) | drops the match |
| 8 | (decision) | Scores, agreement, conflicts, sensitivity (D26) | fill, check, ask, never or fallback |
| after 8 | `ai` | The AI fallback (D30) | never fills by itself |

An exact hit in layers 1 or 2 that passes layer 7 is final: layers 3 to 6 don't run for it. Otherwise every layer from 3 to 6 adds candidates, layer 7 removes the ones that don't fit, and layer 8 decides. *Why:* exact wordings are the cheapest and the surest, and the user's own wording must always win (083 US4). Scoring every other layer on one scale lets two weak signals agree (D26) and lets a conflict show up as a near tie, which is the case that should go to the user.

**D25. The server's matcher is the authority. Job Catcher fills exact wordings at once, from a local index, and asks the server for the rest in one call per page.** The full matcher (`RulesMatcher`, layers 1 to 8) runs only in the backend, behind 083's `Matcher` protocol. Job Catcher keeps a small index (the user's wordings, shared wordings, catalog and seed wordings, plus the type and option checks) fetched from `GET /v1/profile/match-index` and cached by ETag, like the fill-rules map. It fills layer 1 and 2 hits straight away and sends every other question in one `POST /v1/profile/resolve` call. *Why:* one copy of the rules means one place to fix a bad match, and the vectors are tested once. Exact hits are most of a typical page (name, email, phone, address), so the instant fill users have today stays instant. A JavaScript port of layers 3 to 6 would double the code and drift. The exact layers are also the only ones whose answer can't be changed by another layer, so a local fill never disagrees with the server.

**D26. Decisions come from the score, with three rules ahead of it.**

1. A field whose `reuse` is `never` (the signature and agreement field) gives `never`: it is recognised so it is never filled.
2. If the best field and a different runner-up are within 0.05 of each other, the decision is `ask`: the user picks.
3. A sensitive field (083's `sensitive: true`) gives `fill` only when the score is at least 0.90 **and** the layer is one of user wording, shared wording, catalog example, seed wording, legacy key, attribute or pattern. Near and options matches for a sensitive field give `ask`. Below 0.75 it gives `fallback`, which for a sensitive field means the user answers it (D29).

Then: 0.90 and up is `fill`; 0.75 to 0.90 is `check` (filled, and the panel asks the user to look); below 0.75 is `fallback` with no field named. When two or more layers name the same field, its score rises by 0.03 (at most 0.99). When an option set names the same field as a word layer, it rises by 0.02. *Why:* a wrong fill is worse than an empty box, because the user may not notice it before submitting. The thresholds were set so that every one of the 112 cases in `match_vectors.json` lands where a careful person would put it. The `check` band keeps near matches useful without trusting them blindly.

**D27. Layer 7 is a veto, not a score.** A match is dropped when the field's type can't live in that kind of box (`type_compat.json`: a self-ID field in a free-text box, a date field in a Yes/No radio), or when the choices on the page are a set that the field's type or the field itself can't hold (`option_sets_en.json` `veto` and `veto_fields`: a Yes/No list for a gender question, a state list for a yes/no field). Fields whose reuse is `never` skip layer 7, because they are never filled anyway and must still be recognised. *Why:* the worst fills in the bug reports are type mismatches ("Yes" typed into a name box, a state picked for a yes/no). A hard veto catches them whatever the words say, including an exact wording.

**D28. Negation has one guard and one transform.** Every pattern rule refuses to fire when the question holds a negation word (`not`, `never`, `no`, `without`, `unable`, `non`, `neither`, `nor`) that the rule's own `all` or `any` items did not match. Only a rule written for the negated question carries `transform: "negate"`, and the transform is allowed only on `yes_no` fields. With `negate`, Job Catcher fills the opposite of the stored yes/no ("Are you under 18?" gets No when `age.over_18` is Yes). Near matches compare pivot words (083's pivots) and never cross a negation. *Why:* "Are you able to work without sponsorship?" and "Will you require sponsorship?" have opposite answers. Getting that wrong on a work-authorization question is the most harmful fill there is.

**D29. Sensitive fields keep 083's rules, and add three of their own.** A sensitive field is never filled from a near or options match (D26), never filled from the AI (D32), and never sent to the AI (D30). 083's rule that a sensitive answer fills only once confirmed stays as it is: the bundle's `fields` already leaves unconfirmed sensitive answers out, and `/v1/profile/resolve` already drops them. *Why:* the owner's rule is "never guess a sensitive answer". These three keep that true for the new layers.

### The AI fallback

**D30. The AI fallback uses the owner's NVIDIA key for every user, and sends only the question's wording and its choice labels.** It is `NvidiaSuggester`, behind 083's `FieldSuggester` protocol. It is called only for questions the rules left at `fallback`, only when `may_suggest` allows it (not a sensitive field, not flagged by `answer_suggest.never_sent`), and only when the `ai` switch is on (D41). It is not gated by the user's Smart boost setting, because nothing about the user is sent. Personal details are still stripped from the wording with `ai_boost.strip_pii`, in case a page put the user's own name or email in a label. The model picks from the **non-sensitive catalog fields only**, or `none`. Custom fields are never offered to it, because their labels are wordings the user saved. *Why:* this is the owner's decision (D4), and it keeps the promise that no answer and no profile data leaves the app. Limiting the choice to the catalog keeps the prompt small and the same for everyone, which is what makes the shared cache (D31) work.

**D31. Limits, caching and errors are decided here, so a bad key or a busy service never breaks a fill.**

| Situation | What happens |
|---|---|
| `NVIDIA_API_KEY` empty | The suggester is `NullSuggester`. `resolve` says `ai: "off"`. |
| AI switch off | Same as no key. This is the shipped default until O1 is settled. |
| Cache | Global, shared by all users: key = SHA-256 of the cleaned wording (with the page's company name replaced by "the company") plus the sorted cleaned option labels plus `catalog.VERSION`. Kept 7 days, as every `ai_boost` cache entry is (`CACHE_DAYS`). A `none` answer is cached too. Timeouts and junk replies are not cached. It uses `ai_boost`'s cache table with a new helper name `match`. |
| Rate | One server-wide token bucket of 30 requests a minute (under the trial's 40), set by a new setting `AI_MATCH_RPM`. The server is one uvicorn process today, so one in-memory bucket covers it. Questions past the bucket get `ai: "busy"` and stay at `fallback`. |
| Per user and app-wide | At most 40 AI calls a person a day, counted by `allowance.boost_take` under a new kind `boost_match` (one call holds up to 25 questions; cache hits cost nothing; the owner is counted, never stopped, as today). Every call also counts toward the app's shared day `boost_app_day` (500), as Smart boost calls do. Past either: `ai: "cap"`. |
| Batching | Up to 25 questions in one model call, as `fill_assist` does today. |
| Time | The whole AI part of a resolve call has a 5 second deadline, so the reply reaches Job Catcher inside its 8 second wait. Questions not answered in time get `ai: "timeout"`. |
| 401 or 403 from NVIDIA | The key is bad. A breaker opens for 1 hour (`AppSetting ai_model_health`, key `match_breaker`), one outage report opens on the Admin page (`bug_reports.service_down`, the path model outages already use), and every call in that hour is `ai: "off"` without trying. |
| 429 from NVIDIA | The breaker opens for the `Retry-After` seconds, or 60 seconds when there is none. `ai: "busy"`. |
| 5xx, timeout or junk from a model | The next model in `NVIDIA_MODELS` is tried, as `ai_boost._ask_models` does. If all fail: `ai: "failed"`. |

*Why:* the trial key limits requests per minute (O1), and a shared cache means the same question on a popular site is asked once for all users. A breaker stops a bad key from adding a timeout to every page. None of these failures changes what the user sees except "couldn't fill" rows, which is the same as the AI being off.

**D32. An AI match is never filled straight away.** A sure AI match (`"sure": true` in the reply) gives `check`: Job Catcher fills it and the panel asks the user to look. An unsure one gives `ask`. A sensitive field can never come back from the AI, because it is never offered. *Why:* the AI only sees the words, not the page. `check` still saves typing, and the user's look is what turns it into a confirmed wording (D33).

### Shared wordings

**D33. A match becomes the user's own wording when the user confirms it, and the existing daily job shares it.** "Confirms" means: the user kept a filled value (it was still there, unchanged, when the page was submitted or the user moved to the next step), or the user typed an answer into a box the matcher had named, or the user picked a field in the panel's "Which is this?" list. Then Job Catcher saves the wording with `from_form: true` and `linked_by` of `rule`, `ai` or `you` (083 already reserves all three). 083's daily `shared.promote` job then shares it once 3 people agree (083 D9), with no change to that job. A wording that is already exact (layers 1 or 2) is only counted (`times_seen`, `sites_seen`), not saved again. An AI or near match the user did not confirm is never saved. *Why:* this is the owner's "the next user gets it by rules". Building on 083's promotion rules keeps one guard against a bad actor, and saving only confirmed matches means the shared table learns from people, not from the AI.

**D34. Seed wordings ship as a data file, not as database rows.** `seed_wordings_en.json` holds 110 common wordings that are not catalog examples ("What name do you go by?", "Re-enter email address"). It is read with the catalog, at layer 2, score 0.96. A wording already in the catalog, or owned by a different catalog field, is refused by a test. *Why:* catalog examples are code-reviewed and versioned with the catalog. Seed rows in the database would need their own migration and could never be reviewed by pull request. Keeping them below catalog examples (0.96 against 0.97) means the catalog wins if they ever disagree.

### Page attributes and choices

**D35. Box attributes are read per hiring system, from evidence in the repo's own page fixtures.** `attributes.json` has: the standard HTML `autocomplete` tokens (score 0.95, every site); input `type` email and tel (0.90); and per-system maps of ids, names and Workday `data-automation-id` values (0.97), used only when `fillRecord.systemOf(url)` (which reads `hosts.js` `APPLICANT_HOSTS`) says the page belongs to that system. The extension sends that id as `system` on each question. A name or id made of digits or a UUID is never used (the same rule as `fingerprint.js` `stableName`). Every entry names the fixture it was read from. *Why:* these are the most reliable signals on the five big systems (see "Hiring systems" below), and they don't depend on the question's language. Limiting system ids to their own system stops a Lever name like `name` from meaning full name on an unrelated site.

**D36. The choices on a page are evidence too.** `option_sets_en.json` lists known sets (yes/no, the 50 states, gender, race, veteran, disability, pronouns, phone type, education level, employment type, remote, how heard, clearance), each with how many labels must be present and what share must belong. Placeholders ("Select...") and decline labels ("Decline to self-identify") are removed first. A set marked `discover` adds a candidate on its own (score 0.85 to 0.92); every set can veto (D27) and can add 0.02 to a word match that agrees. *Why:* on Workday and Greenhouse the self-ID questions often have weak words ("Please identify") but unmistakable choices. A sensitive field found this way still gives `ask` (D26), so this never fills a self-ID answer on choices alone.

**D37. Option value matching doesn't change.** The matcher decides the field. Which choice to pick for the field's value is still `classify/optionMatch.js` and the drivers, as today. *Why:* that code is tested against the real-page fixtures, and mixing the two problems is how 083's fill bugs started.

### Job Catcher

**D38. Job Catcher is rebuilt by the strangler pattern: new code for matching, values and saving, old code for everything else.**

| Keep as is | Replace (only when the switch is on for the user) |
|---|---|
| `scan.js` (finding boxes and their descriptors), `widgets.js`, `drivers/*`, `classify/optionMatch.js` | `classify/profileKeys.js` `profileKeyFor`, `classify/meaningLibrary.js`, `classify/learnMeaning.js`, `resolve.js` `learnKeyFor` and `decide`: replaced by `profile/match.js` (local exact) plus `profile/resolveClient.js` (server) |
| `gate()` and its guards: pay, legal, `classify/choiceSafety.js`, `classify/secrets.js` | `resolve.js` value lookup from `profile`, `answers` and `site|` keys: replaced by `profile/values.js` reading the bundle's `fields` |
| `fillRecord.js`, `fill_records`, Undo, the panel's run flow | Saves to `custom-answers` and `application-profile`: replaced by `profile/save.js` writing `/v1/profile/fields/{key}` and `/v1/profile/form-answers` through the existing `answerQueue` |
| Fill rules (072) and taught boxes | Nothing: a taught box or a shared fill rule for the page still wins, exactly as today. The matcher handles the boxes they don't cover. |

The new code lives in `extension/src/autofill/profile/`. The old classify files stay and are still used when the switch is off. They are deleted in a later spec, one release after the switch is on for everyone. *Why:* it's the same pattern 083 used. It lets the owner turn the new path on for one account, compare, and turn it off in one click.

**D39. Values come from the bundle's `fields`, plus two additions.** `values.js` formats each catalog type for the box kind: `yes_no` as the choice that means yes or no (and the opposite under `negate`); `money` as the yearly amount (a box that asks per hour or per month is left for the user, as the gate's pay check does today); `date` as the box's format (`date` input, `month` input, `MM/DD/YYYY` text or split selects); `place` from its `text`; `self_id` from `choices` when `on`; `multi_choice`, `list` and `languages` as a list for chips and check lists and joined text otherwise. The bundle's `fields` gains **derived fields** (083 D20 already works them out in `read._derived_answer`; they are added with `source: "derived"`) and **job answers** (`job_fields`: the job-scoped answers for the job open in the tab, by `saved_job_id` or `company_key`). *Why:* step one emitted `fields` but left out derived values and job answers, which Job Catcher needs for full name, location and "why this company".

**D40. Saving from a form.** A typed or changed answer for a named field goes to `PUT /v1/profile/fields/{key}` with the box's wording, site, options and widget (083 already accepts all of them, and links the wording with `from_form`). Answers to questions no field covers go in one batch to a new `POST /v1/profile/form-answers`, which makes a custom field per question (083 D19), links the wording, and stores the answer. A kept fill only links its wording (`POST /v1/profile/wordings`). Everything goes through the existing `answerQueue` (`je_answer_queue`), so a save made offline is sent later. *Why:* one call per changed answer is what Job Catcher does today, and the queue already handles retries. A batch for new questions avoids one request per box on a long custom form.

**D41. One switch with four modes, plus a separate AI switch.** `AppSetting profile_matcher` holds `{"mode": "off" | "shadow" | "pilot" | "on", "pilot_users": [user ids], "ai": "off" | "on"}`. A missing row means mode `off`, AI `off`. The new path serves a user only when 083's `uses_store` is true for them **and** mode is `on`, or mode is `pilot` and they are in `pilot_users`. `shadow` keeps the legacy fill and runs the new matcher beside it without writing anything (D42). The bundle tells Job Catcher which mode applies to this user (`matcher.mode`: `off`, `shadow` or `on`). *Why:* the owner's account goes first (`pilot`), then shadow data for everyone shows the match rate before anyone else switches. Keeping AI separate means the rules can go live before O1 is settled. A list in the setting avoids a migration column for a temporary pilot.

**D42. Shadow mode measures without changing anything.** With mode `shadow`, Job Catcher fills exactly as today, then runs the new local index and one resolve call (without AI), and sends one report per page to `POST /v1/profile/matcher-shadow`. The report has, per box: the legacy profile key or meaning (if any), the new field key, decision, layer and score, and whether they agree. It holds no value. It holds a cleaned wording only for a box where the two disagree, and never for a sensitive field or a wording `never_sent` flags. Reports are kept 30 days. *Why:* this is how the owner sees, before switching on, where the new matcher is better or worse. Wordings for disagreements are what's needed to fix a pattern; keeping them out for sensitive fields keeps the 083 promise.

**D43. What the panel says.** The panel's run list keeps its shape. "Filled" rows show the field's label. "Couldn't fill" rows use these reasons, added to `Apply.tsx`'s `WHY` list: `unsure_match` ("Not sure which answer this asks for": `ask`), `check_match` ("Filled. Please check": `check`), `confirm_sensitive` ("Confirm this answer once in your profile": a sensitive field with no confirmed answer), `no_answer` ("You haven't answered this yet": a named field with no value), `never_fill` ("You fill this one": `never`), `new_question` ("New question": `fallback` with no AI match), `ai_off` is never shown as its own reason (it reads as `new_question`). *Why:* the user should always know what was filled and why a box was left, in plain words. AI states are not the user's concern.

**D44. Fill outcomes record the field and the layer.** `fill_box_outcomes` gains `field_key` (a catalog key, or the word `custom` for a custom field, never the custom key) and `match_layer`. *Why:* the verified-fill rate per layer is how the owner judges each layer after switch-on (SC-003). A catalog key is not personal data; custom keys stay out because they map to the user's own wordings.

### Delivery

**D45. Four stacked pull requests, each a working state.** 084-a (matcher data, `RulesMatcher`, resolve v2, match index, no UI change), 084-b (AI fallback, off by default), 084-c (Job Catcher's new path behind the switch, plus shadow), 084-d (shadow reports, admin card, migration of `fill_box_outcomes`, the Chrome test and the code map). *Why:* 083 shipped the same way and each part could be reviewed alone. 084-a and 084-b change nothing for users while the switch is off.

**D46. One set of vectors for both languages.** `data/match_vectors.json` (112 cases) is run by the Python matcher (every case) and by the JavaScript local matcher (the cases whose layer is an exact layer: it must give the same field and decision, and for every other case it must hand the question to the server). 083's `clean_vectors.json` is run by the new JavaScript cleaner too, as 083 planned. A reference prototype that passes all 112 cases is in `tools/proto.py`. *Why:* two implementations of the cleaner and the exact layer must not drift, and the prototype proves the spec's algorithm is complete.

**D47. Languages.** English only. Every data file ends in `_en` or is language-free (attributes, type compatibility). A question in another language reaches layer 3 (attributes still work), then the AI fallback. *Why:* 083 D6 made the cleaner Unicode-safe. Adding a language now means adding `concepts_xx.json`, `patterns_xx.json`, `option_sets_xx.json` and `seed_wordings_xx.json`, not code.

**D48. Speed.** The matcher loads its data once per process (`functools.lru_cache`), pre-cleans every phrase, and indexes pattern rules by their first required concept. `POST /v1/profile/resolve` with 100 questions and no AI answers in under 300 ms at the 95th percentile on the test machine. *Why:* the call sits between the click and the fill on every page.

**D49. A changed answer typed on a form still waits for one tap before it changes the profile.** When the user types a value for a field that already has a different answer, the panel's existing "Update your profile?" prompt (today's `profileNoticed` flow) asks once, and the new value is saved on the tap. A first answer for an empty field is saved straight away. *Why:* 083 D1 says a form answer replaces the profile value for every future fill, and it still does, after the tap. Today's extension already asks this, so a typo on one form never spreads to every later form; removing that guard is a behaviour change the owner didn't ask for. It is not the "just this job" prompt that D1 ruled out.

**D50. Strict fields, attestations and the page's company name.** Job Catcher's own question bank (spec 057, `extension/test/questions/public-bank.json`) holds 275 look-alike wordings: "Is your spouse a U.S. citizen?", "Are you a naturalized U.S. citizen?", "Are you 18 or younger?", "Are you currently located in Latin America?", "Is your work authorization time-limited?". Today's Job Catcher answers none of them wrongly. A word-pattern matcher alone would answer about a hundred of them wrongly, because each holds the words a real eligibility question holds. So for nine yes/no facts about the applicant (`patterns.strict_fields`: authorized, sponsorship, citizen, citizen or resident, unrestricted, over 18, over 21, based in the country, relocate):
- a pattern rule fires only when **every** word of the question is accounted for, by the rule's own items or by a short list of neutral words (`patterns.filler`: "currently", "legally", "this position", country names and the like). A word nobody listed, such as "naturalized", "spouse", "by birth", "Latin" or a city, leaves the rule silent;
- the page's company name counts as neutral words, so "Will you require visa sponsorship to work for Larkspur?" still matches. Job Catcher sends it with each resolve call (`company`, from the saved job or the page);
- any non-exact layer, the AI included, is dropped for a strict field when the question names another person (`patterns.subjects`);
- a lone check box that certifies, confirms, agrees or signs ("I confirm I am 18 years of age or older") is a statement for the user to make: decision `never` with `legal.agreement`, before any other layer (the one exception is text message consent, which the user turns on or off as a self-ID answer).

*Why:* a wrong yes on a work-authorization or age question is the most harmful fill there is, and a box left for the user costs one click. `tools/bank.py` shows the result on the bank: no wrong answer among the 196 scored wordings or the 312 judged look-alike answers, and 19 wordings left (data-model section 2.5).

**D51. The kept gate gets legacy keys.** `gate()` (`classify/precedence.js`) and its checks (`choiceSafety.otherCountry`, and `countrySure`, `legalPick` and `noIfSponsorship` in `precedence.js` itself, plus the pay and signature checks) work on the legacy profile keys (`authorized_to_work`, `requires_sponsorship`, `not_citizen`...). The new path hands the gate a decision whose `key` is the matched field's first `legacy.profile_keys` entry from the catalog, or its second (the `not_` form) under `negate` when the field has one; `copy.values` is built as today by `profileValues` from the bundle's `profile` block, which 083 builds from the store. A field with no legacy key passes its catalog key, and the gate's wording checks (money, signature, how did you hear) still run. One more rule moves into `values.js`: `auth.authorized` is left for the user (`no_answer` row with the note "Your answer depends on whether this employer counts sponsorship") when the user's `auth.sponsorship` is yes, as the legacy path does. *Why:* the gate is the last check every fill passes through and it is already tested against real pages and the bank. Feeding it the keys it knows keeps every one of those checks working with no change to its code.

**D52. The legacy path is the last layer while the new one grows.** With mode `on`, a box that the server returns at `fallback` (no rule, no near match, and no AI answer) is given to today's `resolve(field, copy)` and `gate()`. If that fills it, the fill record's `match_layer` is `legacy` and the panel row is the one today's path shows. A kept legacy fill is saved like any kept fill: its legacy key is turned into the catalog field (`legacy.profile_keys`) and the wording is linked with `linked_by: "rule"`, so the next time the rules know it. The legacy layer is removed in the later spec that deletes the classify code, once shadow and the fill records show the new layers cover what it fills. *Why:* the bank shows the strict rules leave about one wording in ten that the legacy path answers correctly. Without this layer, switching on would fill fewer boxes than today and fail SC-002. With it, the new path is never worse than today, and the legacy path's own answers teach the store.

## What stays open

**O1 (owner action, before AI goes live for other users).** Still as 083 left it: the NVIDIA key appears to be on the free trial, whose terms don't allow production use and which allows about 40 requests a minute. This step ships with the AI switch off. Before the owner turns `ai` on for anyone but themselves, they need a paid NVIDIA plan (or a decision to keep the fallback off). Nothing else in this step waits on it.

## Hiring systems: how they name and structure fields

Read from the repo's real-page fixtures (`extension/test/real/*.html`, `baseline.json`) and the lab fixtures, at `c64eb8c`. "Evidence" means a fixture in the repo shows it; "gap" means no fixture does, so this step adds no rule that depends on it.

| System | How boxes are named | Choices | `autocomplete` | What this step uses |
|---|---|---|---|---|
| Greenhouse | ids `first_name`, `last_name`, `email`, `phone`, `resume`, custom questions `question_<digits>`, EEO ids `gender`, `hispanic_ethnicity`, `veteran_status`, `disability_status`, education `school--0`, `degree--0`, `discipline--0` | react-select comboboxes for EEO and education; native selects on older boards | only on name and email | id map for named boxes and EEO, plus the `job_application[...]` names (from a synthetic fixture only, kept because they are harmless if unused); `question_<digits>` is ignored (digits); words and choices do the rest |
| Lever | names `name` (one full-name box), `email`, `phone`, `org`, `urls[LinkedIn]`, `urls[GitHub]`, `urls[Portfolio]`, custom cards `cards[<uuid>][field<N>]`, EEO `eeo[gender]`, `eeo[race]`, `eeo[veteran]` | native selects and radios | none | name map, including `eeo[...]` and `urls[...]`; card names ignored (UUID) |
| Ashby | `_systemfield_name`, `_systemfield_email`, `_systemfield_location`, `_systemfield_resume`; custom questions are UUID names | Yes/No as buttons; radios | none | `_systemfield_*` map; everything else by words; Yes/No buttons are a yes/no set |
| Workday | `data-automation-id="formField-<name>"` wrappers; ids like `name--legalName--firstName`, `address--city`, `phoneNumber--phoneNumber`; multi-step pages | prompt lists (`promptOption`) and their own dropdowns (drivers `workdayList.js`, `workdayPrompt.js`) | none | id and automation map; the multi-step flow is already handled by `sections/workday.js` |
| iCIMS | page in iframe `icims_content_iframe`; names `PersonProfileFields.FirstName`, `PersonProfileFields.Email`, a `-1_` prefix on some, custom `rcf<digits>`, EEO `icims_f_Veteran`, `icims_f_Race`, `icims_f_Ethnicity` | native selects and drawn lists (`icimsDrawn.js`) | the richest of the five (given-name, family-name, email, tel, address parts) | name map with the `-1_` prefix stripped; `rcf<digits>` ignored |

Gaps, recorded so nobody builds on a guess: there is no live Workday page in the fixtures (only `workday-c1-1.html` from a lab run), no iCIMS page with the newer `-qa-` ids, and the Greenhouse `job_application[...]` names appear only in a synthetic fixture. SmartRecruiters and Dayforce appear in `attributes.json` with the few names their fixtures show. Every other system relies on words, choices and `autocomplete`.

Common patterns across the five, which the matcher's design rests on:

- **Custom questions carry no meaningful name anywhere** (digits on Greenhouse and iCIMS, UUIDs on Lever and Ashby). That's why patterns and the AI exist: names only help with the standard boxes.
- **Self-ID questions are standard per system but worded differently**, and their choices follow the US EEO-1 and VEVRAA wording closely. That's why option sets carry weight there, and why sensitive fields found only by choices are asked, not filled.
- **Yes/No is shown as a select, a radio pair or two buttons**, depending on the system. That's why `yes_no` is allowed in all of those box kinds in `type_compat.json`.
- **Full name is one box on Lever and Ashby, two on the others.** Both are handled because `contact.full_name` is a derived field (083 D20).

## Facts this rests on (read from the code at `c64eb8c`)

- The Alembic head is `g083a1b2c3d4` (`backend/alembic/versions/g083a1b2c3d4_profile_store.py`).
- `backend/app/profile/interfaces.py` defines `Question`, `Match(id, field_key, layer, score)`, the `Matcher` and `FieldSuggester` protocols, `ExactMatcher`, `NullSuggester`, `may_suggest` and `emit`. `Layer` is a `Literal` of the four exact layers; this step widens it.
- `POST /v1/profile/resolve` (`backend/app/api/v1/profile.py:392`) builds `ExactMatcher()` directly, takes at most 100 questions (`schemas/profile.py` `ResolveIn`), returns `{matches: [{id, field_key, layer, answer}]}`, and drops an unconfirmed sensitive answer.
- `profile_wordings.linked_by` is `String(10)` and its comment lists `import, you, form, rule, ai, shared`. `from_form` and `people` exist. No column change is needed for D33.
- `read.autofill_bundle` emits `catalog_version` and `fields` (answers that pass `_fill_ok`), without derived fields or job answers (`read.py:945`).
- `GET /v1/autofill/bundle` already adds a `rules` part (`{etag, enabled}`) to every reply, including `{"changed": false}` (`api/v1/autofill.py:61`). The new `matcher` part copies that.
- `ai_boost.ask` requires `user.smart_boost`, strips personal details, caches by input hash, counts allowances per helper, tries `NVIDIA_MODELS` in order and stops on 401 and 429 (`_Stop`). Its cache, model order, `_post` and `strip_pii` are reused; its Smart boost gate is not (D30).
- `fill_assist.py` (`POST /v1/answers/fill-assist`) sends up to 25 questions per call with a 10 second deadline. Its batching is the model for D31.
- 083's cleaner: fold (NFKC, casefold, accents stripped), drop numbering, drop required marks, punctuation to spaces, drop filler words (what, is, are, you, your, please, do, does, the, a, an, of, to, for, in), apply 16 synonyms, stem `ions|ing|ion|ed|es|s` on ASCII words of 5 letters or more, cut at 255 characters. Pivots: not, never, no, now, future, current, previous. 34 vectors in `backend/tests/data/clean_vectors.json`.
- The extension's field descriptor from `scan.js` is `{id, kind, el, mark, question, hints{autocomplete, type, name, id, placeholder, ...}, key, options[{el, label, value}]}`, with kinds text, textarea, select, combobox, chips, date, month, editable, checkbox, radio, checkbox_list, buttons, file.
- The extension's fill flow today: panel `pressAutofill` → background `pressTab` → `fillPresence.press` → frames' `runAutofill` → `autofill.entry.js` `fill()`: `getAutofillCopy`, `session.fillKnown`, `resolve(field, copy)`, `decide`, `gate()`, `fillOne`. Results go back by `fillStatus` and `sessionUpdate`.
- Fill rules (072) are fetched by ETag into `je_fill_rules`. The autofill copy is stored at `je_autofill` and refreshed every 60 seconds.
- Extension manifest version is `0.82.0`.

## Notes from the build

Written while building, where the code or the prototype said something the spec did not. Each one keeps the decision's intent.

- **T002, data checks beyond data-model section 3.** `load()` also refuses: an option set with both or neither of `labels` and `labels_start`; a `discover` set without `field` and `score`; a catalog type with no entry in `type_compat.types` (step 2 would have no kinds to check); an `autocomplete` token that is both used and in `autocomplete_ignored`; a `strip_prefix` that is not a regular expression. The shipped files pass all of them.
- **T002, the data version.** `MatchData.version` is the SHA-256 of the six files with CRLF line endings read as LF, so a Windows checkout (git turns LF into CRLF there) gives the same version, and the same match-index ETag, as the Linux server.
- **T005, the legacy key layer.** `tools/proto.py` has no `legacy_key` step and no vector expects that layer. `RulesMatcher` builds it as data-model 2.3 step 3 says (0.95, after seed wordings, the same lookup as `ExactMatcher`: the answer's `legacy_keys`, then an `@key` sent as the question). A unit test covers it (`test_legacy_key_layer`).
- **T005, `fits(..., custom, ...)`.** contracts/api.md 1.2 gives `fits` and `decide` a `custom` argument, but data-model 2.3 step 2 says a custom field (not in the catalog) always fits, and the prototype agrees. The argument is kept for the contract's shape and is not read.
- **T005, the decision.** Steps 9 and 10 (`decide`) landed with T005, because an exact hit needs a decision (`fill`, or `never` for `legal.agreement`) for the exact vectors to pass. T007 still adds step 8 (the drop of misfits among the non-exact candidates and the subject drop), `hint_sensitive` and the answer lookup.
- **T004, a temporary scaffold.** `backend/tests/test_profile_matcher.py` marks the vectors whose expected layer is `attribute`, `pattern`, `near` or `options` as `xfail(strict=False)` (keyed by the expected layer only) until steps 4 to 8 land. The agent that lands T006 and T007 removes `NOT_BUILT_YET`; every vector must then pass with no mark. With T005, all 66 unmarked vectors pass, and two marked ones (`attest-1`, `legal-5`) already pass through step 0 and the decision.
