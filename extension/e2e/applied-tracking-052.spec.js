// Spec 052: knowing which saved job an application is, and moving it to
// Applied after the user's own Submit, in real Chromium against the fake
// server. A Workday application for a job saved from a board is that job
// (never a copy); a site's "application sent" page marks the job applied; an
// error instead never does; Mark applied is always there when the panel
// says to press it. Job Catcher never presses Submit: the test does, as the
// user. Invented companies, titles and ids.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

const WD_JOB = "https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Portland-OR/Applications-Developer-II_JR-1001";
const WD_APPLY = `${WD_JOB}/apply/autofillWithResume`;
const SF = "https://career4.successfactors.com/career?company=brightwaterT&career_job_req_id=1001";
const SF_FAIL = `${SF}&fail=1`;

// A SuccessFactors-like application: Submit shows the site's own words a
// moment later, "sent" or an error.
const sfPage = (fail) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Data Analyst - Brightwater Analytics</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Data Analyst","hiringOrganization":{"@type":"Organization","name":"Brightwater Analytics"},"jobLocation":{"@type":"Place","address":{"@type":"PostalAddress","addressLocality":"Springfield","addressRegion":"IL"}},"description":"Read the numbers."}</script></head>
<body><main><h1>Data Analyst</h1><form onsubmit="return false">
<label>First name <input id="first" name="first" autocomplete="given-name"></label>
<label>Email <input id="email" name="email" type="email" autocomplete="email"></label>
<p id="msg" role="status"></p>
<button type="button" id="submit">Submit</button></form></main>
<script>document.getElementById("submit").addEventListener("click", () => setTimeout(() => {
  document.getElementById("msg").textContent = ${fail ? '"Unable to authenticate request"' : '"Successfully Applied to Data Analyst (R-1001). Your application has been sent. Thank you!"'};
}, 300));</script></body></html>`;

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  const wd = readFileSync(join(ROOT, "test", "lab", "workday-questions.html"), "utf8");
  await ext.context.route(WD_APPLY, (r) => r.fulfill({ status: 200, contentType: "text/html", body: wd }));
  await ext.context.route((u) => u.href === SF, (r) => r.fulfill({ status: 200, contentType: "text/html", body: sfPage(false) }));
  await ext.context.route((u) => u.href === SF_FAIL, (r) => r.fulfill({ status: 200, contentType: "text/html", body: sfPage(true) }));
  await ext.context.route(LI, (r) => r.fulfill({ status: 200, contentType: "text/html", body: LI_PAGE }));
  await ext.context.route(ALERTS, (r) => r.fulfill({ status: 200, contentType: "text/html", body: ALERTS_PAGE }));
  await ext.context.route((u) => u.href === SF_NEXT, (r) => r.fulfill({ status: 200, contentType: "text/html", body: SF_NEXT_PAGE }));
});

// A saved job's own posting page with a job-alert form: a bare "Submit",
// then "Thank you for your submission". Not an application.
const ALERTS = "https://careers.brightwater.example/jobs/2077";
const ALERTS_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Data Analyst - Brightwater Analytics</title></head>
<body><main><h1>Data Analyst</h1><p>Read the numbers.</p>
<form onsubmit="return false"><h2>Get job alerts</h2><label>Email <input id="alert-email" type="email"></label><p id="said" role="status"></p>
<button type="button" id="alert-go">Submit</button></form></main>
<script>document.getElementById("alert-go").addEventListener("click", () => setTimeout(() => {
  document.getElementById("said").textContent = "Thank you for your submission!";
}, 300));</script></body></html>`;

// Another saved job's page on the same site, whose description talks about
// "once your application has been received".
const SF_NEXT = "https://career4.successfactors.com/career?company=brightwaterT&career_job_req_id=2002";
const SF_NEXT_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Report Writer - Brightwater Analytics</title></head>
<body><main><h1>Report Writer</h1><p>Once your application has been received, we will be in touch.</p></main></body></html>`;

// A LinkedIn-like Easy Apply: a dialog whose last step's "Submit application"
// turns into "Application sent".
const LI = "https://www.linkedin.com/jobs/view/4000000009/";
const LI_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Platform Engineer | Brightwater Analytics | LinkedIn</title></head>
<body><main><h1>Platform Engineer</h1></main>
<div role="dialog" aria-modal="true" id="easy"><h2>Apply to Brightwater Analytics</h2>
<button type="button" aria-label="Submit application" id="send"><span>Submit application</span></button></div>
<script>document.getElementById("send").addEventListener("click", () => setTimeout(() => {
  document.getElementById("easy").innerHTML = "<h2>Application sent</h2><p>Your application was sent to Brightwater Analytics!</p>";
}, 300));</script></body></html>`;

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.jobs = [];
  api.state.jobsVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_saved_cache", "je_not_this", "je_page_job"]);
    await chrome.storage.sync.set({ je_super: false });
  });
  await ext.seedSignedIn();
});

async function open(url) {
  const page = await ext.context.newPage();
  await page.goto(url);
  const panel = await ext.context.newPage();
  const errors = [];
  panel.on("pageerror", (e) => errors.push(e.message));
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return { page, panel, errors };
}

const saved = (over) => ({ id: "s1", job_listing_id: "l1", title: "Data Analyst", company: "Brightwater Analytics", location: "Springfield, IL", url: SF, applied_at: null, ...over });

test("a Workday application for a job saved from a board: the panel knows it, Submit moves THAT job (no copy)", async () => {
  api.state.jobs = [saved({ id: "li1", title: "Applications Developer II", company: "Northwind Traders Inc", location: "Portland, OR", url: "https://www.linkedin.com/jobs/view/4000000001/" })];
  api.state.jobsVersion++;
  const { page, panel, errors } = await open(WD_APPLY);
  await expect(panel.getByText("Northwind Traders Inc ·", { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(panel.getByRole("heading", { name: "Applications Developer II" })).toBeVisible();
  await expect(panel.getByText("This application · not in My Jobs")).toHaveCount(0);

  await page.locator("#submit").click(); // the user's own Submit
  await expect.poll(() => api.calls("/v1/saved-jobs/mark-applied").length, { timeout: 10000 }).toBeGreaterThan(0);
  await page.waitForTimeout(2500); // the confirmation that follows adds nothing
  const calls = api.calls("/v1/saved-jobs/mark-applied");
  expect(calls).toHaveLength(1);
  expect(calls[0].body.saved_job_id).toBe("li1");
  expect(calls[0].body.create).toBeUndefined();
  expect(api.state.jobs).toHaveLength(1);
  expect(api.state.jobs[0].applied_at).toBeTruthy();
  await expect(panel.getByTestId("tracked-note")).toContainText("Marked applied: Applications Developer II", { timeout: 10000 });
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("the site's 'application sent' after Submit marks the saved job applied", async () => {
  api.state.jobs = [saved()];
  api.state.jobsVersion++;
  const { page, panel, errors } = await open(SF);
  await expect(panel.getByRole("heading", { name: "Data Analyst" })).toBeVisible({ timeout: 10000 });
  await page.locator("#submit").click();
  await expect.poll(() => api.calls("/v1/saved-jobs/mark-applied").length, { timeout: 10000 }).toBe(1);
  expect(api.calls("/v1/saved-jobs/mark-applied")[0].body).toMatchObject({ saved_job_id: "s1" });
  await expect(panel.getByTestId("tracked-note")).toContainText("Marked applied: Data Analyst", { timeout: 10000 });
  await expect(panel.getByText("Tracked as applied")).toBeVisible({ timeout: 10000 });
  // Applied: no button, and nothing tells you to press one.
  await expect(panel.getByTestId("mark-applied")).toHaveCount(0);
  await expect(panel.getByText("press Mark applied", { exact: false })).toHaveCount(0);
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("an error after Submit: never marked applied, and the panel says the site showed an error", async () => {
  api.state.jobs = [saved({ url: SF_FAIL })];
  api.state.jobsVersion++;
  const { page, panel, errors } = await open(SF_FAIL);
  await expect(panel.getByRole("heading", { name: "Data Analyst" })).toBeVisible({ timeout: 10000 });
  await page.locator("#submit").click();
  await expect(panel.getByTestId("submit-error")).toContainText("Unable to authenticate request", { timeout: 10000 });
  await expect(panel.getByTestId("submit-error")).toContainText("Not marked applied");
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);
  // Still the user's call: the button is there.
  await expect(panel.getByTestId("mark-applied")).toBeVisible();
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("a job not in My Jobs: Mark applied is there whenever the panel says to press it, and saves + marks it", async () => {
  const { page, panel, errors } = await open(SF);
  await expect(panel.getByRole("heading", { name: "Application in progress" })).toBeVisible({ timeout: 10000 });
  await expect(panel.getByText("press Mark applied", { exact: false })).toBeVisible();
  await expect(panel.getByTestId("mark-applied")).toBeVisible();

  await page.locator("#submit").click();
  // The site said it was sent, but no saved job is this page: the panel asks.
  await expect(panel.getByTestId("submit-sent")).toContainText("Press Mark applied", { timeout: 10000 });
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);

  await panel.getByTestId("mark-applied").click();
  await expect.poll(() => api.calls("/v1/saved-jobs/mark-applied").length, { timeout: 10000 }).toBe(1);
  expect(api.calls("/v1/saved-jobs/mark-applied")[0].body.create).toMatchObject({ title: "Data Analyst", company: "Brightwater Analytics" });
  await expect(panel.getByTestId("tracked-note")).toContainText("Saved and marked applied", { timeout: 10000 });
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("LinkedIn Easy Apply: 'Application sent' after Submit marks the saved job applied", async () => {
  api.state.jobs = [saved({ id: "li9", title: "Platform Engineer", url: LI })];
  api.state.jobsVersion++;
  const page = await ext.context.newPage();
  await page.goto(LI);
  await page.locator("#send").click(); // the user's own press
  await expect.poll(() => api.calls("/v1/saved-jobs/mark-applied").length, { timeout: 10000 }).toBe(1);
  expect(api.calls("/v1/saved-jobs/mark-applied")[0].body).toMatchObject({ saved_job_id: "li9" });
  await page.close();
});

const sessionOf = async (page) => ext.bg({ type: "getFillSession", tabId: await ext.tabIdOf(page) });

test("a job-alert form's 'Thank you for your submission' on a saved job's page never marks it applied: it only asks", async () => {
  api.state.jobs = [saved({ id: "al1", url: ALERTS })];
  api.state.jobsVersion++;
  const page = await ext.context.newPage();
  await page.goto(ALERTS);
  await page.waitForTimeout(800);
  await page.locator("#alert-email").fill("wren@example.com");
  await page.locator("#alert-go").click();
  await expect.poll(async () => (await sessionOf(page))?.submitState?.kind, { timeout: 10000 }).toBe("sent");
  await page.waitForTimeout(1500);
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);
  await page.close();
});

test("a page script's click on Submit is never the user's: nothing is noted or marked", async () => {
  api.state.jobs = [saved()];
  api.state.jobsVersion++;
  const page = await ext.context.newPage();
  await page.goto(SF);
  await page.waitForTimeout(800);
  await page.evaluate(() => document.getElementById("submit").click()); // the page's own script
  await page.waitForTimeout(3000);
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);
  await page.close();
});

test("a Submit that errored never marks the NEXT page's job, and its description is no confirmation", async () => {
  api.state.jobs = [saved({ url: SF_FAIL }), saved({ id: "s2", title: "Report Writer", url: SF_NEXT })];
  api.state.jobsVersion++;
  const page = await ext.context.newPage();
  await page.goto(SF_FAIL);
  await page.waitForTimeout(800);
  await page.locator("#submit").click();
  await expect.poll(async () => (await sessionOf(page))?.submitState?.kind, { timeout: 10000 }).toBe("error");
  await page.goto(SF_NEXT); // another saved job's page, same site, soon after
  await page.waitForTimeout(3500);
  await page.goto(SF); // a later page whose own Submit shows "sent": never read without its own press
  await page.waitForTimeout(3000);
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);
  await page.close();
});
