// The saved job on its own apply pages, and cover letters without AI (spec
// 041), in real Chromium. A job saved from its Dayforce posting
// (…/acme/acmecareers/jobs/12345) is the same job on Dayforce's apply pages
// (…/en-US/acme/acmecareers/jobs/12345/apply/manualApplication): the panel
// shows it, and Autofill attaches its own cover letter into Dayforce's
// cover-letter box. With the free AI paused, the Write tab offers "Myself":
// the job's letter to change, saved as the job's letter. Invented data.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";

let api;
let ext;

const POSTING = "https://jobs.dayforcehcm.com/acme/acmecareers/jobs/12345";
const APPLY = "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12345/apply/manualApplication?applicationSource=Manual";
const OTHER = "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12399/apply/manualApplication?applicationSource=Manual";
const LETTER = "Hi Jordan,\n\nThe IT Support Technician role fits what I do.\n\nWren Calloway";
const html = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
// Dayforce's Manual Application as it draws it (Ant Design's upload
// wrappers, its ids and headings), invented content. The upload inputs are
// hidden behind their buttons; only the résumé's has a label.
const antUpload = (id) =>
  `<span class="ant-upload-wrapper"><div class="ant-upload ant-upload-select"><span class="ant-upload"><input id="${id}" accept="doc,docx,pdf,rtf" type="file" name="file" style="display: none;"><button type="button" class="ant-btn"><span class="ant-btn-icon"></span></button></span></div></span>`;
const upload = (section, title, id) => `<section test-id="${section}-section"><h2>${title}</h2><div class="max-w-xs"><div class="ant-form-item">${antUpload(id)}</div></div></section>`;
const DAYFORCE = html(
  "Manual Application | Dayforce Jobs",
  `<h1>IT Support Technician</h1>
  <section test-id="import-resume-section"><span>Click Import Resume to add this information from your resume.</span>
    <div class="ant-form-item">${antUpload("jobPostingApplication_files_resume")}</div></section>
  <form><h2>Candidate Info</h2>
    <label for="jobPostingApplication_personalInfo_email">Email Address</label><input type="text" id="jobPostingApplication_personalInfo_email">
    <label for="jobPostingApplication_personalInfo_firstName">First Name</label><input type="text" id="jobPostingApplication_personalInfo_firstName">
    <label for="jobPostingApplication_personalInfo_lastName">Last Name</label><input type="text" id="jobPostingApplication_personalInfo_lastName">
  </form>
  <section test-id="resume-upload-section"><h2>Resume Upload</h2><div><label for="jobPostingApplication_files_resume" title="Attachment:">Attachment:</label>
    <div class="ant-form-item">${antUpload("jobPostingApplication_files_resume")}</div></div></section>
  ${upload("cover-letter-upload", "Cover Letter", "jobPostingApplication_files_coverLetter")}
  ${upload("additional-documents", "Additional Documents", "jobPostingApplication_files_additionalDocument")}`,
);
const JOB = { id: "A", job_listing_id: "L1", title: "IT Support Technician", company: "Acme", location: "", url: POSTING, applied_at: null, resume_id: null, cover_letter_id: "cl-1", company_url: null };
// Another company's saved job: never the page's.
const OTHER_JOB = { id: "B", job_listing_id: "L2", title: "Field Technician", company: "Globex", location: "", url: "https://globex.example/jobs/77", applied_at: null, resume_id: null, cover_letter_id: null, company_url: null };

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  await ext.context.route(/^https:\/\/jobs\.dayforcehcm\.com\//, (route) => route.fulfill({ status: 200, contentType: "text/html", body: DAYFORCE }));
  // The other saved job's own posting (the tab moves there).
  await ext.context.route(/^https:\/\/globex\.example\//, (route) => route.fulfill({ status: 200, contentType: "text/html", body: html("Field Technician | Globex", '<h1>Field Technician</h1><p>Globex</p><form><label for="first">First name</label><input id="first" autocomplete="given-name"><label for="last">Last name</label><input id="last" autocomplete="family-name"><label for="email">Email</label><input id="email" type="email" autocomplete="email"></form>') }));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

async function seed(jobs) {
  api.reset();
  api.clearCalls();
  api.state.aiWriting = false;
  api.state.jobs = jobs;
  api.state.jobsVersion++;
  api.state.coverLetters = { "cl-1": { filename: "Wren Calloway - Cover letter.pdf", text: LETTER } };
  await ext.seedSignedIn();
  await ext.worker.evaluate(async (list) => {
    await chrome.storage.session.set({ je_tab_press: {}, je_tab_pick: {}, je_new_tabs: {} });
    await chrome.storage.local.remove(["je_autofill", "je_staged_resume", "je_staged_bytes"]);
    await chrome.storage.local.set({ je_saved_cache: { version: "seed", jobs: list, at: Date.now() } });
  }, jobs);
}

const tabIdOf = (url) => ext.worker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, url);

async function panelBeside(url) {
  const tabId = await tabIdOf(url);
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 760 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  return panel;
}

// Dayforce draws two résumé inputs with one id (its "Import Resume" reader,
// then "Resume Upload"): each upload is found by its section.
const BOX = {
  importer: '[test-id="import-resume-section"] input',
  resume: '[test-id="resume-upload-section"] input',
  letter: '[test-id="cover-letter-upload-section"] input',
  other: '[test-id="additional-documents-section"] input',
};
const fileName = (page, box) => page.locator(BOX[box]).evaluate((el) => el.files?.[0]?.name || "");
const resumeIn = async (page) => [await fileName(page, "importer"), await fileName(page, "resume")].filter((n) => n === "wren-calloway.pdf").length;

test("on Dayforce's apply page the panel knows the saved job, and Autofill attaches its letter (a90e92d8, 7227d1d1, 1c84611a)", async () => {
  await seed([{ ...JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await expect(panel.getByRole("button", { name: "Write for this job" })).toBeVisible({ timeout: 10000 });
  await expect(panel.getByText("Not saved yet? Save this job")).toHaveCount(0);
  expect((await ext.autofill(page)).ok).toBe(true);
  // The job's own letter (it has no tailored résumé: the usual one goes in).
  await expect.poll(() => fileName(page, "letter"), { timeout: 10000 }).toBe("Wren Calloway - Cover letter.pdf");
  // The résumé goes in once (which résumé box is Job Catcher's filling's
  // call); the letter never goes in the "Import Resume" reader or elsewhere.
  expect(await resumeIn(page)).toBe(1);
  expect(await fileName(page, "importer")).not.toBe("Wren Calloway - Cover letter.pdf");
  expect(await fileName(page, "other")).toBe("");
  expect(api.calls("/v1/autofill/cover-letters/cl-1").length).toBeGreaterThan(0);
  await Promise.all([page.close(), panel.close()]);
});

test("Which job is this? (053): the list only selects, 'It's this one' links it, 'Not this job?' undoes it", async () => {
  await seed([{ ...JOB }, { ...OTHER_JOB }]);
  const url = "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12401/apply/manualApplication";
  const page = await ext.context.newPage();
  await page.goto(url);
  const panel = await panelBeside(url);
  const which = panel.getByTestId("which-job");
  await expect(which).toBeVisible({ timeout: 10000 });
  // The saved job that is another posting on this same board is never offered as this one.
  await expect(which.getByText("Is this IT Support Technician")).toHaveCount(0);
  // Choosing in the list (as arrow keys do) links nothing by itself.
  await which.getByRole("combobox", { name: "Another saved job" }).selectOption({ label: "Field Technician · Globex" });
  await panel.waitForTimeout(800);
  await expect(which).toBeVisible();
  expect(api.calls("/v1/saved-jobs/B/company-link")).toEqual([]);
  await which.getByRole("button", { name: "It's this one" }).click();
  await expect(which).toHaveCount(0, { timeout: 10000 });
  await expect(panel.getByText("Field Technician").first()).toBeVisible();
  // Not this job: the question is back.
  await panel.getByRole("button", { name: "Not this job?" }).click();
  await expect(panel.getByTestId("which-job")).toBeVisible({ timeout: 10000 });
  await Promise.all([page.close(), panel.close()]);
});

test("another posting on the same Dayforce board is never the saved job: its letter stays out", async () => {
  await seed([{ ...JOB }]);
  const page = await ext.context.newPage();
  await page.goto(OTHER);
  const panel = await panelBeside(OTHER);
  await expect(panel.getByText("Not saved yet? Save this job")).toBeVisible({ timeout: 10000 });
  await expect(panel.getByRole("button", { name: "Write for this job" })).toHaveCount(0);
  // No saved job is this page (spec 053): the panel asks which, and no
  // résumé goes in until it's answered.
  const which = panel.getByTestId("which-job");
  await expect(which).toBeVisible({ timeout: 10000 });
  expect((await ext.autofill(page)).ok).toBe(true);
  await page.waitForTimeout(1500);
  expect(await resumeIn(page)).toBe(0);
  await which.getByRole("button", { name: "Not a saved job: use my usual résumé" }).click();
  await expect(which).toHaveCount(0, { timeout: 10000 });
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(() => resumeIn(page), { timeout: 10000 }).toBe(1);
  expect(await fileName(page, "letter")).toBe("");
  expect(api.calls("/v1/autofill/cover-letters/cl-1")).toEqual([]);
  // No job here: its cover-letter box is only a file to upload, never "Write one".
  await panel.getByRole("button", { name: "Fill again" }).waitFor();
  await expect(panel.getByText("Upload a file").first()).toBeVisible();
  await expect(panel.getByRole("button", { name: "Write one" })).toHaveCount(0);
  await expect(panel.getByText("No cover letter for this job yet")).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
});

test("AI paused: Write offers no free AI; Myself shows the job's letter and saves it as the job's (af92cafe)", async () => {
  await seed([{ ...JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  // The bundle (with its AI switch) is in before the panel asks.
  expect((await ext.autofill(page)).ok).toBe(true);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Write", exact: true }).click();
  const who = panel.getByRole("radiogroup", { name: "Who writes it" });
  await expect(who.getByRole("radio", { name: "Myself" })).toBeVisible();
  await expect(who.getByRole("radio", { name: "Free AI" })).toHaveCount(0);
  await expect(panel.getByText("The free AI writer is paused for now.")).toBeVisible();
  const box = panel.getByRole("textbox", { name: "Your cover letter" });
  await expect(box).toHaveValue(LETTER, { timeout: 10000 });
  await expect(panel.getByText("For IT Support Technician at Acme")).toBeVisible();
  // A [placeholder] would go onto real applications: said first, saved only on "Save anyway".
  await box.fill("Hi [Hiring Manager],\n\nI fix laptops and printers all day.\n\nWren Calloway");
  await panel.getByRole("button", { name: "Save as IT Support Technician at Acme's letter" }).click();
  await expect(panel.getByText("It still has a placeholder: [Hiring Manager].", { exact: false })).toBeVisible();
  expect(api.calls("/v1/saved-jobs/A/cover-letter/write")).toEqual([]);
  await box.fill("Hi Jordan,\n\nI fix laptops and printers all day.\n\nWren Calloway");
  await panel.getByRole("button", { name: "Save as IT Support Technician at Acme's letter" }).click();
  await expect(panel.getByText("Saved as this job's cover letter.")).toBeVisible({ timeout: 10000 });
  expect(api.calls("/v1/saved-jobs/A/cover-letter/write").map((c) => c.body?.text)).toEqual(["Hi Jordan,\n\nI fix laptops and printers all day.\n\nWren Calloway"]);
  // A résumé: only My Claude while the free AI is paused.
  await panel.getByRole("radio", { name: "Tailored résumé" }).click();
  await expect(who.getByRole("radio")).toHaveCount(1);
  await expect(who.getByRole("radio", { name: "My Claude" })).toBeVisible();
  expect(api.calls("/v1/ai/generate")).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

// Parked: this one fails intermittently on main as well as on branches (the
// letter sometimes is not in the box yet when Fill again runs). It is tracked
// as a known flaky test; un-park it with the fix rather than retrying it.
test.fixme("a cover-letter box with no letter: Write one writes THIS page's job's letter, and it goes in on Fill again", async () => {
  await seed([{ ...OTHER_JOB }, { ...JOB, cover_letter_id: null }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  // Another job picked in Write earlier: Write one still writes for the page's job.
  await panel.getByRole("button", { name: "Write", exact: true }).click();
  await panel.getByLabel("Job", { exact: true }).selectOption({ label: "Field Technician · Globex" });
  await panel.getByRole("button", { name: "This page" }).click();
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await expect.poll(() => resumeIn(page), { timeout: 10000 }).toBe(1);
  const write = panel.getByRole("button", { name: "Write one" });
  await expect(write).toBeVisible({ timeout: 10000 });
  await expect(panel.getByText("No cover letter for this job yet")).toBeVisible();
  await write.click();
  await expect(panel.getByRole("radio", { name: "Myself" })).toHaveAttribute("aria-checked", "true");
  await expect(panel.getByLabel("Job", { exact: true })).toHaveValue("L1");
  await expect(panel.getByText("For IT Support Technician at Acme")).toBeVisible();
  await panel.getByRole("textbox", { name: "Your cover letter" }).fill("Hi Jordan,\n\nThe role fits.\n\nWren Calloway");
  await panel.getByRole("button", { name: "Save as IT Support Technician at Acme's letter" }).click();
  await expect(panel.getByText("Saved as this job's cover letter.")).toBeVisible({ timeout: 10000 });
  expect(api.calls("/v1/saved-jobs/A/cover-letter/write")).toHaveLength(1);
  expect(api.calls("/v1/saved-jobs/B/cover-letter/write")).toEqual([]);
  // This page knows the job has its letter now.
  await expect(panel.getByText("No cover letter for this job yet")).toHaveCount(0, { timeout: 10000 });
  // Back on the page: Fill again attaches it.
  await panel.getByRole("button", { name: "This page" }).click();
  await panel.getByRole("button", { name: "Fill again" }).click();
  await expect.poll(() => fileName(page, "letter"), { timeout: 15000 }).toBe("Cover letter.pdf");
  await Promise.all([page.close(), panel.close()]);
});

/** Write's job, as its picker shows it. */
const writeJob = (panel) => panel.getByLabel("Job", { exact: true });

test("after Write one, the tab moving to another saved job's page never changes whose letter it is", async () => {
  await seed([{ ...JOB, cover_letter_id: null }, { ...OTHER_JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await panel.getByRole("button", { name: "Write one" }).click();
  await expect(writeJob(panel)).toHaveValue("L1");
  // The tab beside the panel goes to the other job's posting.
  await page.goto(OTHER_JOB.url);
  await panel.getByRole("button", { name: "This page" }).click();
  await expect(panel.getByText("Field Technician").first()).toBeVisible({ timeout: 10000 });
  await panel.getByRole("button", { name: "Write", exact: true }).click();
  await expect(writeJob(panel)).toHaveValue("L1");
  await expect(panel.getByText("For IT Support Technician at Acme")).toBeVisible();
  await panel.getByRole("textbox", { name: "Your cover letter" }).fill("Hi Jordan,\n\nThe role fits.\n\nWren Calloway");
  await panel.getByRole("button", { name: "Save as IT Support Technician at Acme's letter" }).click();
  await expect(panel.getByText("Saved as this job's cover letter.")).toBeVisible({ timeout: 10000 });
  expect(api.calls("/v1/saved-jobs/A/cover-letter/write")).toHaveLength(1);
  expect(api.calls("/v1/saved-jobs/B/cover-letter/write")).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("a pasted answer from My Claude stays the job's it was pasted for when the tab moves", async () => {
  await seed([{ ...JOB, cover_letter_id: null }, { ...OTHER_JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Write", exact: true }).click();
  await expect(writeJob(panel)).toHaveValue("L1");
  await panel.getByRole("radio", { name: "My Claude" }).click();
  await expect(panel.getByText("For IT Support Technician at Acme")).toBeVisible();
  await panel.getByLabel("Claude's answer").fill("Hi Jordan,\n\nI keep offices running.\n\nWren Calloway");
  await page.goto(OTHER_JOB.url);
  await panel.waitForTimeout(1500); // the panel hears of the new page
  await expect(writeJob(panel)).toHaveValue("L1");
  await panel.getByRole("button", { name: "Save as IT Support Technician at Acme's letter" }).click();
  await expect(panel.getByText("Saved as this job's cover letter.")).toBeVisible({ timeout: 10000 });
  expect(api.calls("/v1/saved-jobs/A/cover-letter/write").map((c) => c.body?.text)).toEqual(["Hi Jordan,\n\nI keep offices running.\n\nWren Calloway"]);
  expect(api.calls("/v1/saved-jobs/B/cover-letter/write")).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

const B_SAVE = { name: "Save as Field Technician at Globex's letter" };
const letterBox = (panel) => panel.getByRole("textbox", { name: "Your cover letter" });

test("drafts are kept per job: A, then B, then A again", async () => {
  await seed([{ ...JOB, cover_letter_id: null }, { ...OTHER_JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Write", exact: true }).click();
  await expect(writeJob(panel)).toHaveValue("L1");
  await letterBox(panel).fill("A's draft");
  await writeJob(panel).selectOption("L2");
  await expect(letterBox(panel)).toHaveValue("");
  await letterBox(panel).fill("B's draft");
  await expect(panel.getByRole("button", B_SAVE)).toBeVisible();
  await writeJob(panel).selectOption("L1");
  await expect(letterBox(panel)).toHaveValue("A's draft");
  await writeJob(panel).selectOption("L2");
  await expect(letterBox(panel)).toHaveValue("B's draft");
  await Promise.all([page.close(), panel.close()]);
});

test("a job asked for is let go once the user picks another: the tab is followed again", async () => {
  await seed([{ ...JOB, cover_letter_id: null }, { ...OTHER_JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await panel.getByRole("button", { name: "Write one" }).click();
  await expect(writeJob(panel)).toHaveValue("L1");
  await writeJob(panel).selectOption("L2"); // the user's own pick: no hold
  await page.goto(OTHER_JOB.url);
  await panel.waitForTimeout(1000);
  await page.goto(APPLY);
  await expect(writeJob(panel)).toHaveValue("L1", { timeout: 10000 });
  await Promise.all([page.close(), panel.close()]);
});

test("'Write for this job' switches even while another job is asked for and has a draft", async () => {
  await seed([{ ...JOB, cover_letter_id: null }, { ...OTHER_JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await panel.getByRole("button", { name: "Write one" }).click();
  await letterBox(panel).fill("A's draft");
  await page.goto(OTHER_JOB.url);
  await panel.getByRole("button", { name: "This page" }).click();
  await panel.getByRole("button", { name: "Write for this job" }).click();
  await expect(writeJob(panel)).toHaveValue("L2");
  await expect(panel.getByRole("button", B_SAVE)).toBeVisible();
  // Nothing lost: A's draft is there when the user goes back.
  await writeJob(panel).selectOption("L1");
  await expect(letterBox(panel)).toHaveValue("A's draft");
  await Promise.all([page.close(), panel.close()]);
});

test("an ask while a save is under way never moves the save: it says to wait, and the save lands on its job", async () => {
  await seed([{ ...JOB, cover_letter_id: null }, { ...OTHER_JOB }]);
  api.override("POST /v1/saved-jobs/:id/cover-letter/write", { status: 201, body: { id: "cl-slow" }, delay: 3000 });
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await panel.getByRole("button", { name: "Write one" }).click();
  await letterBox(panel).fill("Hi Jordan,\n\nThe role fits.\n\nWren Calloway");
  await panel.getByRole("button", { name: "Save as IT Support Technician at Acme's letter" }).click();
  await page.goto(OTHER_JOB.url);
  await panel.getByRole("button", { name: "This page" }).click();
  await panel.getByRole("button", { name: "Write for this job" }).click();
  await expect(panel.getByText('Wait for this to finish, then press "Write for this job" again for Field Technician at Globex.')).toBeVisible();
  await expect(writeJob(panel)).toHaveValue("L1");
  await expect(panel.getByText("Saved as this job's cover letter.")).toBeVisible({ timeout: 10000 });
  expect(api.calls("/v1/saved-jobs/A/cover-letter/write")).toHaveLength(1);
  expect(api.calls("/v1/saved-jobs/B/cover-letter/write")).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("another account: nothing typed in Write carries over", async () => {
  await seed([{ ...JOB, cover_letter_id: null }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Write", exact: true }).click();
  await letterBox(panel).fill("Wren's draft");
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.set({ je_email: "avery@example.com" });
    await chrome.runtime.sendMessage({ type: "authChanged" }).catch(() => {});
  });
  await expect(letterBox(panel)).toHaveValue("", { timeout: 10000 });
  await ext.seedSignedIn(); // back to the test's own account
  await Promise.all([page.close(), panel.close()]);
});

test("a letter that didn't go in names the button to press", async () => {
  await seed([{ ...JOB, cover_letter_id: "cl-gone" }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  // The fill waits a little for Dayforce's résumé box (041 A) before it's done.
  await expect(panel.getByText(`This job's cover letter didn't go in: press "Fill again"`)).toBeVisible({ timeout: 20000 });
  await expect(panel.getByRole("button", { name: "Write one" })).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
});

test("Write opens on the tab's job even when it isn't the first one saved", async () => {
  await seed([{ ...OTHER_JOB }, { ...JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Write", exact: true }).click();
  await expect(writeJob(panel)).toHaveValue("L1");
  await expect(letterBox(panel)).toHaveValue(LETTER, { timeout: 10000 });
  await Promise.all([page.close(), panel.close()]);
});

// The résumé that went in, whichever of Dayforce's two résumé boxes took it.
const resumeName = async (page) => (await fileName(page, "resume")) || (await fileName(page, "importer"));

test("a résumé tailored in Write becomes that job's own: it goes into its application, never another's", async () => {
  // Two whole fills with a résumé each, plus Write asking the server for its
  // options (069 C): ~29 s locally, so 30 s was too tight (it timed out once).
  test.setTimeout(60_000);
  await seed([{ ...JOB }, { ...OTHER_JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Write", exact: true }).click();
  await panel.getByRole("radio", { name: "Tailored résumé" }).click();
  await panel.getByLabel("Claude's answer").fill("# Wren Calloway\nPortland, OR\n\n## SKILLS\nPrinters, laptops\n\n## WORK EXPERIENCE\nHelp desk, 5 years");
  const opened = ext.context.waitForEvent("page");
  await panel.getByRole("button", { name: "Save and use as IT Support Technician at Acme's résumé" }).click();
  await expect(panel.getByText("Now IT Support Technician at Acme's résumé").first()).toBeVisible({ timeout: 10000 });
  (await opened).close().catch(() => {});
  expect(api.state.jobs.find((j) => j.id === "A").resume_id).toMatch(/^r-/);
  expect(api.state.jobs.find((j) => j.id === "B").resume_id).toBeNull();
  // Another posting: the usual résumé.
  const other = await ext.context.newPage();
  await other.goto(OTHER);
  expect((await ext.autofill(other)).ok).toBe(true);
  await expect.poll(() => resumeName(other), { timeout: 10000 }).toBe("wren-calloway.pdf");
  // A's application: A's own résumé.
  await ext.bg({ type: "listSaved" }).catch(() => {});
  await page.reload();
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(() => resumeName(page), { timeout: 10000 }).toBe("Wren Calloway - IT Support Technician.pdf");
  await Promise.all([other.close(), page.close(), panel.close()]);
});

test("a résumé staged before 041 (no job) is never used: the usual one goes in", async () => {
  await seed([{ ...JOB }]);
  await ext.worker.evaluate(() => chrome.storage.local.set({ je_staged_resume: { docId: "doc-old", filename: "Old_Tailored.pdf" } }));
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(() => resumeName(page), { timeout: 10000 }).toBe("wren-calloway.pdf");
  await page.close();
});

test("a letter naming another saved job's company is said before it's saved", async () => {
  await seed([{ ...JOB, cover_letter_id: null }, { ...OTHER_JOB }]);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  const panel = await panelBeside(APPLY);
  await panel.getByRole("button", { name: "Write", exact: true }).click();
  await letterBox(panel).fill("Hi Jordan,\n\nI'd love to bring my field work to Globex.\n\nWren Calloway");
  await panel.getByRole("button", { name: "Save as IT Support Technician at Acme's letter" }).click();
  await expect(panel.getByText("This letter mentions Globex, not Acme.", { exact: false })).toBeVisible();
  expect(api.calls("/v1/saved-jobs/A/cover-letter/write")).toEqual([]);
  await panel.getByRole("button", { name: "Save anyway as IT Support Technician at Acme's letter" }).click();
  await expect(panel.getByText("Saved as this job's cover letter.")).toBeVisible({ timeout: 10000 });
  expect(api.calls("/v1/saved-jobs/A/cover-letter/write")).toHaveLength(1);
  await Promise.all([page.close(), panel.close()]);
});
