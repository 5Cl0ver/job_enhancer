# Plan 090: Grok's 0.97.0 report

Input: [spec.md](spec.md). This plan is built only from the five read-only diagnoses (engine, Use AI, widgets, résumé and work choice, UX) run on origin/main `5e9c2256`. **Unproven** marks a cause that was read from the code but not reproduced.

Scratch repro scripts (not committed, made-up data only):
- Folder: `C:/Users/fabia/AppData/Local/Temp/claude/c--Users-fabia-OneDrive-Documents-GitHub-job-enhancer/e349d234-1305-46b2-b5f2-c18a3a69d5fa/scratchpad/`
- Scripts: `repro_alex_087.py`, `real_ai_probe.py`, `raw_probe2.py`, `ground_probe.py`, `refuse_probe.py`, `refuse_probe2.py`

## Area A: answer once for a normal account (US1)

### Root causes (proven by `repro_alex_087.py` unless marked)

1. **The engine only gets leftovers.**
   - `autofill.entry.js` runs `session.answerOnce(leftovers)` after `session.fillKnown`.
   - The matcher fills what it can, labelled Profile or Remembered. What's left is mostly what the guards below throw away.
2. **`job_relative` (`answer_once_guard`) is too wide.**
   - It matches "hear about", "refer", "our" and "here".
   - `for_this_job` and `_load_past` then drop "Company website" and office days for every other job.
3. **The privacy check runs on the option list.**
   - `answer_once.private_wording` uses `never_sent` over the options, and `\bsocial\b` in `_NEVER` (`answer_suggest.py`) makes "How did you hear" (with "Social media") private.
4. **`past` counts only AI-safe rows.**
   - `run_rules` sets `past=len(page.rows)`. When that is 0, `background/answerOnce.js` pauses for 5 minutes (`noPastUntil`).
   - `forget()` only runs on an account change.
5. **No years-threshold rule.**
   - `read._derived_value` has no rule for "N+ / at least N years".
6. **Sensitive answers need a tap first.**
   - Work authorization waits on the "Update your profile?" tap (`profile/save.js` `savesFor`).
   - `write.settled_field` refuses sensitive catalog fields, so the answer becomes a sensitive custom field, and `auth.authorized` stays empty.
7. **A held newer answer (unproven, needs an admin read).**
   - A newer typed value sits in `pending` behind an older imported one (`heldAnswer`). The old value then fails to fit the dropdown.

### Fixes

| # | Fix | Files |
|---|---|---|
| A1 | Label matcher fills "Your answer on <site>" when the linked wording's `sites_seen` has another site | `extension/src/autofill/resolve.js` / `session.js` (source label), backend matcher response (`sites_seen` passthrough), `panel/src/views/Review.tsx` |
| A2 | Narrow `job_relative`. Keep "why this company", "who referred you" and "worked here before" | `backend/app/services/answer_once_guard.py` |
| A3 | Map how-heard to `app.how_heard` before the guard. Office days become a place answer, as a card | `backend/app/services/answer_once.py`, matcher catalog rule, `extension/src/autofill/session.js` (`isPlaceBound` → card) |
| A4 | `private_wording` checks the question's words only. Replace `\bsocial\b` with "social security" | `backend/app/services/answer_once.py`, `answer_suggest.py` (`_NEVER`, narrowly) |
| A5 | `past = len(wide)`. Call `forget()` after every successful save | `backend/app/services/answer_once.py`, `extension/src/background/answerOnce.js`, `background.entry.js` save handlers, learnQueue |
| A6 | Years-threshold rule from `exp.years_total`, labelled "Profile, from your N years" | `backend/app/services/profile/read.py` (`_derived_value`) and/or the extension matcher |
| A7 | Inline "Save for next time?" for the first work-auth or citizenship answer. `settled_field` accepts it, flagged confirm | `extension/src/profile/save.js`, panel card, `backend/app/services/profile/write.py` |
| A8 | Held newer answer shows "Update your profile?" on the page where it was typed (only after the admin read confirms it) | `profile/save.js`, panel |

### Risks

- **Narrowing `job_relative` could carry a truly job-specific answer.**
  - Keep a must-not-carry table: why us, referrer name, worked here before, why this role.
  - Office days stay card-only, never a silent fill.
- **A threshold rule could be wrong at the edges** ("2-5 years", "5+ years preferred").
  - Fill only on a certain number and an unambiguous form. Anything else gets no fill.
- **The sensitive save is a new write path.**
  - It is still never sent to AI, stays flagged confirm, and is user-typed only.
- **Changing `_NEVER` affects other callers.**
  - Only remove `\bsocial\b` in favour of "social security". Run the full backend suite.

## Area B: Use AI (US2)

### Root causes

1. **Dead first model** (proven by a real-key probe).
   - `nemotron-3.5-bolt-e4b` times out. `models_to_try` only skips EOL models.
   - The fallback is a reasoning model whose thinking uses up the small `max_tokens` (220 and 700). The result is an empty reply with `finish=length`, treated as junk, and the chain stops (`post_chat`, `retry_junk=False`).
   - The deadlines (12 s and 14 s) are eaten by the dead model.
   - Unproven: whether Render uses the same defaults. Check the Render env NVIDIA_MODEL(S) and the logs.
2. **Grounding is too strict** (proven by `ground_probe.py`).
   - "Socure's" counts as an invented employer. "Systems" and "from Day One" are false flags.
3. **Refusal lists differ** (proven by `refuse_probe*.py`).
   - The server's `_NEVER` single words (serv, health, code, base, identify, conditions, terms, number and more) refuse normal questions the panel lets through.
4. **`no_job`.**
   - `fillJobs` is an in-memory Map, set only on a fill press. It is lost on a worker restart, on "ask", and on a confirm after the fill.
   - The panel's `no_job` text has no button.
5. **The button shows on how-heard and acknowledgements.**
   - `NO_AI_KINDS` lacks checkbox. There is no hear-about or acknowledgement pattern.
6. **One message for five failures.**
   - `ai_failed` covers `no_resume_text`, `invented`, `empty`, `no_pick` and timeout.

### Fixes

| # | Fix | Files |
|---|---|---|
| B1 | Skip FAILING models, plus a 10-minute per-model breaker after a timeout | `backend/app/services/ai_boost.py` (`models_to_try`, `_ask_models`) |
| B2 | Token floors (1500 for answers and history, 3000 for the essay). Empty reply with `finish=length` → next model | `ai_boost.py` (`post_chat`), `ai_answer.py`, `essay_draft.py`, history help |
| B3 | Deadlines: backend 25 s / 35 s (full deadline on the essay retry); extension 45 s; panel 50 s; panel waiting line | `ai_answer.py`, `essay_draft.py`, `extension/src/background/aiAnswer.js`, `essayDraft.js`, `panel/src/lib/chrome.ts`, `UseAi.tsx`, `EssayDraft.tsx` |
| B4 | Normalise possessives. Narrow employer detection (strong suffix, or a name after at/joined/worked for; not the job's company) | `backend/app/services/essay_draft.py` (`ungrounded`, `allowed_words`, `_ORG_WORD`) |
| B5 | `_AI_NEVER` phrase list for AI refusals, mirrored in `refusedForAi`. Shared fixture `specs/090-grok-097/ai-refuse-cases.json`. Add hear-about and acknowledgement patterns | `ai_answer.py`, `essay_draft.py`, `extension/src/background/aiAnswer.js`, `panel/src/lib/quickCards.ts` |
| B6 | `why` on `AiAnswerOut` / `DraftOutModel`, a line and button per `why`, and refusals name their topic | `backend/app/api/v1/essay.py`, `UseAi.tsx`, `EssayDraft.tsx` |
| B7 | Job lookup chain, `fillJobs` saved in `chrome.storage.session`, set on confirm; `no_job` returns `choices` and the panel shows the inline picker, then asks again automatically | `extension/src/background.entry.js` (~1035, ~3285, ~4280–4297), `ThisPage.tsx`, `UseAi.tsx`, `EssayDraft.tsx` |
| B8 | Hide Use AI on checkbox, how-heard and acknowledgement rows, and on rows with a saved or answer-once offer | `panel/src/lib/quickCards.ts` (`aiAction`, `NO_AI_KINDS`) |

### Risks

- **Narrowing the refusal list could let a private question reach AI.**
  - The shared fixture (about 100 must-refuse) is the gate.
  - `private_kind`, `ed._REFUSE`, contact, value-bearing and choice-list checks stay.
  - Résumé rules are unchanged: another job's résumé still needs a tap.
- **Longer deadlines mean a longer wait.**
  - The panel shows a waiting line, and the user can still type meanwhile.
- **A Render model setting** is an owner action (env var), not code. Call it out in the PR.

## Area C: list and box writes (US3, US4)

### Root causes (all from reading code; no recording of the open lists exists)

1. **BambooHR wrong click (unproven).**
   - `widgets.js` `pointerClick` sends no hover events, so a list that picks the highlighted row picks the row under the mouse.
   - The 089 guard checks row text only.
2. **No undo on BambooHR** (proven from the recorded markup `test/fixtures/087/address-lists-087.html`).
   - The hidden `<select>` holds only the current choice, so `twinBack`/`twinChoices` find nothing.
   - The undo and "Use mine" reuse the same bad click.
   - Chrome's own clicks are allowed only during a fill press.
3. **The education check only runs on degree/diploma labels.**
   - `resolve.js` `otherDegree` only checks those labels, so "Highest Education Obtained" escapes it.
4. **Redraws wipe controlled currency and date boxes (unproven).**
   - Nothing re-checks the boxes after a later redraw.
5. **Chime's "Use saved answer"** (the ignored result is proven; the rest is unproven).
   - `Apply.tsx` (~1615) ignores the reply.
   - `useText` writes raw text into a list, with no fit to the choices.
   - Unproven: the 25 s "Checking what stuck…" comes from the `verifySettled({retype:true})` retype with Chrome's own keys, up to 300 characters.

### Fixes

| # | Fix | Files |
|---|---|---|
| C1 | Hover events before the click. Optional keyboard path (arrow down to the label, then Enter) | `extension/src/autofill/widgets.js` (`pointerClick`, `writeComboNow`) |
| C2 | Any other non-empty choice is a wrong pick | `widgets.js` (`writeComboNow`) |
| C3 | Undo through the list. If it fails: `not_restored` plus a plain panel line, and the box is blocked by `editKey` for the page | `widgets.js`, `session.js` (`fillOne` undo, `restoreNow`), `fitChoice.js`, `Apply.tsx` |
| C4 | "Use mine" may use Chrome's own clicks once typing is allowed | `session.js` (`useWanted`), `background.entry.js` (`climbsToTrusted`) |
| C5 | `otherDegree` checks `questionKind === "education_level"` | `extension/src/autofill/resolve.js` |
| C6 | Type currency and date boxes like a person. Re-check and retype once after a later list pick | `session.js`, `widgets.js` |
| C7 | Fit the saved value to the choices. Busy, ok and fail states. Queue the write behind a running fill | `session.js` (`useText` → fit, as the `fix` action does with `exact`), `Apply.tsx` NeedRow |
| C8 | Cap the after-fill re-check at about 5 s, about 40 characters with Chrome's keys, with a progress line | `extension/src/autofill.entry.js` (`settled`), `session.js` (`verifySettled`) |
| C9 | Lab pages: a list that selects by highlight, a controlled currency box, a controlled date picker. Ask for an Anova recording | `extension/test/lab/`, `extension/test/` |

### Risks

- **Hover events could open menus or tooltips on other sites.**
  - Send them only for list options, and run the full bank to check for 0 wrong fills.
- **Blocking a box** could hide a real retry. The panel line keeps it visible to the user.
- **The re-check cap** may leave a box the page emptied.
  - It is then listed in Review as "Check", never shown as filled.

## Area D: one job question, résumé and history (US5)

### Root causes (from reading code)

1. **Work step "ask" holds files and history.**
   - `getAutofillCopy` (~3295–3307) sends `workHeld`/`holdFiles`.
   - `listAddOnly` (`sections/generic.js` ~144) leaves a row that points to the panel with no button.
2. **Two job cards.**
   - WhichJob's `usual()` never sends `confirmWorkChoice`.
   - `whichYes` ignores the result.
   - PickChoice's label reads "Choose a job first".
3. **A silent skip when `history` is null after confirming.**
   - The usual résumé was never read, or the chosen résumé failed to load. `history_pending` is never read by the extension.
4. **A suggestion tie blocks an explicit pick.**
   - `workChoice.js` `confirm` returns false when `tieId && jobId !== tieId` and the tie came from a suggestion.
5. **The confirm key is the full URL (unproven).**
   - `confirmPageJob` stores under `pageOf(url)`, and the query changes on SmartRecruiters and Jobvite.
6. **SmartRecruiters City (unproven).**
   - Options in another shadow root are never searched.
   - It waits 600 ms after typing.
   - The typed text is cleared when nothing matches.
7. **SmartRecruiters résumé.**
   - The same hold as cause 1 (from reading code). Not tested on `spl-dropzone`, because the recording has no shadow DOM.

### Fixes

| # | Fix | Files |
|---|---|---|
| D1 | One `JobPick` component used everywhere. Every answer calls `confirmWorkChoice` (`jobId:null` for usual) and awaits it | `panel/src/views/WorkChoice.tsx`, `ThisPage.tsx`, new `panel/src/views/JobPick.tsx`, `background.entry.js` |
| D2 | `choose_job` reason. The row hosts `JobPick`, then fills right away. Same for `choose_files`. Add it to `NO_CARD`/`NO_AI` | `sections/generic.js` (`listAddOnly`), `sections/index.js` (split `held` into waiting / no reading), `Apply.tsx`, `quickCards.ts` |
| D3 | A "not read yet" row note. `history_pending` triggers a read | `sections/generic.js`, `extension/src/background/autofillCopy.js` (`refresh`) |
| D4 | An explicit pick overrides a suggestion tie | `extension/src/background/workChoice.js` (`confirm`) |
| D5 | Store the confirm under `pageId(url)` when `answerLasts`, falling back to `pageOf` | `background.entry.js` (`confirmPageJob`, `confirmedFor`), `panel/src/lib/pageJob.ts`, `tabJob.js` |
| D6 | After confirming, show "Filling for <job> · Change" | `ThisPage.tsx` / `JobPick.tsx` |
| D7 | Shadow-root option search counting only new options. Wait 2.5–3 s on place fields | `widgets.js` (`visibleOptions`, `optionScopes`, `writeComboNow`) |
| D8 | Record SBT Global with its shadow roots, then add a bank page and test | `extension/test/bank/pages/` |

### Risks

- **Merging the job cards** touches several panel views. The vitest and e2e for 085c and 085e must stay green.
- **Confirming under the posting key** could carry a confirm to a different job on the same host.
  - Only when `answerLasts(url)` holds and the posting key is present.
- **The shadow-root search** could pick a stray option. Only options that weren't there before typing count, and 0 wrong fills is the gate.

## Area E: plain panel (US6)

The UX diagnosis R1–R11 is covered by Areas B–D plus:
- **One main button per row** (R11).
  - "Use AI" becomes a link. "Not the same question" and Dismiss move behind "⋯".
  - Rows the card deck already shows are not repeated in "Need you".
- **Review's "Check" chip** appears only when the normalised value really differs (R9).
- **No overlapping card text** (R11, unproven cause in `views/QuickCards.tsx`: deck `shadow`/`mb-4`, header `-my-2`).
  - Confirm with a Playwright screenshot first.

Message table (each: one line, one button):

| Now | New | Button |
|---|---|---|
| "Only you answer this one." | Hidden. If a refusal still comes back: "AI doesn't answer <topic> questions. Answer it yourself." | Show me |
| "Only you answer this" (WHY.sensitive) | "Private question: you answer it on the page." | Show me |
| "Pick the job first…" | "Which job is this for?" + list | Write it |
| "Couldn't find an answer your résumé backs…" / "Couldn't write a draft…" | Per `why`: "Your résumé hasn't been read yet." / "AI didn't answer in time." / the text with flagged words | Read my résumé / Try again |
| "This job has no résumé picked. Use X…" | "Write it from X?" | Use X |
| "Choose whose résumé…, then fill again" / WHY.choose_files | "Which job is this for? Your past jobs go here." + list | Fill my jobs here |
| WHY.add_entries | "Your résumé has N jobs. Press the site's Add button once per job, then fill again." | Fill again |
| "Choose a job first" (button) | "Fill this page", disabled until picked; placeholder "Which job is this for?" | Fill this page |
| "Choose the job in the list first." / "The page changed. Choose again." | Removed | — |
| "The page didn't take it" | "This box didn't take '<value>'. Pick it on the page." | Show me |
| "Use saved answer" (silent) | "Use '<value>'", then "In." or the failure line | Use '<value>' |
| "Checking what stuck…" | "Filled N. Double-checking…" (at most 5 s), then "Done" | — |
| "Not sure" (Review) | "Check: page changed it to <value>" (only on a real difference) | Show me |
| WHY.unsure_match | "Which of your answers fits?" | Pick one |
| WHY.check_match | "Filled from <source>. Look right?" | Show me |
| "New question" / "You haven't answered this yet" / "Left for you…" | "New question: answer once, it's kept." | Answer |
| "Not in your profile yet" + "Add to profile" | "Answer once: saved to your profile." | Answer |
| "Your résumé doesn't say…" / "From your job history…" | "Not on your résumé: answer once." | Answer |
| "Job Catcher can't work this kind of box yet…" | "Fill this one on the page." | Show me |
| "Check this on the page: … couldn't put it back" | "Undo didn't stick here. Check it." | Show me |
| "Use AI needs Smart boost on (Settings)." | "Turn on Smart boost to use AI." | Turn on |
| PRESS_SAYS noAnswer / failed / stepMoved | Retry once automatically, then "Didn't start. Try once more." | Fill this page |
| "The page changed. Press Autofill again for this page." | Fill the current tab automatically | — |
| Toolbar tip (`fillPresence.js`) | "Open Job Catcher: pick the job for this application." | — |
| "Save the job below so it's tracked." | Folded into JobPick: "Save & fill" | Save & fill |
| "Smart boost suggests X." + "Use 'X'" | "Use 'X' · AI" | Use 'X' |

## Order and delivery

- **PR order:**
  1. Area B backend and Area A backend (pytest only).
  2. Area D (job question), because Use AI's `no_job` and Breezy depend on it.
  3. Area C (lists and boxes).
  4. Area A and B extension parts, then Area E copy.
- **Bump Job Catcher to 0.98.0.** Update each touched folder's MANIFEST.md.
- **Proof:** every fix is reproduced failing first, on a lab or recorded page or in a test.
  - Items with no recording (Anova lists, SBT Global shadow DOM, CGS card) ship as "needs the tester to confirm" until recorded.
- **Owner actions, not code:**
  - Set Render NVIDIA_MODEL(S) to a working non-reasoning model.
  - Do an admin read of Alex's `app.how_heard`, `exp.years_total` and `pay.expected`.
  - Record Anova, with the lists open, and SBT Global.
