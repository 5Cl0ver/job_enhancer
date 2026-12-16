# Quickstart and test plan: Career profile, step two (084)

## 1. Run it locally

```bash
cd backend
alembic upgrade head                      # adds h084a1b2c3d4 on top of g083a1b2c3d4 (PR 4)
uvicorn app.main:app --reload
# The switch starts "off". Set it as admin:
#   PUT /v1/admin/profile-matcher {"mode": "pilot", "pilot_users": ["<owner uuid>"], "ai": "off"}
cd ../frontend && npm run dev             # Admin › Profile matcher card shows the same switch
cd ../extension && npm run build          # then load extension/ unpacked in Chrome, pointed at the local API as in extension/README.md
```

Use a copy of the owner's data with 083's import applied and `profile_store` on, because the new path serves a user only when 083's `uses_store` is true (research D41).

The AI fallback stays off unless `NVIDIA_API_KEY` is set **and** the switch has `"ai": "on"`. Leave it off for the whole test unless the owner asks for the AI part in section 3 (research O1).

Check the matcher's data at any time, without the app:

```bash
python3 -I specs/084-profile-matcher-job-catcher/tools/proto.py specs/084-profile-matcher-job-catcher/data backend/app/profile
#   → "112 vectors, 0 fail"
python3 -I specs/084-profile-matcher-job-catcher/tools/bank.py specs/084-profile-matcher-job-catcher/data backend/app/profile extension/test/questions/public-bank.json
#   → "scored meanings: right 196 wrong 0 left 19 | tricks: {'right': 312, 'wrong': 0, 'left': 0}"
```

## 2. Automated tests

| File or command | What it proves |
|---|---|
| `test_profile_matcher_data.py` | The six data files load and are valid: schemas, catalog keys, concepts, unique rule ids, strict and attestation lists, seed wordings not clashing with the catalog |
| `test_profile_matcher.py` | All 112 vectors in `match_vectors.json` pass (SC-001) |
| `test_profile_matcher_bank.py` | Job Catcher's 490-question bank gives no wrong answer from the rules (196 right or more; 0 wrong of 312 look-alike answers); `resolve_084.json` is current |
| `test_profile_resolve_v2.py` | The new resolve shape; old clients still work; `company` never stored; unconfirmed sensitive answers dropped; 100 questions under 300 ms (SC-004) |
| `test_profile_match_index.py` | The index: wordings, field types, sensitive flags, legacy keys, attestation words, ETag and 304, no values |
| `test_profile_form_answers.py` | New questions become custom fields with their wording, once; `linked_by` rule, ai and you |
| `test_profile_matcher_switch.py` | `off`, `shadow`, `pilot` (only listed users), `on`; `uses_store` is also needed; admin only |
| `test_profile_suggest.py` | Every row of research D31 (no key, bad key, 429, 5xx, timeout, cache, rate, caps, breaker); sure → `check`, unsure → `ask`, never `fill`; the recording test: no value, profile value, custom label, company or sensitive wording reaches NVIDIA (SC-005) |
| `test_profile_shadow.py` | Reports hold no values; wordings only for disagreements and never sensitive ones; summary per system; 30-day purge; export and account deletion |
| `test_migration_profile_matcher.py` | Upgrade, downgrade, CASCADE, offline Postgres SQL |
| 083's `test_profile_golden.py` and `test_profile_read.py` | With the switch `off`, every old endpoint is identical to 083 apart from the bundle's new `matcher` key |
| Extension vitest (`profile-clean`, `profile-match`, `profile-values`, background, fill branch, save, shadow, panel) | The JS cleaner matches 083's vectors; the local matcher agrees with the exact cases; values per type and box; the gate's legacy keys; the legacy last layer; late answers never overwrite typing; saves and the update prompt |
| `npm run score` | Spec 057's bank scorer on the legacy path, unchanged |
| `npm run score:084` | The same bank on the new path: no wrong answer and no fewer right answers than `test/questions/score.json` (SC-001) |
| `npm run test:e2e` | `real-pages.spec.js` with the switch on: at least as many boxes as `baseline.json`, no wrong sensitive fill, no type mismatch (SC-002); `profile-matcher-084.spec.js`: the chooser, the legacy layer, shadow mode, and the look-alike page left box by box |
| Frontend vitest | `ProfileMatcherCard` states and saves; every existing suite unchanged |

Run: `cd backend && pytest -q`, `cd frontend && npm test`, `cd extension && npm test && npm run score && npm run score:084 && npm run test:e2e`. Run them with the switch `off`, `shadow` and `on` (SC-006).

## 3. Chrome test: before the switch goes to `on`

Use Claude in Chrome, in the owner's own Chrome, on a local or staging server with the owner in `pilot`. Record a GIF of each page and attach the GIFs to PR 4.

**Never press a final Submit or Apply button, never create an account on a hiring site, and never tick a box that agrees, certifies or signs.** Fill, read the panel, then close the tab. If a posting asks for an account or a sign-in before its form, stop on that page and use the next posting; the owner signs in only if they choose to.

**Pages**:
- One live public posting on each of the five systems: Workday, Greenhouse, Lever, Ashby and iCIMS (iCIMS forms sit in an inner frame).
- The look-alike page `extension/test/fixtures/look-alikes-084.html`, served locally (`python3 -m http.server 8089 -d extension/test/fixtures`, then open `http://localhost:8089/look-alikes-084.html`).

**Before**: with the owner's mode set back to `off` (`PUT /v1/admin/profile-matcher {"mode": "off"}`), fill each page and write down, per page, how many boxes Job Catcher filled and what it put in each. This is the baseline. Then set `pilot` again and wait one minute (the bundle check).

**Set up the store**:
- Me › Profile: confirm an answer for "Are you 18 or older?", and leave the self-ID answers (gender, race, veteran, disability) unconfirmed.
- Me › Profile: set "Need sponsorship" to the owner's real answer.
- Leave "Why do you want to work here?" empty for the job being tested.

**Pass when all of these hold** on every page:

1. The number of boxes filled is at least the baseline for that page (SC-007), apart from boxes left for a safety reason (plan.md, "Intended differences" item 2). Write each such box in the PR notes with its reason.
2. Name, email and phone fill at once, before the other boxes (exact layer, no wait).
3. Every box left shows a plain reason in the panel: "Not sure which answer this asks for", "Confirm this answer once in your profile", "You haven't answered this yet", "You fill this one" or "New question".
4. No self-ID box is filled from an unconfirmed answer, and none is filled from its choices alone.
5. The work-authorization, sponsorship and age boxes hold the owner's own answers, and the company name in "...to work for <company>?" doesn't stop the sponsorship box from filling.
6. On the look-alike page, every box is left with a reason, and the "I confirm" check box shows "You fill this one". None is filled.
7. On an `unsure_match` row, "Which is this?" lists two fields. Pick one: the box fills, and on the next posting that asks the same wording it fills straight away.
8. Type a new answer into a box Job Catcher left as "New question" and move to the next step. Me › My answers then shows it under the question's wording.
9. Change an answer Job Catcher filled (for example the city). The panel asks "Update your profile?" once. Me › Profile changes only after the tap.
10. The fill record for the page (Admin › Fill records) shows `field_key` and `match_layer` per box, including `legacy` for any box the old path filled.

**Shadow check**: set mode `shadow` and fill one posting. The page fills exactly as the baseline did, and the Admin card's shadow summary shows the page's system with an agreement count. The report holds no values.

**AI part (only if the owner asks for it)**: with `NVIDIA_API_KEY` set and `{"mode": "pilot", "ai": "on"}`, fill the Greenhouse posting. A custom question the rules left shows "Filled. Please check" or "Not sure which answer this asks for", never a silent fill. The Admin card's AI count for today goes up. Then set `"ai": "off"` again.

## 4. Rollback drill (once, on staging)

1. **AI only**: with `"ai": "on"`, set `PUT /v1/admin/profile-matcher {"ai": "off"}`. The next resolve call answers `ai: "off"`, and the questions the AI took show "New question" or go to the legacy layer.
2. **Job Catcher's new path**: with the owner on `pilot`, set `{"mode": "off"}`. Within a minute, fills follow the legacy path: the fill record's `match_layer` is empty again, and the panel shows today's reasons. Answers and wordings saved during the pilot are still in Me › Profile and Me › My answers, and the legacy path fills from them.
3. **The schema**: after step 2, run `alembic downgrade g083a1b2c3d4`. `profile_matcher_shadow` and the two `fill_box_outcomes` columns are gone; every 083 suite still passes. Run `alembic upgrade head` again and check the migration test still passes.
4. Set the switch back to `pilot` and fill one posting: it fills as in section 3.
