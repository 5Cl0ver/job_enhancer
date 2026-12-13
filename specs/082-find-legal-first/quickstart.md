# Quickstart / validation: Find, legal first (082)

## Owner tasks (no code)
1. Render → job-enhancer backend → Environment: add `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` (free at developer.adzuna.com) and `JSEARCH_API_KEY` (RapidAPI, free tier).
2. Optional, for the morning summary: VAPID keys, plus Resend (`RESEND_API_KEY`, `DIGEST_FROM`, `NOTIFY_SECRET`).

## Mockups (before building)
- 2 options for the owner to pick (artifact "Find mockups"). Build starts only after the pick and a go.

## Checks after building
1. **New account, default settings:** run a bot. The backend log shows 0 work orders for indeed/ziprecruiter/linkedin, and the run lists only "Works anywhere" sources. (SC-001)
2. **Turn "Job boards in your browser" on**, with the computer off: the run says "Ran without job boards: your computer was off". The card isn't red.
3. **A check:** a lab check page (existing `extension/e2e/bot.spec.js` lab) puts Indeed into needs_you. The computer's bot card shows Open and Continue, the phone width shows words only, and Continue clears it.
4. **Counts:** the Find badge = For you badge = Claude "waiting", in an e2e with mixed Best/Possible/Long-shot findings. (SC-004)
5. **Place:** replay the test account's last IT bot findings through the new rules (backend unit test using a fixture made from them, with personal details stripped). 0 non-US results; the Possible list is mostly IT roles. (SC-003)
6. **Reasons:** a finding with 0 of 2 skills shows the skill line under Watch out, never under Why it fits.
7. **Phone:** 390 px Playwright screenshots of For you, Search, Bots and New bot: no horizontal scroll, main action above the fold. (SC-005)
8. **Tester Bot:** rerun the same 4-task walkthrough. (SC-002)
