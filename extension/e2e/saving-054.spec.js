// Spec 054 (B): saving jobs from the side panel, on REAL job pages saved
// headless (test/real/*-054b-*.html, structure real, names invented), each
// served at its own address so Job Catcher's per-site code runs as it does live.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PUBLIC_DIR } from "./support/real-pages.js";

let api;
let ext;

/** A saved job page and the address it lived at ("real-posting ats=… url=…"). */
function posting(name) {
  const html = readFileSync(join(PUBLIC_DIR, name), "utf8");
  return { html, url: /real-posting ats=\S+ url=(\S+)/.exec(html)[1] };
}

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.jobs = [];
  api.state.jobsVersion++;
  await ext.seedSignedIn();
});

/** Serve `html` for every address under `origin + prefix`, open it, then the panel beside it. */
async function panelBeside(url, html, prefix) {
  const base = new URL(url);
  const route = `${base.origin}${prefix}**`;
  await ext.context.route(route, (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html }));
  const tab = await ext.context.newPage();
  await tab.goto(url);
  const tabId = await ext.worker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, url);
  const panel = await ext.context.newPage();
  const errors = [];
  panel.on("pageerror", (e) => errors.push(e.message));
  await panel.setViewportSize({ width: 380, height: 760 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  return {
    tab,
    panel,
    errors,
    close: async () => {
      await Promise.all([tab.close(), panel.close()]);
      await ext.context.unroute(route);
    },
  };
}

test("Google Careers: the panel follows the page from the results to a job, and saves that job (B2)", async () => {
  const { html, url } = posting("google-careers-054b-1.html");
  const results = "https://www.google.com/about/careers/applications/jobs/results/?q=%22field%20support%20technician%22";
  const { tab, panel, errors, close } = await panelBeside(results, html, "/about/careers/");
  // The results page: no job of its own, so nothing is saved in one press.
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Couldn't read all of it. Add the title and company, then save.")).toBeVisible();
  await expect(panel.getByLabel("Job title")).toHaveValue("");
  // Clicking a result moves the page in place (no new page load).
  await tab.evaluate((u) => history.pushState({}, "", u), url);
  // A fresh card for the new address, nothing carried over.
  await expect(panel.getByLabel("Job title")).toHaveCount(0, { timeout: 10000 });
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Field Support Technician (Quillon Lab) at Quillon")).toBeVisible();
  // Known as saved right away, no switching views first: the panel names it.
  await expect(panel.getByRole("heading", { name: "Field Support Technician (Quillon Lab)" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Open in My Jobs" })).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({ title: "Field Support Technician (Quillon Lab)", company: "Quillon", location: "Fernwick, QX" });
  expect(body.url).toBe("https://www.google.com/about/careers/applications/jobs/results/100000000000000001-field-support-technician-quillon-lab");
  // The note above the qualifications is the posting's too (spec 055: its workplace).
  expect(body.description).toMatch(/^Ability to be onsite 5 days a week in Fernwick, QX area\.\n\nMinimum qualifications:/);
  expect(errors).toEqual([]);
  await close();
});

test("Google's job search: Save says to open the job's own page, never a made-up title (B1)", async () => {
  const page = "<!doctype html><title>help desk jobs - Google Search</title><h1>Search Results</h1><p>Jobs</p>";
  const { panel, close } = await panelBeside("https://www.google.com/search?q=help+desk+jobs&udm=8", page, "/search");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText(/Google's job list can't be saved from here/)).toBeVisible();
  await expect(panel.getByLabel("Job title")).toHaveCount(0);
  expect(api.calls("/v1/saved-jobs/manual")).toHaveLength(0);
  await close();
});

test("ADP: title, place, pay and description in one press; the company is asked for (B3)", async () => {
  const { html, url } = posting("adp-054b-1.html");
  const { panel, errors, close } = await panelBeside(url, html, "/mascsr/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Couldn't read all of it. Add the title and company, then save.")).toBeVisible();
  await expect(panel.getByLabel("Job title")).toHaveValue("Bench Test Technician");
  await expect(panel.getByLabel("Location")).toHaveValue("Fernwick, QX, US");
  await expect(panel.getByLabel("Pay from")).toHaveValue("21");
  await expect(panel.getByLabel("Pay to")).toHaveValue("26");
  await expect(panel.getByLabel("Description")).toHaveValue(/^Position: Bench Test Technician/);
  await panel.getByLabel("Company").fill("Quillon Instruments");
  await panel.getByRole("button", { name: "Save to My Jobs" }).click();
  await expect(panel.getByText("Saved: Bench Test Technician at Quillon Instruments")).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({ salary_min: 21, salary_max: 26, salary_period: "hourly" });
  expect(errors).toEqual([]);
  await close();
});

test("the saved card shows the pay My Jobs shows, also when the app read it from the text (B9)", async () => {
  const { html, url } = posting("google-careers-054b-1.html");
  // The server reads "$60,000 - $90,000 a year" from the posting's text when the page gave no pay.
  api.override("/v1/saved-jobs/manual", (b) => ({
    status: 201,
    body: { id: "saved-9", job_listing_id: "listing-9", ...b, job_listing: { location: "Fernwick, QX", salary_min: 60000, salary_max: 90000, salary_period: "yearly" } },
  }));
  const { panel, close } = await panelBeside(url, html, "/about/careers/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  const card = panel.getByTestId("saved-card");
  await expect(card.getByRole("button", { name: "Fix pay: $60,000 – $90,000" })).toBeVisible();
  await close();
});
