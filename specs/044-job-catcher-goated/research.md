# Research: Job Catcher, done right (044)

## R1 — Why saves go wrong

**Root causes (from the saved pages and `src/extract/*`):**
- `extractJob` tries JSON-LD → a site reader (only Indeed, LinkedIn, ZipRecruiter, Workday) → `extractGeneric` (og:title/h1). Every other site falls to the generic guess.
- The generic guess takes the first `h1` even when hidden (SmartRecruiters' "Internet Explorer 11" dialog), and og:title/`<title>` strings like "Title - Team" or "Title at Company — Place | Site" get split into title and company.
- Company is filled from the host/slug ("gitlab", "administrators-ocps") when nothing better exists; Workday's JSON-LD `hiringOrganization` is a legal-entity code.
- iCIMS puts the job (with JSON-LD) in an iframe; the outer page only has the tab title.
- Location is only read from JSON-LD or the four site readers.

**Decision:** add small site readers (Greenhouse, Lever, Ashby, SmartRecruiters, iCIMS frame, Dayforce, LinkedIn guest page, Amazon/Google/Apple-style career pages through a stronger generic), make the generic visible-only and never split a title, drop slug companies, and map Workday's company from the career site's own name (site title/tenant) instead of the legal entity.
**Rationale:** fixed by kind; each reader is proved by bank pages.
**Alternatives:** an AI extractor (rejected — no AI); a single smarter generic only (rejected — company/location are site-specific).

## R2 — Why old values were filled or kept

**Root cause (to confirm in code during PR B):** the fill "copy" holds several values per key (profile and résumé-read values), and a box whose current value agrees with *any* of them counts as "already filled". The tester's résumé held an older city and email, so those both filled boxes and were accepted on pages that already had them. Learned answers (an old "Current location") also beat the profile on text boxes.
**Decision:** one ordered source per key: profile → résumé (only if the profile is empty) → learned (never over a profile value). "Already filled" only when the page agrees with the *first* source; otherwise the box is listed as "check this" with the profile value one press away.

## R3 — Filling without a press

**Root cause:** keep filling (Super autofill) is remembered per tab **and site**, so after one press a different job's application on the same site in that tab filled on load.
**Decision:** keep filling is tied to the application (job key / apply URL path), ends when the job changes. One press = the whole application, every step (the owner's "truly auto fill"), and the résumé is attached in that same fill.

## R4 — Learning that doesn't carry

**Root cause:** `promotions()` only promotes a non-profile answer once taught on two sites; dropdown answers are stored as the site's option text ("LinkedIn Jobs") and matched by question key, so "Source Type" or "How did you learn of this job" never match "How did you hear about us".
**Decision:** question kinds — a small table of normalized meanings (how heard, referred by employee, 18+, worked here before, relocate, notice, start date…) used for keys; answers stored as the user's meaning and mapped to the closest site choice at fill time; a hand fix of a box Job Catcher filled replaces the stored answer at once (one site is enough for the user's own fix); junk filters for question/answer text.

## R5 — Big systems

**Decision:** treat as widget/section work, proved per system by bank steps: repeating sections (add row → fill → next), searchable dropdowns (type one item, wait for its option, pick exact, clear), Yes/No "Select One", rescan after an answer reveals follow-ups, phone country code by country not dial code.

## R6 — Test pages and privacy

**Decision:** pages are reduced to the HTML that matters (scripts, styles, trackers removed), real employers, people, cities and emails replaced with invented ones, and each gets an answer file. A scrub check runs in the bank test (no known-real names list in repo; the scrub list lives outside the repo).
