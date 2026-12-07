# 055: Five fixes from the 0.60.0 tester run, each seen failing first

**Status**: approved by the owner 2026-12-06 ("go")
**Input**: the Tester Bot's 0.60.0 run (5 of 8 applications reached review, 21 `[0.60.0]` reports) and the 10 pages it sent with "Save this page for testing".
**Release**: Job Catcher 0.61.0

## Why

0.60.0 said several things were fixed that the tester found still broken: the résumé upload in Me → Résumés and Workday skills among them. Those fixes were made without first seeing the problem happen, and checked only on frozen copies of pages. This batch is small on purpose: five problems, each one seen failing before it is changed and seen working after.

## The rule for every fix

- **See it fail first.** Before changing code, make the problem happen the way the tester saw it (a real browser, the real file chooser, the tester's own saved page). Write down what was seen. If it can't be made to happen, say so and don't guess a fix.
- **"Fixed" means seen working.** Tests passing is not enough. Each PR says what was seen working and how. Anything that can only be confirmed on a live site is called "built, needs the tester to confirm", never "fixed".
- **Never guess, never submit.** Money, work eligibility, sponsorship, EEO and signatures stay the user's unless certain. Nothing is submitted without the user's own press.
- **Public repo.** Tests use invented people, companies and places.

## The five

| # | Problem | Reports | Done when |
|---|---------|---------|-----------|
| 1 | ADP: Job Catcher typed an old verification code (399723) into the "Enter the Verification Code" box; the panel then said "Saved 1 answer" | [0.60.0] #2 | One-time codes, passwords and security answers are never filled, never offered, and never learned, on every site. A code already learned is never used again, without anyone editing stored data by hand. |
| 2 | Me → Résumés: choosing a PDF with the file chooser shows nothing and adds nothing (second time reported) | [0.60.0] #1, 8bd2237e | The cause is found by doing what the tester did (click "click to browse", pick a file in the chooser) in a real browser. Every pick ends in something the person can still see a minute later: the file in the list, "you already have this one", or a plain error. |
| 3 | Remote/Hybrid/On-site never saved on any of 7 new saves (Indeed, ADP, SAP, Google Careers) | [0.60.0] #8 | Find why. A posting that says On-site, Hybrid or Remote is saved that way, and the panel and My Jobs show it. A test for every site with a saved page checks it. |
| 4 | Workday: only 1 of 12 skills added (NVIDIA and Intel); the résumé is attached twice | [0.60.0] #3, #4 | Seen on the tester's NVIDIA and Intel My Experience pages: why the first skill works and the rest don't. Every skill Workday offers is added; the résumé is attached once (and never again when one is already there). |
| 5 | "Save this page for testing" stops after 10 an hour and shows `{"error":"Rate limit exceeded: 10 per 1 hour"}` | [0.60.0] #15, #21 | A full test session (8 applications × 5 steps) fits. When a limit is reached the panel says so in plain words. The preview never shows "nullblank". |

## Not in this batch

The other 0.60.0 reports (old draft answers on Workday and ADP, ADP name and email, Google Careers following the next job, LinkedIn description, SAP company, iCIMS pay, ADP company, the smaller ones) come next, after this batch is confirmed. Cleaning the duplicate and "LinkedIn Jobs" rows in My Jobs changes live data and needs the owner's separate OK.

## Retest for 0.61.0

The owner tries one PDF upload. The tester reruns NVIDIA and Intel Workday and ADP, presses "Save this page for testing" on every step, and checks the five rows above.
