# 056: The rest of the 0.60.0 tester reports

**Status**: approved by the owner 2026-12-07
**Release**: Job Catcher 0.62.0 (PRs #156–#159)

Same rule as 055: every problem was made to happen first (the tester's saved pages, a real browser, real clicks), then shown working the same way. Anything only a live site can confirm is "built, needs the tester to confirm".

| Part | What | PR |
|---|---|---|
| A | Workday: old draft answers (phone extension, "How did you hear") flagged with a reason; phone numbers with the profile's own country code count as the same; a LinkedIn link already in Websites counts as filled; Self Identify: name left for the person to sign, the form's own date filled, birth/hire/start dates never | #157 |
| B | ADP: name and email boxes that drop scripted values are typed key by key (short single-line boxes only, never code or password boxes); the review step is checked against the profile (read-only); the employer is read from the header logo | #156 |
| C | Saving: Google Careers panel follows the job shown; LinkedIn search-pane descriptions; "<Brand> Careers" becomes "<Brand>" only when the brand is the site's own; entities decoded; iCIMS pay; a re-save of the same posting updates the saved job | #158 |
| D | App: profile dates never quietly lost (red errors, unsaved warning); phone type (Mobile/Home/Work) used for "Phone Device Type"; Report a problem shows each page's path | #159 |
