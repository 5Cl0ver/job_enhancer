# Job Enhancer — Job Catcher (Browser Extension)

Save jobs from any site to your Job Enhancer tracker — **two ways**:

- **On Indeed / LinkedIn / ZipRecruiter:** a **Save to Job Enhancer** button appears right in the
  job's header (next to Apply/Save). One click reads the title, company, and
  location and saves it. It shows **blue "✓ Already saved"** for jobs already in
  your tracker — *before* you click — and green for new ones.
- **Anywhere else:** open the **side panel** (toolbar icon) and press **Save this job**:
  it reads the posting, you check the details, then save.
  The panel stays open while you browse and links to your tracker.

Chromium (Chrome / Edge / Brave), Manifest V3.

## How capture works (the important part)

Extraction is a **pure function** — `extractJob(document, url)` in
[`src/extract/`](src/extract/) — that tries, in order:

1. **schema.org `JobPosting` JSON-LD** — a standardized block most boards embed
   (Indeed, LinkedIn, Glassdoor, Greenhouse, Lever, Workday…). Stable, not brittle.
2. **Per-site selectors** — Indeed / LinkedIn detail-page headers, the ZipRecruiter job pane, used only when
   JSON-LD is missing.
3. **Generic `og:title` / `h1`** — a conservative title for any other site.

Because it's a pure function, it's **unit-tested against saved HTML fixtures** — we
prove capture works without a browser and without hitting live job boards. The same
tested code runs in the on-page button *and* the side panel, so green tests mean real
capture works.

## Setup

```bash
cd extension
npm install
npm run build      # bundles src/ → dist/ (needed once; re-run after editing src/extract)
cp config.example.js config.js   # fill in your public Supabase + API values
```

Then load it: `chrome://extensions` → **Developer mode** on → **Load unpacked** →
select this `extension/` folder → pin the icon. Make sure the backend is running
(`localhost:8000`).

## Use

1. Click the toolbar icon → **side panel** → **sign in once**.
2. **On Indeed / LinkedIn / ZipRecruiter:** click **Save to My Jobs** on a job.
3. **Anywhere else:** in the panel, **This page › Save this job** → check the
   details → **Save to My Jobs**.
4. **Autofill, on any page with a form:** the toolbar icon shows **⚡**. Click it → the side
   panel's first button is **⚡ Autofill this page**. One press fills the form; one line
   under the button always says what's happening ("Form found", "Filling… 7 of 15",
   "Done", or what went wrong). Check the page, then submit it yourself. Shortcut:
   **Alt+Shift+J** (the panel shows the key Chrome really gave it). If it ever misses: **Look
   again**, **Teach a box** (click the box, choose what goes there: it fills, and fills by
   itself next time, on every computer), or **Copy page report** (the page's questions,
   never your answers) and paste it into **Report a problem** or to Claude.
5. **It learns as you go:** what you answer is saved when you move on (Edit / Undo in the panel),
   and everything lives in the app's **Autofill memory** page: your profile, saved answers, boxes
   you taught. **Super autofill** (on by default) fills every next page after your first press.
6. **My jobs**, **Write** (cover letters, tailored résumés) and **Settings** are in the panel's bottom bar.

## Testing

```bash
npm test          # vitest — extractor unit tests against fixtures (fast, no browser)
npm run test:e2e  # playwright — loads the built extension in real Chromium
npm run check     # build + unit tests
```

- **Unit tests** ([`test/extract.spec.js`](test/extract.spec.js)) cover every
  extraction path. To lock a selector against reality, save a real job page's HTML
  into [`test/fixtures/`](test/fixtures/) and add a test pointing at it.
- **Browser tests** ([`e2e/`](e2e/)) load a **test copy** of the built extension
  into real Chromium ([`e2e/support/launch.js`](e2e/support/launch.js)) against a
  **fake app server** ([`e2e/support/fake-api.js`](e2e/support/fake-api.js)) with
  an invented applicant, and the invented pages in `test/lab/` and
  `test/fixtures/` ([`e2e/support/lab-server.js`](e2e/support/lab-server.js)).
  The repo's `config.js` (always the live app) is never touched — the copy gets
  its own. MV3 needs a headed/persistent context (`xvfb-run` in CI, where every
  pull request runs them).
- **Updates:** installing or updating the extension puts its current scripts
  into tabs that are already open ([`src/background/reinject.js`](src/background/reinject.js)),
  and each script retires the copy it replaces ([`src/orphan.js`](src/orphan.js)) —
  no tab refresh needed. [`e2e/reinject.spec.js`](e2e/reinject.spec.js) reloads the
  extension from `chrome://extensions` with a job tab open to prove it.

## Notes

- It **never submits** applications — it only saves jobs you choose.
- If a site isn't parsed well, highlight the description, press **Save this job** and edit
  the form. Add a fixture + test and we tighten the parser.
- **When you deploy:** set the production `API_BASE` / `APP_URL` in `config.js`, then
  publish to the **Chrome Web Store** for one-click install (no developer mode).
