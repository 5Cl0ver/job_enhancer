// Your own files on each job (spec 042), in real Chromium: a cover letter
// the user uploaded as a Word file goes into the job's own application as
// that very file (its name and type), and never into another posting's.
// Invented data.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";

let api;
let ext;

const POSTING = "https://jobs.dayforcehcm.com/acme/acmecareers/jobs/12345";
const APPLY = "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12345/apply/manualApplication";
const OTHER = "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12399/apply/manualApplication";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const html = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const PAGE = html(
  "Manual Application | Dayforce Jobs",
  `<h1>IT Support Technician</h1>
  <form><label for="first">First Name</label><input id="first" autocomplete="given-name"></form>
  <section><h2>Resume Upload</h2><label for="resume">Attachment:</label><input id="resume" type="file" accept=".pdf,.docx"></section>
  <section test-id="cover-letter-upload-section"><h2>Cover Letter</h2><input id="letter" type="file" accept=".pdf,.docx"></section>`,
);
const JOB = { id: "A", job_listing_id: "L1", title: "IT Support Technician", company: "Acme", location: "", url: POSTING, applied_at: null, resume_id: null, cover_letter_id: "cl-up", company_url: null };

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  await ext.context.route(/^https:\/\/jobs\.dayforcehcm\.com\//, (route) => route.fulfill({ status: 200, contentType: "text/html", body: PAGE }));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

async function seed() {
  api.reset();
  api.clearCalls();
  api.state.jobs = [{ ...JOB }];
  api.state.jobsVersion++;
  api.state.coverLetters = {
    "cl-up": { filename: "My letter.docx", text: "Hi Jordan,\n\nWren Calloway", mime: DOCX, b64: Buffer.from("PK\u0003\u0004 invented").toString("base64") },
  };
  await ext.seedSignedIn();
  await ext.worker.evaluate(async (list) => {
    await chrome.storage.session.set({ je_tab_press: {}, je_tab_pick: {}, je_new_tabs: {} });
    await chrome.storage.local.remove(["je_autofill"]);
    await chrome.storage.local.set({ je_saved_cache: { version: "seed", jobs: list, at: Date.now() } });
  }, [{ ...JOB }]);
}

const letterIn = (page) => page.locator("#letter").evaluate((el) => (el.files?.[0] ? `${el.files[0].name}|${el.files[0].type}` : ""));

test("an uploaded Word letter goes into the job's own application as that file", async () => {
  await seed();
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(() => letterIn(page), { timeout: 15000 }).toBe(`My letter.docx|${DOCX}`);
  await page.close();
});

test("…and never into another posting's", async () => {
  await seed();
  const page = await ext.context.newPage();
  await page.goto(OTHER);
  // No saved job is this page (spec 053): no résumé until the user says which,
  // and a press with the panel closed says so on the icon ("?" and its tip).
  const held = await ext.autofill(page);
  expect(held).toMatchObject({ ok: true, held: true });
  const tabId = await ext.tabIdOf(page);
  expect(await ext.worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId)).toBe("?");
  expect(await ext.worker.evaluate((id) => chrome.action.getTitle({ tabId: id }), tabId)).toMatch(/^Open Job Catcher: pick the job/);
  await page.waitForTimeout(1500);
  expect(await page.locator("#resume").evaluate((el) => el.files?.length || 0)).toBe(0);
  await ext.useUsualHere(page);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(() => page.locator("#resume").evaluate((el) => el.files?.length || 0), { timeout: 15000 }).toBe(1);
  expect(await letterIn(page)).toBe("");
  expect(api.calls("/v1/autofill/cover-letters/cl-up")).toEqual([]);
  await page.close();
});
