# Feature Specification: Knows you, organized (049)

**Feature Branch**: `049-sweep-organize`
**Created**: 2026-12-01
**Status**: Draft — Tester Bot 0.55.0 findings triaged 2026-12-01 (1 blocker, 8 majors, 11 minors): being fixed first as Job Catcher 0.55.1 in 4 PRs (honest bot scoring = this spec's PR A core; browser bot stall/Stop; Apply for me location/dropdowns/hangs; builder skills/letter placeholders/Ask/phone). The rest of this spec follows.
**Input**: Owner after the 045–048 build: the bot doesn't use my master résumé, can't suggest titles from it, and shows jobs that aren't my title — "it's not like my AI flow". Do a full sweep against the vision and a full UI/UX organization pass: "organization is the name of our app — mega organize everything, easy for different scenarios."

## The vision (what every part must live up to)

A personal job bot that **knows you** — "find me jobs", "apply to this one for me" — the way the owner's Claude/Grok flow works today: it reads your master résumé, knows which titles fit you, judges each job honestly, tailors your files, fills the application, and keeps everything organized. **For everyone, any field, anywhere. No AI required**; AI is an optional boost. Every decision shows why. Phone does everything the computer does.

## What the sweep found (research.md has the evidence)

**It doesn't know you yet**
1. Bots never read the master résumé (only a résumé type's linked résumé, often none); scores mostly use a short key-skills list.
2. Bots can't suggest titles from the résumé (only Claude Scout can).
3. Off-title jobs from job APIs and boards skip the title filter and can score 7/10 ("great").
4. The skills list behind scoring, the résumé builder, skill cards and letters is tech/office only — a nurse or welder gets meaningless matches.
5. What the app knows about you is spread over ~12 places with the same setting in several (minimum pay in 3, place in 3, skills in 4).
6. Apply for me doesn't tailor by itself; the Claude flow does.
7. Bots learn almost nothing from keeps, skips and applies.

**It isn't organized yet**
8. Job hunting lives in 3 places (Scout, Bots, Matches) with separate results and history.
9. "Today" lives in 3 places; Getting started in 2 and never mentions bots.
10. A job page has 4 apply buttons and 12 blocks above the description.
11. Résumé pickers in 6+ places; "me" data in 4 places; résumé types are edited inside the Claude Scout tab.
12. Phone: folders can't be created, renamed or bulk-moved; Bots is buried in More. Follow-up days can't be set anywhere.
13. Names drift: collection/folder, résumé type/track, Scout/bot, Rules/Instructions, page titles ≠ nav labels.

## User Scenarios & Testing

### User Story 1 — It knows me from my résumé (Priority: P1)

I upload my résumé once. From then on bots, scores, the résumé builder, letters, Apply for me and a connected AI all read the same "About me": my master résumé, past titles, years (worked out from dates), skills (from the résumé, my skills rows and "Skills I have"), certifications/licenses, place, pay, and things to avoid.

**Acceptance**: a bot made with no typed titles or skills still scores from the master résumé; changing my minimum pay in one place changes it everywhere; Claude's profile text includes the same facts.

### User Story 2 — Jobs that are actually for me (Priority: P1)

Every source applies the title filter (close and related titles kept). A job whose title doesn't fit can never be "great". Skills are matched with words for my field (healthcare, trades, logistics, retail/food, education, finance, office, tech…) plus the words in my own résumé; soft skills don't count. Licenses/certifications a job needs that I don't show are flagged. Off-field sources (remote-tech feeds) only run for fields they serve.

**Acceptance**: in the test bank, no off-title job scores ≥ the bar; a nurse's and a welder's résumés get sensible matches and scores.

### User Story 3 — Titles I'd be good at, without AI (Priority: P1)

Making a bot offers titles from my past job titles, a related-titles table for my field, and the level my years suggest; I tap the ones I want. With an AI connected, it can suggest more.

### User Story 4 — Apply for me tailors by itself (Priority: P1)

When a job has no résumé of its own, Apply for me builds one from my pieces (and a letter from my stories, if I have any) and shows it with the before/after match for my OK.

### User Story 5 — One place for each thing (Priority: P1)

Four areas — **Find · My Jobs · Apply · Me** — plus one **Today**:
- **Find**: bots (Claude Scout becomes a bot type "Claude searches for me"; saved searches become bots), board search, one Results and one History.
- **My Jobs**: list/board/folders, with emails and follow-ups inside each job.
- **Apply**: one Apply button with a chooser (Open the posting myself · Apply for me · Apply with my AI when connected); tailoring is step 1 inside it.
- **Me**: profile & answers, résumés + résumé types + skills, cover letters + stories, my AI, email connection, account (incl. follow-up days).
- **Today** (top of My Jobs and the phone's first tab): new finds, what needs me, waiting OKs, follow-ups, getting started.

**Acceptance**: each job appears in one results list; there is one Today; a job page has one Apply button; résumé types are edited under Me.

### User Story 6 — Phone does everything (Priority: P1)

Phone bar: Today · Find · Ask · Inbox · Me. Folders can be created, renamed, deleted and bulk-moved on phone and computer. Every screen follows one layout: title = nav label + one-line purpose, one primary action, ≤3 sections with the rest under "More".

### User Story 7 — Learns from what I do (Priority: P2)

Each skip reason maps to a setting offer (too senior → lower level, too far → smaller radius, pay → raise floor, not my field → avoid title). Keeps and applies move titles and companies up. Anonymous title↔field links shared across users help new users (no personal data).

### User Story 8 — Different people, same app (Priority: P2)

Scenarios that must be smooth (tap counts in success criteria): brand-new user in any field; daily routine; one tailored application; tracking after applying; organizing 40 jobs; teaching answers once; with a connected AI; never using AI.

### User Story 9 — Smart boost: a little AI, only if I want it (Priority: P2, owner approved 2026-12-01)

A switch under **Me → My AI → Smart boost** (off until I turn it on, with plain words: "Uses AI to suggest things. Your résumé and the job text are sent to NVIDIA to do this."). When on, four helpers appear — each a **suggestion I tap to accept**, never automatic:

1. **Titles I'd be good at** (bot setup, résumé types): AI reads my résumé and suggests titles; shown next to the rule-based suggestions, marked "Suggested by AI".
2. **A second look** (bot results): after the rules, AI re-reads only the top few results (≤10 per run) against my résumé and adds a short "AI says: strong fit — 6 of your skills, but asks for Epic" note and a nudge to the order; the rule score stays visible and the user's choices still rule.
3. **Answer a new question** (Apply for me Needs-you, Job Catcher): for a question the answer bank doesn't know, AI drafts an answer from my profile and résumé; I tap Use it / Edit / No. Never for self-ID, consent, legal-fact or salary questions unless my profile already answers them (then it just reuses that).
4. **Reword this bullet** (résumé builder): AI offers a rewording of one bullet toward the posting; I accept each one; locked facts (titles, employers, dates, numbers) can't change — a check refuses any rewording that adds a skill, tool, number or employer not in the original bullet or my résumé.

**Acceptance**:
- With the switch off, or the key missing/failing/over limit, every screen works exactly as with rules only — no errors, no empty spaces (helpers simply don't show, or show "Not available right now").
- Each helper has a per-person daily cap and results are cached (same input → no new call).
- Nothing an AI suggests is saved, filled or sent without my tap.

### Edge Cases (AI)

- The configured model is retired (HTTP 410) or a call fails/times out → fall back silently; the owner's health view says which model failed and suggests the next one.
- AI suggests a title I'm not qualified for → it's only a suggestion; rule checks (levels, licenses) still apply to bot results.
- AI output can't be parsed → dropped, no partial use.

### Edge Cases

- No résumé uploaded: Today and bot setup lead with "Add your résumé"; bots still run on typed titles.
- Several résumés: the master is the default; a résumé type may point to another.
- Fields not in the tables: fall back to the user's own résumé words; nothing crashes or claims a match.
- Renames must keep old links working (redirects).

## Requirements

- **FR-001**: One "About me" service MUST supply résumé text, past titles, years, skills, certifications, place, pay and avoid-words to bots, scoring, builder, letters, Apply for me and Claude's profile text; résumé types hold only overrides.
- **FR-002**: Bots MUST use the type's résumé, else the master; scoring MUST blend key skills, résumé skills and "Skills I have".
- **FR-003**: The title filter MUST run for every source; a title score of 0 MUST cap the total below the bar; unknown skills MUST NOT count as half a match.
- **FR-004**: Skill words MUST come from per-field data files chosen by the user's field(s) plus the user's own résumé terms; soft skills excluded from scoring.
- **FR-005**: Missing licenses/certifications MUST be flagged and lower the score; degree and max-years rules applied as flags.
- **FR-006**: Bot setup MUST suggest titles from past titles + related-title tables + level from years, and prefill place/country/currency from the profile.
- **FR-007**: Apply for me MUST build a tailored résumé (and letter when stories exist) when the job has none, for the user's OK.
- **FR-008**: The app MUST be reorganized into Find · My Jobs · Apply · Me + Today per User Story 5, with redirects from old routes.
- **FR-009**: Phone nav MUST be Today · Find · Ask · Inbox · Me; folders fully manageable on phone; follow-up days settable.
- **FR-010**: A glossary MUST be applied everywhere (Folder, Résumé type, Bot, Apply for me / Apply with my AI, Rules, "Résumé"); page titles equal nav labels.
- **FR-011**: Skip reasons and keeps/applies MUST feed learning as described in User Story 7 (offers need a Yes).
- **FR-012**: Tester Bot findings for 0.55.0 MUST be triaged into this spec before building.
- **FR-013**: No AI required anywhere: every feature MUST work fully with Smart boost off.
- **FR-014**: Smart boost MUST be opt-in per person (default off), with consent wording naming NVIDIA and what is sent; turning it off stops all calls immediately.
- **FR-015**: Each helper (titles, second look, answer draft, bullet reword) MUST be a suggestion the user accepts; nothing is saved, filled, scored-over or sent by AI alone.
- **FR-016**: AI calls MUST go through one server module with: a configurable model list (primary + fallbacks), short timeouts, per-person daily caps per helper (existing allowance system), an app-wide daily budget, caching by input hash, and silent fallback to rules on any failure.
- **FR-017**: Answer drafts MUST never be produced for self-ID, consent, legal-fact or salary questions (reuse the profile's answer if it has one); bullet rewords MUST pass a no-new-facts check (no new skills, tools, numbers, employers, titles, dates) or be dropped.
- **FR-018**: The retired model id MUST be replaced with a current one; the owner health check MUST verify the configured model actually answers (not just that the key works) and report EOL.
- **FR-019**: Résumé and job text sent to AI MUST be trimmed to what the helper needs; no email, phone, address or name is sent; nothing AI returns is logged with personal data.

## Success Criteria

- **SC-001**: Test bank: 0 off-title jobs at or above the bar; nurse/welder/teacher/IT résumés each get ≥80% sensible top-10 results (hand-labeled).
- **SC-002**: A brand-new user reaches first relevant results in ≤5 taps after uploading a résumé.
- **SC-003**: Daily routine (see new finds, keep 5, apply to 1) ≤ 12 taps on phone.
- **SC-004**: Organizing 40 jobs into folders ≤ 10 taps with bulk move, on phone and computer.
- **SC-005**: Each setting (pay, place, skills, avoid-words) is edited in exactly one place.
- **SC-006**: Every screen passes the layout checklist (title = nav label, one primary action, ≤3 sections).
- **SC-007**: With Smart boost on, title suggestions for the field test résumés are ≥85% acceptable (hand-labeled) and each helper answers in ≤3 s typical; with it off or failing, 0 visible errors in the test runs.
- **SC-008**: 0 AI-reworded bullets with a new fact get through (property test); 0 answer drafts for self-ID/consent/legal/salary questions.
