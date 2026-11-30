# Quickstart: Job Catcher, done right (044)

## Run the test bank
```bash
cd extension
npm ci --ignore-scripts
npx vitest run test/bank
```
Expected: a score table per site (right / wrong / empty) and a pass when no site dropped below `test/bank/baseline.json`.

## Add a page from the Tester Bot
1. Reduce the page (remove `<script>`, `<style>`, trackers) and replace real names, cities, emails and companies with invented ones.
2. Save it as `test/bank/pages/<site>-<n>.html` and write `test/bank/answers/<site>-<n>.json` (see [contracts/test-bank.md](contracts/test-bank.md)).
3. Run the bank; if the page scores below its answers, that's the bug to fix.

## Check by hand (after a release)
1. Reload Job Catcher (`chrome://extensions` → ↻).
2. Save a job on Greenhouse, SmartRecruiters, Workday and iCIMS: title, company and location match the page.
3. Press Autofill once on a multi-step application: every step fills, the résumé is attached, nothing old (city, email) appears; a different value already on the page shows under "check this".
4. Open a different job's application in the same tab: nothing fills until you press.
5. Answer "How did you hear" on one site; on the next site it's picked.
