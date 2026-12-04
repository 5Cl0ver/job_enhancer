// Spec 053 in real Chromium: the panel always matches the page, and Applied
// is marked after a real Submit. (1) A Workday-like application drawn in
// place: after Save and Continue the panel no longer lists the last step's
// boxes ("Address Line 1" under Check these) nor says "Done" for it.
// (2) Greenhouse, on its REAL saved pages (test/real): a form's submit marks
// nothing by itself; the confirmation page that follows marks the saved job,
// and with no saved job the panel offers Mark applied. Job Catcher never
// presses Submit: the test does, as the user. Invented applicant and jobs.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { ROOT, launchExtension } from "./support/launch.js";

const GH = "https://job-boards.greenhouse.io/northwind/jobs/4001234567";
const GH_DONE = `${GH}/confirmation`;
// A saved job's LinkedIn page whose Apply opens the company's board on another posting.
const LI_FE = "https://www.linkedin.com/jobs/view/4100000053/";
const LI_FE_PAGE = `<!doctype html><html><head><title>Frontend Engineer | Northwind | LinkedIn</title></head><body>
<h1>Frontend Engineer</h1><p>Northwind</p>
<button id="apply" aria-label="Apply to Frontend Engineer on company website" onclick="window.open('${"https://job-boards.greenhouse.io/northwind/jobs/4001234567"}')">Apply</button></body></html>`;
const real = (name) => readFileSync(join(ROOT, "test", "real", name), "utf8");
// The real form page, plus what Greenhouse's own script does on a submit it
// accepts: on to the confirmation page a moment later.
const GH_FORM = real("greenhouse-d-1.html").replace(
  "</body>",
  `<script>document.getElementById("application-form").addEventListener("submit", (e) => {
    e.preventDefault();
    setTimeout(() => location.assign(${JSON.stringify(GH_DONE)}), 1500);
  });</script></body>`,
);

let api;
let lab;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url });
  await ext.context.route((u) => u.href === GH, (r) => r.fulfill({ status: 200, contentType: "text/html", body: GH_FORM }));
  await ext.context.route((u) => u.href === LI_FE, (r) => r.fulfill({ status: 200, contentType: "text/html", body: LI_FE_PAGE }));
  await ext.context.route((u) => u.href === GH_DONE, (r) => r.fulfill({ status: 200, contentType: "text/html", body: real("greenhouse-d-2.html") }));
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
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

const status = (panel) => panel.getByTestId("fill-status");

test("Save and Continue at the same address: the panel drops the last step's boxes and its Done", async () => {
  const { page, panel, errors } = await open(lab.url("/lab/workday-steps-053.html"));
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await expect(status(panel)).toHaveText(/Done/, { timeout: 20000 });
  await expect(page.locator("#legalName--firstName")).toHaveValue("Wren");
  // The site's own address, not the profile's: listed to check.
  await expect(panel.getByText("Check these")).toBeVisible();
  await expect(panel.getByText("Address Line 1").first()).toBeVisible();

  await page.bringToFront();
  await page.locator("#next").click(); // the user's own Save and Continue
  await expect(page.locator("#why")).toBeVisible();
  // Same address, next step: nothing from My Information is left, no "Done".
  expect(page.url()).toContain("/lab/workday-steps-053.html");
  await expect(panel.getByText("Address Line 1")).toHaveCount(0, { timeout: 10000 });
  await expect(panel.getByText("Check these")).toHaveCount(0);
  // No "Done" line at all (the status line may be gone while the step loads).
  await expect(status(panel).filter({ hasText: /Done/ })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Autofill this page" })).toBeVisible();
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

const clearRequired = (page) =>
  // What picking each dropdown does on the real page: its hidden "required" stand-in goes.
  page.evaluate(() => document.querySelectorAll("input[required][aria-hidden='true']").forEach((el) => el.remove()));

test("Greenhouse: the form's submit marks nothing; its confirmation page marks the saved job, once", async () => {
  api.state.jobs = [{ id: "gh1", job_listing_id: "gl1", title: "Backend Engineer, Northwind Orbit", company: "Northwind", location: "Remote", url: GH, applied_at: null }];
  api.state.jobsVersion++;
  const { page, panel, errors } = await open(GH);
  await expect(panel.getByRole("heading", { name: "Backend Engineer, Northwind Orbit" })).toBeVisible({ timeout: 10000 });
  await clearRequired(page);
  await page.bringToFront();
  await page.getByRole("button", { name: "Submit application" }).click(); // the user's own press
  await page.waitForTimeout(1000); // still on the form: nothing said yet
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);
  await page.waitForURL(GH_DONE);
  await expect.poll(() => api.calls("/v1/saved-jobs/mark-applied").length, { timeout: 15000 }).toBe(1);
  expect(api.calls("/v1/saved-jobs/mark-applied")[0].body).toMatchObject({ saved_job_id: "gh1" });
  await page.waitForTimeout(2000);
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(1);
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("a sibling posting at the same company: its confirmation never marks the job the Apply press was for", async () => {
  // Saved: Frontend Engineer at Northwind (from a LinkedIn page). Its Apply
  // opens Northwind's board on ANOTHER posting (Backend Engineer, unsaved);
  // the user applies there. "Thank you for applying to Northwind!" names the
  // company, not the job: nothing is marked, the panel asks instead.
  const front = { id: "fe1", job_listing_id: "fl1", title: "Frontend Engineer", company: "Northwind", location: "Remote", url: LI_FE, applied_at: null, company_url: null };
  api.state.jobs = [front];
  api.state.jobsVersion++;
  await ext.worker.evaluate(async (jobs) => {
    await chrome.storage.session.set({ je_tab_press: {}, je_tab_pick: {}, je_new_tabs: {} });
    await chrome.storage.local.set({ je_saved_cache: { version: "seed", jobs, at: Date.now() } });
  }, [front]);
  const board = await ext.context.newPage();
  await board.goto(LI_FE);
  await board.waitForTimeout(800); // Job Catcher's page script is in
  const [page] = await Promise.all([ext.context.waitForEvent("page"), board.click("#apply")]);
  await page.waitForURL(GH);
  const panel = await ext.context.newPage();
  const errors = [];
  panel.on("pageerror", (e) => errors.push(e.message));
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  await expect(panel.getByText("You pressed Apply on")).toBeVisible({ timeout: 10000 }); // the suggestion is armed
  await clearRequired(page);
  await page.bringToFront();
  await page.getByRole("button", { name: "Submit application" }).click();
  await page.waitForURL(GH_DONE);
  await expect(panel.getByTestId("submit-sent")).toContainText("Press Mark applied", { timeout: 15000 });
  await page.waitForTimeout(1500);
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);
  expect(errors).toEqual([]);
  await Promise.all([board.close(), page.close(), panel.close()]);
});

test("Greenhouse with no saved job: after its confirmation the panel offers Mark applied", async () => {
  const { page, panel, errors } = await open(GH);
  await expect(panel.getByTestId("mark-applied")).toBeVisible({ timeout: 10000 });
  await clearRequired(page);
  await page.bringToFront();
  await page.getByRole("button", { name: "Submit application" }).click();
  await page.waitForURL(GH_DONE);
  await expect(panel.getByTestId("submit-sent")).toContainText("Press Mark applied", { timeout: 15000 });
  await expect(panel.getByTestId("mark-applied")).toBeVisible();
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});
