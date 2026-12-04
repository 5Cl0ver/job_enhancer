// Spec 044 (US4, FR-017) in real Chromium: the big systems fill like the
// simple ones. Workday questions that show up after an answer are answered
// too (one list open at a time); a new step at the same address is seen;
// Taleo's résumé box is switched on with its own choice; iCIMS's one-email
// page is a form. Invented companies and applicant only.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

const WD = "https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Maplewood-OR/Field-Service-Technician_JR-2044/apply/applyManually";
const TALEO = "https://hartwell.taleo.net/careersection/ex/apply.ftl?job=JR2044";
const ICIMS = "https://careers-lakeview.icims.com/jobs/2044/login";

const TALEO_PAGE = `<!doctype html><html><head><title>Resume Upload - Hartwell Distribution</title></head><body>
  <h1>Resume Upload</h1>
  <form><span class="block"><h3>Import profile data</h3>
    <fieldset><legend><label>Resume Upload Selection</label></legend><label><input type="radio" name="indeed" value="7" title="Upload data from Indeed"><span> </span></label></fieldset>
    <h3>Or upload a resume</h3>
    <span><fieldset><legend><label>Resume Upload Selection</label></legend><label><input type="radio" name="upload" id="up" value="2"><span> Select the resume file to upload</span></label></fieldset></span>
    <span><input type="file" id="file" title="Select a file" disabled></span></span>
    <label for="fn">First Name</label><input id="fn"> <label for="ln">Last Name</label><input id="ln">
  </form>
  <script>document.getElementById("up").addEventListener("change", () => setTimeout(() => (document.getElementById("file").disabled = false), 120));</script>
</body></html>`;

const ICIMS_PAGE = `<!doctype html><html><head><title>Login - Lakeview County Careers</title></head><body>
  <h1>Enter Your Information</h1>
  <form><label for="email">Email Address</label><input id="email" type="email" name="loginName"><button type="button">Next</button></form>
</body></html>`;

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  const lab = readFileSync(join(ROOT, "test", "lab", "workday-followups.html"), "utf8");
  await ext.context.route(`${WD}*`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: lab }));
  await ext.context.route(TALEO, (r) => r.fulfill({ status: 200, contentType: "text/html", body: TALEO_PAGE }));
  await ext.context.route(ICIMS, (r) => r.fulfill({ status: 200, contentType: "text/html", body: ICIMS_PAGE }));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.state.answers = [];
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill"]);
    await chrome.storage.sync.set({ je_super: false }); // one press per test
  });
});

async function session(page) {
  const s = await ext.bg({ type: "getFillSession", tabId: await ext.tabIdOf(page) });
  return Object.values(s.frames || {});
}

test("Workday questions: each answer's follow-up is answered too, one list at a time; the unknown one is left for you", async () => {
  const page = await ext.context.newPage();
  await page.goto(WD);
  const started = Date.now();
  expect((await ext.autofill(page)).ok).toBe(true);
  const data = await page.evaluate(() => window.__formData());
  expect(data).toMatchObject({ authorized: "Yes", sponsorship: "No", relocate: "Yes" });
  // No saved job with a known pay here: the salary is the user's (spec 053).
  expect(data.salary || "").toBe("");
  expect(data.workedHere).toBeUndefined();
  expect(Date.now() - started).toBeLessThan(10_000);
  expect(await page.evaluate(() => window.__maxOpen())).toBe(1);
  expect(await page.evaluate(() => window.__openNow())).toBe(0);
  const need = (await session(page)).flatMap((f) => (f.need_you || []).map((n) => n.label));
  expect(need.some((l) => /worked for Northwind/i.test(l))).toBe(true);
  await page.close();
});

test("Workday: 'Save and Continue' to a step with as many boxes, at the same address, is seen as new", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${WD}?twoSteps`);
  expect((await ext.autofill(page)).ok).toBe(true);
  const labels = async () => (await session(page)).flatMap((f) => [...(f.entries || []), ...(f.need_you || [])].map((e) => e.label)).join(" | ");
  expect(await labels()).toMatch(/authorized/i);
  await page.click("#next");
  // The page tells the panel about the new step by itself (no "Read the page again"):
  // the last step's boxes leave the list.
  await expect.poll(labels, { timeout: 8000 }).not.toMatch(/authorized|worked for/i);
  await page.close();
});

test("Taleo: the résumé box is switched on with its own 'upload a resume' choice, then the résumé goes in", async () => {
  const page = await ext.context.newPage();
  await page.goto(TALEO);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#up")).toBeChecked();
  expect(await page.evaluate(() => document.getElementById("file").files[0]?.name)).toBe("wren-calloway.pdf");
  await expect(page.locator("#fn")).toHaveValue("Wren");
  await page.close();
});

test("iCIMS: 'Enter Your Information' with one email box is a form, and a press fills it", async () => {
  const page = await ext.context.newPage();
  await page.goto(ICIMS);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#email")).toHaveValue(/@example\.com$/);
  await page.close();
});
