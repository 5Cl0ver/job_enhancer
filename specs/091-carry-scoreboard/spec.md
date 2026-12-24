# Spec 091: Carry scoreboard, Grok's 0.98.0 report

Status: draft · 2026-12-24 · base origin/main `629886b` (spec 090 merged as PR #281; Job Catcher 0.98.0) · branch `091-carry-scoreboard`

## The owner's goal

Without AI:
- Answer once, never again, on every site, in any wording.
  - Sure: fill it, with the source "Your answer on <site>" or "Profile, from…".
  - Unsure: a one-tap "Use it" card.
  - Never a wrong fill. No fill beats a wrong fill.
- Works on every site, including ones the user has never used and we have never seen.
- Learns from every type, pick and fix.
- Uploads the right résumé and fills work history and education.
- Before Submit, the user can review every answer with its source.

With AI (Smart boost):
- Cards for tricky wordings. AI never fills by itself.
- AI page mapping, cached per site.
- "Use AI" drafts any question from the job description plus that job's résumé.
- Help placing résumé entries.
- AI sees wordings only, never values, never private topics.

The panel is sleek and short, in plain words. Every prompt has one clear button. No dead ends. No message without a next step.

**Tonight:** carry-over went only 48% → 52% between Grok's two runs. Get it as close to 100% as is safe: at least 90% of repeat questions filled or carded, with 0 wrong fills. Fix every problem in Grok's 0.98.0 report on this one branch, then PR, one review, merge.

## Where we are

### Grok, 0.98.0, Alex Rivera (normal non-admin account, 13 sites)

- **Carry 14 of 27 (51.9%).** 7 filled, 7 cards, 13 missed. At this size the 95% range is 34–69%, so 48% → 52% is not a measurable change.
- **2 wrong:** an "unasked" LinkedIn Profile fill on Vercel, and a "Use it" card on SBT Global's "Title" offering the how-did-you-hear answer.
- **Review leaks:** Chime's review listed Anthropic's page; Gusto's listed Chime's.
- **Use AI 0 of 3:** each spun 45–60 s and ended with no draft, no refusal, no message.
- Job picker, empty boxes and confusing messages: listed under US6–US9.

### Our own scoreboard, unchanged 0.98.0 (built in this branch, commits `fe51f343`, `5314c675`, `5205d41c`)

| Track | Result | Notes |
|---|---|---|
| Live, 46 sites | **67.1%** of 167 repeats (84 filled, 28 cards, 55 missed), **0 wrong** | 95% range 60–74%. 286 writes to live sites refused, nothing submitted. |
| Live, report sites (12 of 13) | 56.7% of 60 | Grok: 51.9% of 27. 17 of the 22 comparable repeats match Grok's outcome. |
| Live, more sites (14) | 75.0% of 36 | |
| Live, unseen sites (20) | 71.8% of 71 (37 filled, 14 cards, 20 missed), 0 wrong | 95% range 61–81%. |
| Pairs (offline) | 51.7% of 441 same-meaning pairs, **37 wrong cards**, 0 wrong fills | The 51.7% is a harness fault (FR-004); the real figure is about 60.7%. |
| Recorded pages | 45.3% of 128, 0 wrong | Regression only: saved pages have no scripts, so drawn lists cannot open. |

The 55 live misses by meaning: race 13, veteran 7, gender 6, office days 7, how did you hear 7, disability 5, years of experience 4, relocation 3, work authorization 2, pay 1.

Seen in the panel on every run: two job questions before the fill and one still up after it (46 of 46 sites); another company's page in "Review this application" (19 sites); generic source lines on 83 of 84 fills; 3 cards that do not fill when tapped.

**Limits of the baseline** (they shape US0):
- The applicant is made up (committed `alex.json`), on SQLite with a stand-in sign-in and no AI key.
- "Filled right" was judged from what Job Catcher said it filled, not from the page.
- The miss list above names wordings from the unseen sites. That batch is no longer blind for this spec (FR-008).
- Not covered live: SmartRecruiters and Pinpoint (bot puzzle or 404 from this computer), Workday, UKG, ADP, Rippling, Paycom, Dover, Gem, Wellfound.

## What does not change

- Submit, signing, agreeing, sign-in, account creation and CAPTCHAs stay the user's. Tests never do them on a live site, and every non-local write is blocked.
- A wrong fill is never acceptable. When unsure, show a card. When a card would offer another question's answer, show nothing.
- AI never fills by itself. AI is never sent values, and never guesses pay, work authorization, sponsorship, citizenship, background or criminal history, age, self-ID/EEO or health. Secrets (SSN, government ID, bank, passwords, date of birth) are never stored, sent or logged.
- A job's résumé is never used on another job without a tap.
- Migrations are additive only. No table is deleted or emptied.
- 083's cleaner, `synonyms_en.json` and `clean_vectors.json` are not touched. No vector or bank item is edited to pass a test. Legacy classify code is not deleted.
- No test touches production data. `backend/.env` points at production and is never used as a test database.
- Real recorded pages and Alex's data stay in `local-dev/eval-091` (git-ignored). Only harness code and made-up fixtures are committed.
- New behaviour is ON for everyone by default, with an Admin off switch (FR-1005).

## User stories and requirements

Each requirement says **how we know it's fixed**. A fix only counts when it works on the live page, driven as a user would: real built extension, real headed Chrome, real panel buttons, boxes read back from the page.

Marks used below:
- **(unproven)**: the diagnosis read the cause from code or could not reproduce the problem. Reproduce it first; if it cannot be reproduced, it ships as "needs a live check", never as fixed.
- **(needs a live check)**: no page reachable from this computer can prove it (a bot puzzle, a closed posting, a sign-in). The owner or the tester confirms it.

### US0: A scoreboard whose number we can trust (P0, before any product change)

The last four specs each predicted over 90% and real use showed about 50%. The proofs measured the engine; a user meets the whole chain (learn, keep, match, fit the choice, write the box, show the card, land the tap).

- **FR-001: Judge from the page.** A repeat counts as filled only when the page's own box holds the right value. A row Job Catcher lists as filled while the box is empty or different is WRONG ("claim versus page").
  - **Fixed when:** `answer-key.spec.js` has a case for each (claimed and empty, claimed and different) and both come out wrong; the Socure sponsorship row from the first runs is judged that way.
- **FR-002: Count a question once.** One question on one page is one row (Vertin's work-authorization question was counted twice).
  - **Fixed when:** a unit test on that page's data gives one row.
- **FR-003: No unreviewed fill.** A fill on a question the answer key does not know is listed in `unjudged.txt` with its screenshot. A run does not say "0 wrong" while any is unreviewed.
  - **Fixed when:** the summary prints "unjudged fills: 0" or lists them, and the run's exit line says so.
- **FR-004: Fix the pairs track.** `pairs.py` resets the app's 30-a-minute limit before each resolve and form-answers call, fails loudly on any non-200, and uses an account with a profile.
  - **Fixed when:** 0 non-200 calls; the new pairs baseline on unchanged 0.98.0 is recorded in plan.md (expected about 60.7%).
- **FR-005: Use the job question like a person.** The applicant keeps its 3 made-up saved jobs with their own résumés. Per site the run rotates: pick a saved job, pick "None of these", change the pick. It records how many job questions show before and after.
  - **Fixed when:** the summary has "job questions before / after" per site and a count of sites where the pick did not take.
- **FR-006: Run on the real local stack.** A `--stack=local` mode uses the local backend at `http://127.0.0.1:8000` on local Postgres (`127.0.0.1:54322`) with the real sign-in (`ext.bg({type:"login"})`, credentials read at run time from `local-dev/LOCAL_LOGIN.txt`, never printed). The runner refuses to start unless the database host is `127.0.0.1` or `localhost`. The SQLite mode stays for quick loops.
  - **Fixed when:** a run in this mode completes; a unit test shows the refusal for a non-local host. Headline numbers come from this mode.
- **FR-007: Score what the panel shows.** Per site, with a panel screenshot at every step:
  - source named on each carried row ("Your answer on <site>" / "Profile, from…");
  - card integrity (every card in the data is shown; every tap lands in the box);
  - every Review row belongs to this page;
  - messages with no button or next step (dead ends);
  - seconds from the press to "Done".
  - **Fixed when:** each is a column in `summary.txt` with a total.
- **FR-008: Keep the unseen set unseen.**
  - Batch U1 (the 20 baseline sites) is retired to a "more" group: its misses were read for this spec, and 11 of its 25 listed sites are in the research corpus.
  - Batch U2: at least 15 open postings, frozen before the first product change, scored once on unchanged 0.98.0. A script checks every unseen company against the research corpus list, the 085 company list and every site named in the 091 diagnoses.
  - U2 mixes the big ATSs, company-hosted forms and lesser-known ATSs (Paylocity, Paycom, UKG, ADP, Rippling, Pinpoint, Teamtailor, JazzHR, Personio, Dover, Gem, Wellfound; whichever have an open posting with no sign-in).
  - For unseen sites the output shows totals and counts by meaning only, plus full detail for any WRONG.
  - Batch U3: fresh postings for the final Prove run.
  - **Fixed when:** the check script passes for U2 and U3; plan.md records U2's 0.98.0 baseline.
- **FR-009: Say how sure the number is.** Every percentage prints its 95% range. The final Prove run is three runs of the same list; the spread is reported.
  - **Fixed when:** the `CARRY …` line carries the range; the Prove report has three runs.
- **FR-010: A wrong verdict is checkable.** Each WRONG has a screenshot and a one-line reason.
  - **Fixed when:** `summary.txt` links both for each wrong row.
- **FR-011: Measure Use AI.** A track with the app's AI held by a local proxy for 0, 5, 20, 35 and 60 s, plus an empty reply and a dropped reply. Separately, a real-key check on made-up wordings and a made-up résumé (never in an automated test, key never printed).
  - **Fixed when:** every case ends in a draft or a message with a button, and the track prints seconds to each ending.
- **FR-012: An offline corpus track (private).** The 180 public form definitions in `local-dev/eval-091/research/corpus` are split by company into tune and held-out. For each meaning it reports "would fill / would card / nothing". It complements the live run; it never replaces it.
  - **Fixed when:** `npm run score:carry:corpus` prints both halves in under a minute.
- **FR-013: Test runs do not hurt each other.** A runner closes only the browser processes it started (by its own process ids), never by name pattern.
  - **Fixed when:** code review of the cleanup path; two runs side by side both finish.

### US1: No wrong fill and no wrong card (P1)

Grok's two wrong items, plus the same holes found beside them.

- **FR-101: A bare label never gets a card from similarity alone.** In `decide()`, a box whose label is three words or fewer ("Title", "Company", "Present", "Start") gets a card only through an exact or catalog route.
  - **Fixed when:** the made-up pairs x001–x003 and every row of the diagnosis's bare-label table ("Company", "Employer", "Present", "Start", "Availability", "Experience", "I currently work here", "Title", "Job title", "Position", "Role") return no card through the real local endpoint; "Desired salary", "Relocation" and "Current company" still carry.
- **FR-102: The asked thing must match.** No card when only one side is a how-did-you-hear question, or only one side is an office-days question.
  - **Fixed when:** a pytest table; pairs track "how-heard offered on Title" = 0.
- **FR-103: Résumé entry boxes never reach answer-once.** A box inside a job, school or reference entry is skipped by the extension and by the app. An entry is recognised by its heading without a number, or by its neighbours (Company, Title, From, To, Start date, End date, School, Degree, "I currently work here").
  - **Fixed when:** a made-up page with an un-numbered "Experience" block shows no card on "Title"; the same on the recorded Bosch SmartRecruiters page (shadow roots, see FR-806). SBT Global itself is **(needs a live check)**: a bot puzzle blocks it from this computer.
- **FR-104: My details never go into someone else's box.** A personal value (contact, address, links) is never filled when the label names another owner or thing: company, employer, school, manager, supervisor, recruiter, reference, emergency contact, spouse, store, office, licensure, "where you studied", "(X only)". One guard, used by every layer (matcher non-exact layers and the legacy path).
  - **Fixed when:** every row of the diagnosis's tables A and B ("Company LinkedIn page", "Employer website", "Company address", "Home Address CEP (Brazil Only)", "Employer city", "State of licensure", "Manager's LinkedIn", "Work email", "Country where you studied", "Zip code of the store you are applying to") ends as no fill or a card, in vitest and pytest, and on the made-up local page through the real extension.
- **FR-105: The old path may not overrule the matcher.** When the matcher declines, the legacy rules fill only on an exact whole-label match or an `autocomplete` token. A bare keyword hit becomes a card.
  - **Fixed when:** "Company website" and the relocate/commute compound question ("currently located within, or planning to relocate to be within, a reasonable commute") get no fill; live on SoFi with a made-up profile.
- **FR-106: Keyword yes/no rules need the whole question.** `shift`, `relocate`, `clearance` and `minor` rules fire only when every word of the question is covered by the rule or by filler, with a length limit. The place-bound and two-things-at-once checks run on every path.
  - **Fixed when:** "sales territory … different time zones", "night shift schedules in a hospital", "sponsorship for a security clearance" and "Minor" get no fill; live on Toast with a made-up night-shift answer.
- **FR-107: A removed value is never written.** Before a press writes anything, a held profile copy older than about 10 s is checked against the app (cap about 1.5 s). After a profile save in the app, the extension drops its copy.
  - **Fixed when:** the removed-link sequence on live Vercel (press at 0 s, 5 s and 70 s after removing LinkedIn) leaves the box empty each time.
- **FR-108: A text-only key never claims a Yes/No box.** Address lines, city, postal code, names and date parts never answer a yes/no question. "suite" counts as an address word only in an address context.
  - **Fixed when:** "Experience with Google suite of products?" and "Are you available to work one weekend per month?" become plain new questions (vitest, and live on Kravet).
- **FR-109: Text written for one company is never offered on another.** A cover letter or motivation essay is never shown as "Use '…'" on another company's box; the row offers "Write a draft" only. The same for an entry's "Current company", "Description" and "Summary" on a different entry, for company-specific location questions, and for travel and time-zone look-alikes.
  - **Fixed when:** pairs track wrong cards = 0 of the not-the-same pairs (37 today: essay 19, entry boxes 8, company location 4, travel/time zone 3, how-heard on Title 3); the Cover Letter row on Turner and Vertin shows no saved text.
- **FR-110: No invented dates.** A date part the résumé does not hold is never filled: no `YYYY-01-01`, no September 1 / June 1, no year typed into an `MM/YYYY` box. It becomes a one-tap card (US8).
  - **Fixed when:** vitest on a years-only résumé; live on LifeMD the Education Start date never holds "02/1920" or any month the résumé lacks.
- **FR-111: The list on screen decides whose résumé goes in.** When the job list shows "my usual résumé", a saved job's résumé is never used, whatever the panel's internal state says (US6).
  - **Fixed when:** the no-change-event pick test in FR-602.
- **FR-112: Every fill is in the review (unproven).** On live Vertin a work-authorization answer was on the page but not in the fill list. Find the cause; every box Job Catcher wrote has a Review row.
  - **Fixed when:** the scoreboard's "on the page, not in the list" count is 0 on all sites.

### US2: What you answer is kept (P1)

Three of the five proven causes of Grok's misses are answers that were never kept.

- **FR-201: A pick in a drawn list is learned.** A choice picked in a Greenhouse-style list (the input stays empty; the choice shows beside it) counts as the user's answer after a real press on that list.
  - **Fixed when:** live on Gusto: pick "No" on "at least 5 years of IT support", leave, open the page again → the answer is offered. The same for Vercel's three picks. A vitest on the list's layout; Job Catcher's own writes are not learned.
- **FR-202: A self-ID tap is really saved.** The app accepts the user's own tapped choice (a word or a list) for a self-ID field and stores it as on, with the choices. It is still sensitive, saved only on the tap, and never sent to AI. The panel shows the real result: "Saved" only when the app took it, otherwise a plain refusal with a next step.
  - **Fixed when:** live: tap Race on Socure → "Save for next time?" → tap → the app answers 200, and Race is offered on the next site. A pytest for the stored shape; a vitest that a refusal is shown, not dropped.
- **FR-203: Status lists and personal answers offer a save.** A typed or picked answer on a personal question with no named field (a work-authorization status list) shows "Save for next time?" with one button. Later it fills only where the page has the same choice word for word; otherwise the page's choices are shown as taps.
  - **Fixed when:** live on Vercel: pick the status → the card appears → second visit fills it. This is Grok's "Save for next time never appeared".
- **FR-204: A sensitive answer is kept on its own field.** The user's own typed or picked answer to pay, work rights, self-ID or age questions is saved on the catalog field it means, not under that one wording. It stays unconfirmed until the "Save for next time" tap. The value must fit the field's choices. Never from AI.
  - **Fixed when:** pairs track with only this change: no new wrong fill among the not-the-same pairs, and same-meaning carry rises (research measured +10 points offline).
- **FR-205: How-did-you-hear teaches one place.** A how-heard box always updates `app.how_heard`, never a new custom question.
  - **Fixed when:** after two how-heard answers on two sites the store holds one how-heard answer (pytest and the live run's store dump).
- **FR-206: The choice wording you pick is remembered.** Each tap or pick stores the page's own choice text beside the answer's meaning (an additive table), so "Man" answers a list that says "Man" next time.
  - **Fixed when:** vitest; live: pick "I am not a protected veteran" once, and a later list with that wording fills.
- **FR-207: Each kept answer knows its company.** The site is stored as host plus company (additive column), so sources can read "Chime (Greenhouse)" and a company-specific answer is not offered elsewhere.
  - **Fixed when:** pytest; existing rows keep working with no company.
- **FR-208: Résumé gaps are answered once.** A month or start year typed for a résumé entry is kept on that entry. Years of experience typed for a subject are kept per subject.
  - **Fixed when:** vitest and pytest; live on Breezy the typed school start date is offered on the next site.
- **FR-209: Learning is proven on Postgres.** The learn and save tests of this story also run against local Postgres (090 lost whole batches to a Postgres-only error).
  - **Fixed when:** the `--stack=local` scoreboard run shows 0 failed saves in the app log.

### US3: What is kept comes back, on any wording (P1)

- **FR-301: Private questions are matched by rules.** Pay, work-rights, self-ID and age boxes go through the no-AI rules. They are kept out of the AI phase only. "Never sent to AI" must not mean "never matched".
  - **Fixed when:** pairs track self-ID (0 of 44 today), pay (0 of 14) and work rights (5 of 36) carry, with 0 wrong; a test shows no private box in any AI request.
- **FR-302: Read the question's parts.** For the top families, the reading keeps typed slots: which country, how many days and where, how many years of what, pay period and currency, which company. The same slots → the answer carries. A differing slot → a card that names the difference. Unknown → a card.
  - **Fixed when:** corpus track read rate for work authorization, sponsorship, office days, years and pay rises on both halves; the four patterns in plan.md Area C produce a fill or a card.
- **FR-303: Work authorization and sponsorship.** "The country where you are applying", "the stated location" and similar mean the job's country. Fill only when the kept answer is for that country; otherwise a card. On a status list: fill only on a learned or word-for-word choice; when the kept Yes/No answers rule out all but one choice, offer that one as a card.
  - **Fixed when:** Vercel and Datadog-style status wordings (made-up copies) give a card or a fill; a made-up "Are you a Singapore citizen?" still gets nothing for a U.S. profile.
- **FR-304: How did you hear.** The profile's answer is offered by meaning: filled as "check it fits" where one choice fits, a card where the wording differs, and the page's own choices as taps where none fits (remembered for that site). It works on a list, a tick list ("select all that apply") and a text box. Two how-heard wordings always produce at least a card.
  - **Fixed when:** live on Gusto (tick list), Vercel (list), Chime (text) and Planned Parenthood: a fill or a card whose tap lands. No "isn't known here" line. Anthropic is **(unproven)**: the question is no longer on that form.
- **FR-305: Fit the answer to the page's choices.** A kept answer picks the one choice with the same meaning, even when another choice is unreadable, unless an unreadable choice shares its key word. Decline wordings ("Prefer not to tell", "I do not wish to identify at this time", "I don't wish to answer"), "self-describe" and "not listed", "Man"/"Woman", bracketed asides and "/ third gender" are read. No single fit → a card with the page's choices.
  - **Fixed when:** every real list from the baseline and the corpus is a test with a must-not-match twin; `optfit.mjs` placement rates rise (gender 62%, race 52%, veteran 43%, disability 22%, how heard 10% today) with 0 wrong.
- **FR-306: Self-ID carries.** Race, gender, veteran and disability answers given on one site are filled or carded on the next, on lists, radios (Kravet, Quora), "mark all that apply" and key-style labels ("VeteranStatus"). Radio groups are read by their legend. Where the Sensitive answers switch is off, the row says so with one button to turn it on.
  - **Fixed when:** live on Kravet (Gender, Race, Veteran), Chime, Gusto, Vercel and Socure. These are 31 of the 55 baseline misses.
- **FR-307: Years of experience.** "At least N years of X", "N+ years", "one year" (number words, singular) are read. A kept number for the same subject answers the threshold as a fill ("Profile, from your 4 years of IT support"). A related subject, the résumé's total, or a Yes/No given at another threshold gives a card. Never a fill from a guess.
  - **Fixed when:** live on Gusto (5 years) and Kravet (one year): a fill or a card. LifeMD "2+ years" is **(unproven)**: that posting is closed; covered by a made-up copy.
- **FR-308: Office days and commute.** An earlier office answer is offered as a card that says what differs ("You said Yes to 4 days in New York or Seattle; this asks 5 days in New York"). Number words are read. The best match wins (same day count, then same place, then newest). Never a fill on another company's site.
  - **Fixed when:** live on Vercel and Chime; the "chicago office" card on Chime reads "You said Yes on <company> to a similar question", and is no longer the top pick when a closer answer exists.
- **FR-309: Relocation on button pairs (unproven).** Ashby Yes/No buttons took the relocation answer on some questions and not others (Socure, Replit, Kalshi). Reproduce, then fix by how the control behaves, not by site.
  - **Fixed when:** live on Socure the relocation question is filled or carded.
- **FR-310: Pay.** "Salary requirements", "Desired pay rate/salary" and similar get the pay card (US9's pay flow). A tap fills the box, and sets a period list beside it when the page has one. A list of amounts or an hourly job is **(unproven)**; Weston's posting is closed, so it is covered by a recording or a made-up copy.
  - **Fixed when:** live on Turner both pay cards fill when tapped; Vertin and Anova show one pay line with its tap.
- **FR-311: A card's tap always lands.** Tapping "Use it" writes the box, or the row says why not with one next step.
  - **Fixed when:** scoreboard card integrity = 100% (3 failures today: Gusto and Vercel how-heard, Turner pay).
- **FR-312: Fixed lists.** Built-in tables for U.S. state name ↔ code, countries, and an education ladder. Two choices that fit equally (BA versus BS) → a card.
  - **Fixed when:** vitest tables; live on Anova (US8).
- **FR-313: The carry test goes through the extension.** `backend/tests/test_090_alex_repeats.py` stays as a server check; the carry gate is the real wordings through the built extension (the scoreboard and an e2e on made-up copies of each missed wording).
  - **Fixed when:** the e2e exists and failed on 0.98.0 first.

### US4: Every fill says where it came from (P1)

- **FR-401: Every fill has an origin.** "Your answer on Chime (Greenhouse)", "Profile, typed in the app", "Profile, from your old profile", "Profile, from your résumé", "Profile, from your 4 years". No bare "Profile", "Remembered", "Your earlier answer" or "Your saved answer" as a source.
  - **Fixed when:** scoreboard "source named" ≥ 95% of carried rows (1 of 84 today); a panel vitest per origin.
- **FR-402: A site reads as a name.** One `siteName(site, company)` gives "Chime (Greenhouse)" or "Lever"; an unknown host shows its domain without "www". A raw host is shown only when nothing better is known. An internal field name is never shown as a site.
  - **Fixed when:** vitest (Lever, a Workday tenant, an unknown host); the Weston-style card reads "You said 'Careers Page' on <company> (Lever)". Grok's "jobs.Jever.co" is **(unproven)**: our captures read "jobs.lever.co"; the fix removes the raw host either way.
- **FR-403: A profile value you did not expect can be removed.** A link filled from the profile shows where it came from and a "Not mine: remove" action.
  - **Fixed when:** live on Vercel with a made-up imported LinkedIn: the row says "Profile, from your old profile", and the tap removes it and clears the box. Grok's "LinkedIn was not in the profile" is **(unproven)**: only production history can confirm, and this computer does not read it.
- **FR-404: Same host, other company.** An answer from another company on the same ATS host (Chime → Gusto) names that company.
  - **Fixed when:** vitest; live Chime → Gusto.
- **FR-405: Sensitive rows keep their mask and gain a source.** Review still hides the value of a sensitive row, and its source line names the origin.
  - **Fixed when:** panel vitest.

### US5: Use AI always ends in a draft or a plain message (P1)

- **FR-501: Fast on the default models.** The app asks for answers with the model's thinking turned off, and retries without that setting if the model refuses it. The default list drops the model that never answers.
  - **Fixed when:** real-key check on made-up wordings: Headline, "Why are you interested" and an essay each return a draft in about 20 s or less, 3 of 3, twice. Pytest for the request body and the fallback.
- **FR-502: One deadline chain.** App: Use AI about 8 s per model and 15 s in all; essay about 15 s per model and 20 s for both tries together. Extension: 25 s around the whole request, including finding the job. Panel: 30 s. Each layer is shorter than the one above it.
  - **Fixed when:** pytest and vitest on the constants and on the shared two-try budget.
- **FR-503: Any ending shows something.** A reply with no status, an empty reply, a dropped reply or a panel timeout shows "AI didn't answer in time." with [Try again].
  - **Fixed when:** vitest for `null`, `{}` and `{timedOut:true}`; the FR-011 delay track.
- **FR-504: The wait survives the panel.** The request and its result live outside the row, keyed by tab and box. Folding a section, a redraw or a tab switch shows "Writing…" or the result when the row comes back.
  - **Fixed when:** vitest for a remount mid-wait; live on Socure, folding "Need you" at 6 s keeps the wait line.
- **FR-505: Every wait says it is working.** The wait line shows in every busy state, including after the résumé tap and after "Write it".
  - **Fixed when:** panel vitest; screenshots from live Anthropic and Socure.
- **FR-506: A timeout costs nothing.** Timeouts are refunded. One daily number is used everywhere. The limit message has a next step.
  - **Fixed when:** pytest; the limit line has a button.
- **FR-507: One tap fewer for the usual résumé.** When the draft would use the user's usual résumé and the job has none of its own, the "Write it from <résumé>?" tap is skipped; the "From:" line already names it. A job's résumé on another job still needs the tap. (Default chosen here; listed first in the PR's owner notes.)
  - **Fixed when:** panel vitest for both cases.
- **FR-508: Short boxes get short drafts.** A one-line box (Headline) gets one line of about ten words.
  - **Fixed when:** the real-key check.
- **FR-509: AI's limits are unchanged.** `specs/090-grok-097/ai-refuse-cases.json` still passes 100% on both sides; how-heard and acknowledgement rows still show no Use AI.
  - **Fixed when:** the existing pytest and vitest.

Which of the two silent paths Grok hit on Render is **(unproven)**. Both are closed by FR-503 and FR-504. The owner still sets Render `NVIDIA_MODELS` (plan.md, owner actions).

### US6: One job question that always works (P1)

- **FR-601: One job question at a time.** Before the fill: one question. After a pick: "Filling for <job or your usual résumé> · Change", and no question. A row that needs the job says "Pick the job above" with [Show me], never a second picker.
  - **Fixed when:** panel vitest; scoreboard "job questions before / after" is 1 / 0 on every site (2 / 1 on 46 of 46 today), including Vertin, LifeMD and the Jobvite stand-in.
- **FR-602: The pick you see is the pick used.** The job choice is read from the list itself when the button is pressed. Better: tap rows (the likely jobs, "Another job…", "My usual résumé") where one tap confirms and fills. With nothing picked, the button says "Pick a job in the list first."; it is never silently dead.
  - **Fixed when:** a vitest that sets the list with no change event: usual shown → usual used; live on Gusto the "None of these" pick fills without a refresh. That this is Grok's exact path is **(unproven)**; it matches all three symptoms.
- **FR-603: "My usual résumé" works from anywhere.** Every way of choosing the usual résumé confirms the choice, so "Fill this page" is enabled.
  - **Fixed when:** panel vitest; live on Chime.
- **FR-604: The card follows the page.** After "Save this job", a page change or a job match, the card shows the current state without a reload.
  - **Fixed when:** live on Socure: save the job → the card says "Filling for <job>".
- **FR-605: No instruction without its button.** "Press Autofill to try anyway" never shows while the only button is the pick.
  - **Fixed when:** panel vitest.
- **FR-606: A pick is not a link.** Picking a job for its résumé never marks the page as that job (so "mark applied" cannot move the wrong job).
  - **Fixed when:** an existing-behaviour vitest stays green.

### US7: Review, "applied" and speed tell the truth (P1)

- **FR-701: Review shows this application only.** The review record belongs to one application: site plus posting, or the saved job. Another company on the same ATS host, or the same saved job picked on another site, starts a fresh record. A tab only ever gets its own record.
  - **Fixed when:** `test/review-log-086c.spec.js` gains Chime → Gusto and same-job-on-two-sites; scoreboard "Review rows from another page" = 0 (19 sites today).
- **FR-702: Done means done.** The panel says Done and shows its lists as soon as the rules have settled. AI page mapping and AI cards arrive afterwards under a quiet "Looking for more with AI…" line. After an AI timeout, that host is skipped for about 10 minutes.
  - **Fixed when:** live on Chime with the app's `/v1/fill-map` held 20 s: Done in 10 s or less; scoreboard time to Done ≤ 10 s on 9 of 10 sites.
- **FR-703: "Applied" says when and how (unproven).** The badge reads "Marked applied <date> (<how>) · Undo". "I submitted it: mark applied" is not a main button before anything is filled or a Submit is seen. Why Socure showed it for Grok needs one read of that job's history by the owner.
  - **Fixed when:** panel vitest; the Socure cause is **(needs a live check)**.

### US8: Boxes that fill (P2)

- **FR-801: BambooHR lists open (Anova State).** A scripted click carries a click count, and choices still hidden are not counted as showing.
  - **Fixed when:** live on Anova: State = Oregon, with and without "Allow typing".
- **FR-802: Highest Education fits (Anova).** "College - Associates" and "College - Bachelor of Science" are read as degree levels; "Some College" and "College Degree" are not picked for a degree holder.
  - **Fixed when:** vitest table; live on Anova.
- **FR-803: Say what really happened.** When a list never opened, the row says "Couldn't open this list. Pick it on the page.", not "None of its choices matched".
  - **Fixed when:** vitest; live.
- **FR-804: Breezy school start date.** When the résumé has no start year, the row says so and offers "Answer once", kept on that résumé entry.
  - **Fixed when:** live on Turner with a résumé whose school has no start year.
- **FR-805: SmartRecruiters City (needs a live check).** Suggestion lists are found through shadow roots.
  - **Fixed when:** the recorded Bosch page and a made-up shadow page pass. Whether the site's search answers scripted typing is unknown.
- **FR-806: SmartRecruiters Experience and Education (needs a live check).** Section headings are found through shadow roots and custom title elements, so entry boxes get their section. This also closes the "Title" card (FR-103).
  - **Fixed when:** the recorded Bosch page gives "Experience" as the section of its Title box.
- **FR-807: Workable dates.** A value is typed only in the box's own format. A year with no month becomes a one-tap month card. The month is picked through the page's own calendar.
  - **Fixed when:** live on LifeMD: Start and End dates hold `MM/YYYY`, or the row shows the month card. Never a wrong date.
- **FR-808: A failed write cleans up.** After a failed write the box is restored and any open dialog is closed. A second date box is never opened while one is open.
  - **Fixed when:** live on LifeMD with a years-only résumé and typing allowed: the page stays responsive (it froze in 3 of 3 runs today).
- **FR-809: One job at a time is one clear step.** "Job 1 of 2 is in. Press Update on the page, then Fill next job." [Fill next job]. The "couldn't place them" card shows only when nothing was placed.
  - **Fixed when:** live on LifeMD and Vertin.
- **FR-810: A phone box is not a search box.** Phone, email, link and number boxes never take the search-box path, and a neighbour's list is not theirs.
  - **Fixed when:** live on Kravet and LifeMD: the phone is under "Filled and checked".

### US9: Plain messages, one button each (P2)

- **FR-901: One line, one button, per row.** One function decides what a "Need you" row says and its one main button. Reason, note, saved answer, past answer and taps can no longer contradict each other. Every message in plan.md's message table is replaced as listed.
  - **Fixed when:** a vitest table with one case per reason, each with one line and one main button; a grep test finds none of these in `extension/`: "doesn't fit this job", "isn't known here", "has no \"Present\"", "couldn't place them", "No suggestion matched", "yours to fill", "yours to pick".
- **FR-902: Pay shows both units, one tap.** "Your saved pay: $75,000 a year (about $36.06 an hour)." with [Use $75,000 a year] and [Use $36.06 an hour]. The hourly figure is the yearly one divided by 2,080, shown only as a tap, never filled by itself. The cases are in plan.md.
  - **Fixed when:** vitest per case; live on Turner, Anova and Vertin.
- **FR-903: Cards are named for what they are.** "Your saved pay", "Asked before", "Didn't stick", not "New question", for rows that have a saved answer, a past answer or a refused write.
  - **Fixed when:** vitest on the deck label.
- **FR-904: A question is listed once.** A row the card deck shows is not also listed in "Need you" (left over from 090).
  - **Fixed when:** panel vitest.
- **FR-905: The status line counts what is left.** "Filled 4. 7 required questions left: answer them below." "All filled. Check the page, then press Submit yourself." only when none are left.
  - **Fixed when:** panel vitest; live.
- **FR-906: Use AI only where AI can help.** Not on dates, closed lists, private questions or rows the page refused.
  - **Fixed when:** vitest on `aiAction`.
- **FR-907: One name for the button.** "Fill this page" everywhere; no "Autofill this page" or "press Autofill".
  - **Fixed when:** grep test.
- **FR-908: Small fixes from the table.** The list placeholder "Select an option..." is not a tap; "Undo can't clear this choice" shows only after a failed Undo; the focus card hides when the box already has a row; a file box is named "Résumé upload"; "Save the job below so it's tracked." is removed.
  - **Fixed when:** vitest per item.
- **FR-909: A first-time user can follow it.** Panel screenshots from the live run are read at every step: is it clear, is there one obvious button, any dead end?
  - **Fixed when:** scoreboard dead ends = 0; the reviewer's pass over the screenshots is recorded in the PR.

### US10: Every website, and the proof (P1)

- **FR-1001: Seen and unseen side by side, every round.** Each scoring round reports carry and wrong for report, more and unseen separately. A fix that moves only the seen groups is not good enough.
  - **Fixed when:** plan.md's round table has a row per round.
- **FR-1002: General rules only.** Carry fixes are written by the meaning of the question, the type of the answer and the structure of the page. No company or host names are added to engine code for carry.
  - **Fixed when:** a grep of the diff finds no new host name in the matching code (widget drivers keyed on behaviour are allowed; existing site adapters stay).
- **FR-1003: The Prove run.** Real local stack, real sign-in, one panel, three runs, with typing allowed and without, on report + more + U2 + fresh U3.
  - **Fixed when:** the Prove report is in the PR.
- **FR-1004: Say what was not measured.** SmartRecruiters and Pinpoint behind their walls, Workday, Indeed, ZipRecruiter, iCIMS, real uploads that the site parses, and branded Chrome with its own autofill are listed "not measured", never "passing".
  - **Fixed when:** the list is in the PR.
- **FR-1005: On for everyone, with an off switch.** The new learning and carry behaviour is on by default for every account, behind one Admin switch.
  - **Fixed when:** pytest for the default and the off state; a fresh non-admin account gets the behaviour.

## Grok's report, item by item

| Grok's item | Requirement | State |
|---|---|---|
| Carry 14 of 27 | SC-2, US2, US3 | |
| Missed: Anthropic how-heard | FR-304 | unproven (question no longer on the form) |
| Missed: Gusto how-heard | FR-304, FR-311 | proven live |
| Missed: Gusto "5 yrs IT support" | FR-201, FR-307 | proven live |
| Missed: Gusto work authorization, sponsorship | FR-602 | filled in 4 local runs; follows the stuck picker (unproven) |
| Missed: Vercel work authorization | FR-203, FR-303 | proven live |
| Missed: Vercel "NY office 5 days/wk" | FR-201, FR-308 | proven live |
| Missed: Vercel "where did you first hear" | FR-201, FR-304 | proven live |
| Missed: LifeMD "2+ yrs IT support" | FR-307 | unproven (posting closed) |
| Missed: Weston salary requirements | FR-310 | unproven (posting closed) |
| Missed: Kravet "1+ yr desktop support" | FR-307 | proven live |
| Missed: Kravet EEO Gender, Race | FR-202, FR-305, FR-306 | proven live |
| Generic source lines | FR-401, FR-404 | proven live |
| "On jobs.Jever.co" | FR-402 | raw host proven; the "J" unproven |
| No "Save for next time" on Vercel work authorization | FR-203 | proven live |
| Wrong: Vercel "LinkedIn Profile" | FR-107, FR-403 | a profile fill of a real question; stale-copy wrong fill proven live |
| Wrong: SBT "Title" card | FR-101, FR-102, FR-103, FR-806 | proven offline and on a local page; SBT needs a live check |
| Review leaks (Chime, Gusto) | FR-701 | proven live |
| Use AI 0 of 3 | FR-501 to FR-506 | slowness proven; two silent paths proven; Grok's path unproven |
| Picker stays (Vertin, LifeMD) | FR-601 | proven live |
| Two pickers (Weston) | FR-601 | proven live |
| Gusto "None of these" stuck | FR-602, FR-603 | mechanism proven; Grok's path unproven |
| Chime 25–30 s "Double-checking" | FR-702 | proven live |
| Chime card cites "chicago office" | FR-308 | proven |
| Socure "Tracked as applied" | FR-703 | not reproduced; needs a live check |
| Anova Highest Education, State empty | FR-801, FR-802, FR-803 | proven live, fixes proven live |
| Turner Education Start date, no note | FR-804, FR-110 | proven live |
| SBT City empty, Experience/Education | FR-805, FR-806 | needs a live check |
| LifeMD "couldn't place them", dates, open draft | FR-807, FR-808, FR-809 | proven live |
| Kravet phone under "Check these" | FR-810 | proven live, fix proven live |
| Kravet "None of its choices matched" | FR-108 | proven |
| Turner "Not on your résumé… no "Present"…" | FR-901 (row 2) | proven live |
| Weston "isn't known here: yours to pick" under a card | FR-901 (row 3), FR-304 | proven live |
| Anova/Vertin "Your saved pay doesn't fit this job…" | FR-902 | proven live |

## Success criteria

- **SC-1: 0 wrong.** 0 wrong fills and 0 wrong cards on the scoreboard (live, judged from the page, every group including unseen; pairs; recorded), with 0 unreviewed fills. `npm run score` and `npm run score:084` report 0 wrong. This is a release blocker.
- **SC-2: Carry ≥ 90%.** On the live scoreboard, at least 90% of repeats are filled, or carded with a tap that lands. Fills name their source site or profile origin (≥ 95% of carried rows). Report, more and unseen are reported separately with their 95% ranges; the target is ≥ 90% in each. A group below 90% is reported as not met, with its misses by meaning, never hidden.
- **SC-3: Use AI always ends.** Every Use AI press ends in a draft or a plain message with a next step. On the default model list a draft arrives in about 20 s or less.
- **SC-4: Every listed bug is fixed or marked.** Each row of the table above is fixed with its proof passing on the live page, or marked "needs a live check" in the PR with the reason.
- **SC-5: Plain words, one button.** Every listed message is replaced. Scoreboard dead ends = 0, job questions 1 before and 0 after, Review rows from another page = 0.
- **SC-6: Unseen counts.** The unseen set's carry and wrong count are in every round's report, and the final Prove run includes fresh unseen postings.
