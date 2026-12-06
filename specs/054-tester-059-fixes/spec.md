# 054: Fixes from the 0.59.0 tester run

**Status**: approved by the owner 2026-12-06 ("go")
**Input**: the Tester Bot's 0.59.0 run on 8 real applications (Workday ×2, Greenhouse, JazzHR, iCIMS, ADP, SmartRecruiters, SuccessFactors), its 34 `[0.59.0]` reports in Bugs & ideas, and 22 pages it sent with "Save this page for testing".
**Release**: Job Catcher 0.60.0

## Why

0.59.0 got every sensitive answer right (salary, work eligibility, sponsorship, EEO, signatures), but a real run still found gaps in four places: files never reach the app, several sites save a job with empty or wrong details, some Workday/ADP/iCIMS boxes stay empty, and the panel forgets the job after a site's sign-in. These must work before the app goes to other people.

## The rule for every fix

- **Proven on a real page.** Each Job Catcher fix has a test that fails before and passes after, on a page the tester saved (kept private, never in the repo) or a public page saved headless with its text replaced (in the repo). No hand-made markup.
- **Never guess.** Money, work eligibility, sponsorship, EEO and signatures stay the user's unless the answer is certain. When unsure, leave the box with a short reason.
- **Nothing uploaded unless it is the right file.** Nothing is submitted without the user's own press.
- **Public repo.** Tests use invented people, companies and places.

## PR A: Files

| # | Problem | Report | Done when |
|---|---------|--------|-----------|
| A1 | Me → Résumés: choosing a PDF does nothing, no error | 8bd2237e | Choosing or dropping a PDF (also a 2-page one, also the same file twice) adds it to the list, or shows a clear error. Proven in a real browser with a real file chooser, not only `setInputFiles`. |
| A2 | A job's "Résumé for this job" / "Cover letter for this job" upload: file never appears | (not filed) | The uploaded file appears and is selected for that job; failures show an error. |
| A3 | SmartRecruiters: résumé not attached, and not listed under "Needs you" | 1c7d8655 | On the saved SmartRecruiters page the résumé is attached, or listed as "Needs you" with a reason. |
| A4 | SmartRecruiters: work experience and education entries not added | 144516b8 | Entries are added from the résumé when the form offers "Add", or left with a reason. The site's own broken city lookup is out of scope. |

## PR B: Saving jobs

| # | Problem | Report | Done when |
|---|---------|--------|-----------|
| B1 | Google Jobs search (udm=8): Save fails 4 of 4 (title "Search Results", no company, page chrome as description) | b3db869a | Save reads the selected listing (title, company, place, description, workplace). If it truly can't, it says so without inventing a title. |
| B2 | Google Careers: after moving from results to a job, the panel keeps the old page | 97eca1db | The panel follows in-page navigation on single-page sites (also Workday, SmartRecruiters, LinkedIn). |
| B3 | ADP: save form empty; location, pay, description missing | c4601731 | Title, company, place, pay and description are read from the ADP job page. |
| B4 | SAP careers (SuccessFactors): company blank, description missing | 8180084f | Company and description are read. |
| B5 | Workday company saved as "100 Intel Corporation" (legal-entity code) | f62d762e | Leading entity codes are removed (extends the 040 fix). |
| B6 | LinkedIn description shows raw `<br><strong>` tags | cad5d78f | Descriptions are plain readable text, never raw tags. |
| B7 | iCIMS description starts with header junk (Job Locations / ID / Category) | fc512c51 | The header block is not part of the description. |
| B8 | Indeed: workplace saved as "Full-time" | f9963d5b | Job type never fills the workplace; workplace is Remote/Hybrid/On-site or empty. |
| B9 | JazzHR: pay shows on the My Jobs card but empty in the panel's details | 1c4332d6 | The panel and the app show the same pay. |

## PR C: Filling and knowing the job

| # | Problem | Report | Done when |
|---|---------|--------|-----------|
| C1 | Workday My Experience: job From/To dates and education From year left empty or don't stick | 5bf048da, b98f7aa8 | Dates fill from the résumé in Workday's month/year boxes and are still there after leaving the box. |
| C2 | Workday Skills: panel says "adding 5 of 12" but none are added | 1f6468b4, c6c7f99e, a66df9d2 | Each skill Workday knows is added and the list is closed; the panel's count matches what is on the page. |
| C3 | Workday school not in the list | 4882edd0 | A close match is picked only when certain; otherwise left with "this school isn't in the site's list". |
| C4 | Workday Websites: LinkedIn not added | 340809ab | The LinkedIn link is added when a Websites section exists. |
| C5 | Workday preferred first name filled with the legal name | 52f36357 | The preferred name is the profile's preferred name, or left empty. |
| C6 | Phone extension "1234" appears | de312f91, dee6d3c7 | Find the source; an extension is never filled unless the profile has one. |
| C7 | Workday Phone Device Type blank | 2a5aee08 | Filled with the mobile choice when the profile phone is a mobile, else left with a reason. |
| C8 | "How did you hear": a saved answer picked "LinkedIn Jobs" for a job found on the company's own site | cc2ce9fe | Saved answers never answer how-heard; the job's real source wins, or the box is left. |
| C9 | ADP: first/last name and email "The page didn't take it"; address not filled | 5fa4317f, 2a1d52ba | Name, email and address fill and stay on the saved ADP pages. |
| C10 | iCIMS work dates wrong (start = end, end month blank); iCIMS has no "Present" | 5d33de20 | Real dates fill; for a current job with a required end date, the box is left with a reason. |
| C11 | Panel forgets the job after a site's sign-in (ADP postLogin, Workday login redirect) | a8183457 | After sign-in on the same site the panel keeps the job it knew before. |
| C12 | iCIMS: panel calls the site's "logged out in 60 seconds" banner a Submit error | 6ff17df0 | Inactivity banners and step buttons named "Submit" are not read as a failed submit. |
| C13 | Site-prefilled contact boxes that differ from the profile (iCIMS) are easy to miss | e68cf18c (idea) | "Check these" offers one "Use my profile for all" action. |

## PR D: The app

| # | Problem | Report | Done when |
|---|---------|--------|-----------|
| D1 | /find Results: Hidden tab says 6 but lists nothing | 635cb387 | Count and list agree. |
| D2 | A bot set to on-site only keeps Remote results | 72977bae | On-site-only bots keep no Remote results. |
| D3 | My Jobs lists one job twice (company entry + a "LinkedIn Jobs" entry) | (run notes) | Find why; no entry has "LinkedIn Jobs" as its company; the copies link as the same job. |
| D4 | Report a problem: the place recorded is a different page (many reports say SuccessFactors) | (inbox) | Each report records the page it was filed from. |
| D5 | Report a problem: the limit blocked a tester run 4 times | (run notes) | The hourly limit fits a real test session; repeats still merge. |
| D6 | Job Catcher page said "you have 0.38.0" right after a newer install | (older) | The page shows the version actually running. |

## Out of scope

- Bosch's own city lookup errors; SAP's "systems are updating" outage.
- iCIMS name/email reports 070a4b67 and 2f338bbc: those were the site's own prefills, not Job Catcher.
- LinkedIn Easy Apply, Google Careers apply and Applied marking: need a real sign-in; the owner tests these.

## Retest for 0.60.0

The tester reruns the same 8 applications, presses "Save this page for testing" on every step, never submits, and marks each row above Works or Broken.
