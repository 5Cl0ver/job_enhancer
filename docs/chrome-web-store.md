# Job Catcher on the Chrome Web Store (unlisted)

Job Catcher can be installed two ways:

- **The GitHub zip** (as today): Load unpacked in Developer mode. Chrome can't update it, so the app
  shows the zip steps when a newer version is out.
- **The Chrome Web Store, unlisted**: one click to add, no Developer mode, and **Chrome updates it by
  itself**. Unlisted means it has no public listing and doesn't show in store search, but anyone with
  the link can install it.

Both are built from the same code. The only differences in the store copy are made by the build script:
the manifest's `"key"` is removed (the store gives the item its own key, so **the store copy has a
different extension id** from the zip's `jihebibpgbfpmponcpphjbgnppodffed`), and there's no `update_url`
(the store sets where updates come from).

## Building the store zip

Each Job Catcher release on GitHub has two files: `job-catcher.zip` (Load unpacked) and
`job-catcher-store.zip` (for the store). Download `job-catcher-store.zip` from the release and upload
it: it already holds the live app's addresses.

To build it yourself instead (`extension/config.js` must have the **live** app's addresses):

```bash
cd extension
npm ci --ignore-scripts
npm run build
npm run store-zip          # → out/job-catcher-store-<version>.zip
```

The script refuses a `config.js` that points at this computer or isn't https, a build missing any
file the manifest names, and source maps or key files. The zip is flat: `manifest.json` at its root.

## Steps for the owner (only you can do these)

Nothing here is done automatically. Nothing is published until you press Submit and choose Unlisted.

1. **Developer account.** Go to the
   [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole), sign in with
   the Google account that should own Job Catcher, accept the developer agreement and pay the one-time
   **US$5** registration fee. Google may ask you to verify your email and turn on 2-Step Verification.
   The contact email you give can't be changed later. If asked whether you're a trader, Job Catcher is
   free and non-commercial: answer as a non-trader unless that's changed.
2. **Upload.** Press **Add new item** and choose `job-catcher-store.zip`.
3. **Store listing tab.** Paste the listing text below, upload the 128×128 icon
   (`extension/icons/icon128.png`) and at least one screenshot (see the list below). Category:
   Productivity (Workflow & Planning). Language: English.
4. **Privacy tab.** Paste the single purpose, one justification per permission, choose
   **"No, I am not using remote code"**, tick the data types listed under *Data use* below, tick all
   three certifications, and set the privacy policy URL to
   `https://job-enhancer-xxj1.vercel.app/privacy/job-catcher` (the page this PR adds).
5. **Distribution tab.** Free. Visibility: **Unlisted**. Regions: all (or only yours).
6. **Test instructions tab** (helps review): "Create a free account at
   https://job-enhancer-xxj1.vercel.app, open the side panel, press Connect to Job Enhancer. Save a
   job from any job posting; on an application form press Fill." Add a test account if you'd like the
   reviewer to skip signing up (a throwaway account, never your own).
7. **Submit for review.** Broad host access (`<all_urls>`) usually means a longer, in-depth review
   (often several days).
8. **After it's approved**, the item's page in the dashboard shows its **Item ID** (32 letters) and its
   store address `https://chromewebstore.google.com/detail/<item-id>`. In Vercel (the frontend
   project → Settings → Environment Variables) add:
   - `VITE_JOB_CATCHER_STORE_ID` = the Item ID
   - `VITE_JOB_CATCHER_STORE_URL` = the store address

   then redeploy. The Job Catcher page then shows **Add from the Chrome Web Store**, and the app can
   talk to the store copy (Connect, version) as well as the zip copy.
9. **Share the link** (the store address) with the people who should have it.

### Each new version

Every version merged to main gets a GitHub release as today. To put it on the store: download that
release's `job-catcher-store.zip`, in the dashboard open Job Catcher → **Package** → **Upload new
package**, then **Submit for review**. The version number must be higher than the store's current one
(the release always bumps it). Each update is reviewed; people keep their current version until it's
approved, then Chrome updates every store copy by itself within a few hours. If an update asks for a
new permission, Chrome disables Job Catcher until the person accepts it, so add permissions rarely.

### Moving people from the zip to the store copy

The two are separate extensions (different ids), so a person who switches adds the store copy,
presses Connect again, and removes the zip copy in chrome://extensions. Settings kept only in Chrome
(not in the account) don't carry over. Answers and profile live in the account, so they come back.

Optional later: the dashboard's **Package → View public key** gives the store item's public key. Putting
it in `manifest.json`'s `"key"` makes the zip copy use the store copy's id too. That changes the zip
copy's id, so every zip user would have to add Job Catcher again: only worth it as a planned switch.

## Store listing

**Name:** Job Enhancer — Job Catcher

**Summary (132 characters max):**
Save jobs from any site to your Job Enhancer tracker, and fill job applications with your own answers when you press Fill.

**Description:**

> Job Catcher is the Chrome companion to Job Enhancer, a free job search app.
>
> - Save a job from any job posting in one press: title, company, pay, place and the full description
>   go straight to your Job Enhancer job list.
> - On job sites like Indeed, LinkedIn and ZipRecruiter, it shows whether you've already saved a job.
> - On an application form, press Fill and it fills the boxes with your profile and the answers you
>   taught it. It never presses Submit, never fills passwords, and fills nothing until you press.
> - It learns: answer a question once and it can offer that answer next time, on any site.
> - Everything lives in the side panel. The only button on a page is Save, on Indeed, LinkedIn and
>   ZipRecruiter job pages.
>
> You need a free Job Enhancer account. Job Catcher sends your data to your own account (and to an AI
> service only if you turn one on or connect it); it is never sold or used for ads. Privacy: https://job-enhancer-xxj1.vercel.app/privacy/job-catcher

## Single purpose

> Job Catcher helps a job seeker apply to jobs with their Job Enhancer account: it saves job postings
> from any site to their job list and fills job application forms with their own saved answers when
> they press Fill.

## Permission justifications

| Permission | Justification for the Privacy tab |
| --- | --- |
| `sidePanel` | Job Catcher's whole interface (save, fill, answers, sign-in) is in Chrome's side panel, so it never adds buttons to pages. |
| `storage` | Keeps the sign-in pass, settings and a local copy of the user's profile and remembered answers so forms fill instantly and offline from the server. |
| `unlimitedStorage` | The local copy includes the user's résumé and cover-letter files (PDFs), which it uploads into application forms; these can exceed the default storage limit. |
| `scripting` | Reads the job posting on the current tab when the user presses Save, and re-adds the fill script to tabs that were open before Job Catcher was installed or updated. Also used for job-board searches the user set up (bots). |
| `activeTab` | Reads the current tab when the user presses Save or Fill from the toolbar or the keyboard shortcut. |
| `alarms` | Checks for a newer version every few hours, and keeps a run the user started (Apply for me, job bots) going when the background worker sleeps. |
| `idle` | During an Apply for me run the user started, waits while the user is actively using the computer before switching tabs, so it never takes focus away from them. |
| `tabGroups` | Groups the tabs a job bot opens (the user's own saved job-board searches) into one labelled group so they're easy to see and close. |
| `debugger` (optional, asked in the panel; not granted at install) | Some application forms (Workday's date boxes, a few dropdowns) accept only real keystrokes and clicks and ignore anything a script sets. Only after the user presses "Allow typing" in the side panel, and only while a fill the user pressed is running, Job Catcher uses Chrome's debugger input to type the user's own answer into the box Job Catcher is filling and click the one matching choice, then detaches at once (at most 20 seconds). It never reads page content, network traffic or anything else through it, never types into a password box, and the user can switch it off in Settings. |
| `<all_urls>` (host permission) | Job applications are on thousands of different company and job-board sites (Workday, Greenhouse, iCIMS, company career pages, …), so Job Catcher must be able to read and fill forms, and save postings, on any site the user opens. It also takes a picture of the tab during an Apply for me run the user started, and talks to the Job Enhancer server. It never reads password boxes. |

Content scripts: Indeed, LinkedIn and ZipRecruiter (show saved state and save jobs); every https page
(detect a job posting or an application form so the icon can say so; fill only on the user's press).
`externally_connectable` lists only the Job Enhancer app, so the app's Connect page can link the user's
account.

### Permissions the review may question

- **`<all_urls>` + content scripts on every https page.** This is the big one: it triggers the in-depth
  review and the "Read and change all your data on all websites" install warning. It's needed: autofill
  and Save work on any site, by design. Narrowing it (for example `optional_host_permissions` granted
  per site on first Fill) would break "works on any site" and the keyboard shortcut, so it isn't done
  here. A possible later change: ask per site the first time, with a list of common job sites granted
  up front.
- **`activeTab`** is already covered by `<all_urls>`. It's harmless and the justification above is
  true, but it could be removed in a later version to shorten the list. Not removed here (no behaviour
  change in this PR).
- **`unlimitedStorage`**: justified by the résumé files; reviewers sometimes ask, the answer is above.
- **`idle` / `tabGroups`**: small, only used by features the user starts; the justifications above
  should be enough.
- **`debugger`** (0.69.0): optional, so there's no install warning; Chrome shows its own prompt when
  the user presses "Allow typing", and a "Job Catcher started debugging this browser" bar while it
  types. Reviewers look hard at it: the answer is that it's the only way to send real (trusted)
  input, it's used only for input commands (`Input.dispatchKeyEvent`, `Input.dispatchMouseEvent`),
  only during a fill the user pressed, and other Web Store extensions ship it for the same reason.

### Remote code

No remote code: every script ships in the package (no `eval`, no scripts loaded from a server). The
server sends data only (the user's profile, answers, and for Apply for me which box gets which
answer), never code. Choose "No, I am not using remote code".

## Data use (Privacy tab checkboxes)

Tick what Job Catcher collects (all sent only to the user's own account, over https):

- **Personally identifiable information**: name, email, phone, address from the user's profile, and
  the answers they choose to remember.
- **Authentication information**: the Job Enhancer sign-in pass (not site passwords; Job Catcher never
  reads, stores or sends passwords typed on other sites).
- **Website content**: job postings the user saves; the full text of any open tab that looks like a
  job posting while a Scout (Google Jobs / Local companies) run the user started is going; the job
  listings their job bots find; page layouts when the user presses "Save this page for testing";
  during an Apply for me / Apply with Claude run: the tab's full address (with query), title, each
  box's question, current value and choices (including what the user typed), attached file names,
  new-tab addresses, each step's outcome, and photos of the tab.
- **User activity**: which jobs the user applied to (after they press Submit themselves), and the
  automatic failure notes (kind, the page's site and path, version).

Not collected: health, financial and payment information, personal communications, location (beyond
the address the user typed into their own profile), web history.

**Third parties.** Besides the hosting providers (Supabase, Render, Vercel), data goes to an AI
service only when the user turns AI on or connects their own AI (for example Claude through the Job
Enhancer connector). Then the job, résumé and questions, and for Apply with Claude everything an apply
run sends (photos included), are passed to that AI so it can do the task the user asked for. This
is a transfer the user starts, needed for the single purpose, and is stated on the privacy page.

Certify all three: not sold to third parties; not used or transferred for purposes unrelated to the
single purpose; not used to determine creditworthiness or for lending.

## Screenshots

1280×800 (or 640×400) PNG or JPEG, up to 5. Use a test account with an invented person
(no real names, emails or employers):

1. The side panel next to a job posting, after pressing Save ("Saved to your jobs").
2. An application form half filled, the panel showing what was filled and what needs the user.
3. The panel's answers: a remembered question with "Remember everywhere".
4. The Job Enhancer job list in the app with the saved job.
5. The Connect screen ("Connect to Job Enhancer").

Optional: a 440×280 small promo tile (the icon on a plain background with "Job Catcher").
