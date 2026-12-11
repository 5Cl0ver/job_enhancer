// Spec 060 D, "Save to: <folder>": the side panel's save card lets the user
// choose which of their folders a job goes into, and remembers the choice
// for the next save. Never chosen = My Jobs with no folder, as before. A job
// saved before is never moved by saving it again. Folders that can't be
// read, or a remembered folder that's gone: the save still goes through.
//
// Real Chromium, the real panel, the fake server; the public saved postings
// (test/real/: structure real, names invented).
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PUBLIC_DIR } from "./support/real-pages.js";

let api;
let ext;

const NEXT = { id: "0f0e0d0c-0000-4000-8000-000000000001", name: "Apply Next" };
const LATER = { id: "0f0e0d0c-0000-4000-8000-000000000002", name: "Maybe later" };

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
  api.state.collections = [NEXT, LATER];
  // A fresh sign-in: no folder chosen yet, none read yet.
  await ext.bg({ type: "signOut" });
  await ext.seedSignedIn();
});

/** Serve `html` under `origin + prefix`, open `url`, then the panel beside it. */
async function panelBeside(url, html, prefix) {
  const route = `${new URL(url).origin}${prefix}**`;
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
    panel,
    errors,
    close: async () => {
      await Promise.all([tab.close(), panel.close()]);
      await ext.context.unroute(route);
    },
  };
}

const adp = () => panelBeside(posting("adp-056-1.html").url, posting("adp-056-1.html").html, "/mascsr/");
const linkedin = () => panelBeside(posting("linkedin-056c-1.html").url, posting("linkedin-056c-1.html").html, "/jobs/");
const remembered = () => ext.worker.evaluate(async () => (await chrome.storage.local.get("je_save_folder")).je_save_folder);
const saves = () => api.calls("/v1/saved-jobs/manual").map((c) => c.body);

test("the save card asks where: the chosen folder is sent, said, and remembered for the next save", async () => {
  const first = await adp();
  const picker = first.panel.getByLabel("Save to");
  // Never chosen: My Jobs with no folder, as before; the user's folders are listed.
  await expect(picker).toHaveValue("");
  await expect(picker.locator("option")).toHaveText(["My Jobs (no folder)", "Apply Next", "Maybe later"]);
  await picker.selectOption({ label: "Apply Next" });
  await first.panel.getByRole("button", { name: "Save this job" }).click();
  await expect(first.panel.getByText("Saved: Bench Test Technician at Quillon Instruments, Inc. · In Apply Next")).toBeVisible();
  expect(saves()).toHaveLength(1);
  expect(saves()[0]).toMatchObject({ title: "Bench Test Technician", collection_id: NEXT.id });
  expect(await remembered()).toBe(NEXT.id);
  expect(first.errors).toEqual([]);
  await first.close();

  // The next job, another page, a new panel: the same folder without asking again.
  const next = await linkedin();
  await expect(next.panel.getByLabel("Save to")).toHaveValue(NEXT.id);
  await next.panel.getByRole("button", { name: "Save this job" }).click();
  await expect(next.panel.getByText(/^Saved: Service Desk Technician at Quillon Systems · In Apply Next$/)).toBeVisible();
  expect(saves()).toHaveLength(2);
  expect(saves()[1]).toMatchObject({ title: "Service Desk Technician", collection_id: NEXT.id });
  expect(next.errors).toEqual([]);
  await next.close();
});

test("never chosen, or My Jobs chosen: saved with no folder, as before", async () => {
  const first = await adp();
  await expect(first.panel.getByLabel("Save to")).toHaveValue("");
  await first.panel.getByRole("button", { name: "Save this job" }).click();
  await expect(first.panel.getByText(/^Saved: Bench Test Technician at Quillon Instruments, Inc\.$/)).toBeVisible();
  expect(saves()[0]).not.toHaveProperty("collection_id");
  await first.close();

  // A folder chosen, then My Jobs again: that is remembered too.
  await ext.worker.evaluate((id) => chrome.storage.local.set({ je_save_folder: id }), LATER.id);
  const next = await linkedin();
  const picker = next.panel.getByLabel("Save to");
  await expect(picker).toHaveValue(LATER.id);
  await picker.selectOption({ label: "My Jobs (no folder)" });
  await next.panel.getByRole("button", { name: "Save this job" }).click();
  await expect(next.panel.getByText(/^Saved: Service Desk Technician at Quillon Systems$/)).toBeVisible();
  expect(saves()[1]).not.toHaveProperty("collection_id");
  expect(await remembered()).toBe("");
  await next.close();
});

test("a job saved before stays where it is: no folder to choose when updating it", async () => {
  await ext.worker.evaluate((id) => chrome.storage.local.set({ je_save_folder: id }), NEXT.id);
  api.state.jobs.push({
    id: "s-old",
    job_listing_id: "l-old",
    title: "Service Desk Technician",
    company: "Quillon Company",
    location: "Fernwick, QX",
    url: "https://www.linkedin.com/jobs/view/4000000056/",
    applied_at: null,
    collection_id: LATER.id,
  });
  api.state.jobsVersion++;
  // The app's answer for a job the user already has: that job, in the folder it was in.
  api.override("/v1/saved-jobs/manual", (b) => ({ status: 201, body: { id: "s-old", job_listing_id: "l-old", ...b, collection_id: LATER.id, job_listing: { location: b.location } } }));
  const { panel, errors, close } = await linkedin();
  // The panel knows the page is this saved job: it offers to update it, with no folder to choose.
  await panel.getByRole("button", { name: "Update this job from the page" }).click();
  await expect(panel.getByText(/You saved this job before/)).toBeVisible();
  await expect(panel.getByLabel("Save to")).toHaveCount(0);
  await panel.getByRole("button", { name: "Update the saved job" }).click();
  // Updated, and never said to be in a folder it isn't in.
  await expect(panel.getByText(/^Updated: Service Desk Technician at Quillon Systems$/)).toBeVisible();
  expect(await remembered()).toBe(NEXT.id);
  expect(errors).toEqual([]);
  await close();
});

test("folders can't be read: no picker, and the save goes through as before", async () => {
  api.override("/v1/collections/", { status: 500, body: { detail: "down" } });
  const { panel, errors, close } = await adp();
  await expect(panel.getByRole("button", { name: "Save this job" })).toBeVisible();
  await expect(panel.getByLabel("Save to")).toHaveCount(0);
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText(/^Saved: Bench Test Technician at Quillon Instruments, Inc\.$/)).toBeVisible();
  expect(saves()).toHaveLength(1);
  expect(saves()[0]).not.toHaveProperty("collection_id");
  expect(errors).toEqual([]);
  await close();
});

test("the remembered folder was deleted in the app: saved to My Jobs, and forgotten", async () => {
  // Chosen earlier; gone since, and the list can't be read to notice.
  await ext.worker.evaluate(() => chrome.storage.local.set({ je_save_folder: "0f0e0d0c-0000-4000-8000-00000000dead" }));
  api.override("/v1/collections/", { status: 500, body: { detail: "down" } });
  const first = await adp();
  await first.panel.getByRole("button", { name: "Save this job" }).click();
  await expect(first.panel.getByText(/^Saved: Bench Test Technician at Quillon Instruments, Inc\.$/)).toBeVisible();
  // Tried with the folder (the app said it's gone), then saved without it.
  expect(saves().map((b) => b.collection_id ?? null)).toEqual(["0f0e0d0c-0000-4000-8000-00000000dead", null]);
  expect(api.state.jobs).toHaveLength(1);
  expect(await remembered()).toBeUndefined();
  await first.close();

  // With the list readable, a folder that's gone is dropped from the picker's choice.
  api.reset();
  await ext.worker.evaluate(() => chrome.storage.local.set({ je_save_folder: "0f0e0d0c-0000-4000-8000-00000000dead" }));
  const next = await linkedin();
  await expect(next.panel.getByLabel("Save to")).toHaveValue("");
  expect(await remembered()).toBeUndefined();
  await next.close();
});

// The panel's first look comes before the saved jobs do (a slow or waking
// server): the save card first draws open, then the page turns out to be a
// saved job. It folds to "Update this job from the page" — unless the user
// already touched it (072 D2c: this race made the test above flaky).
async function savedBefore() {
  api.state.jobs.push({
    id: "s-old",
    job_listing_id: "l-old",
    title: "Service Desk Technician",
    company: "Quillon Company",
    location: "Fernwick, QX",
    url: "https://www.linkedin.com/jobs/view/4000000056/",
    applied_at: null,
    collection_id: LATER.id,
  });
  api.state.jobsVersion++;
  // The saved jobs arrive late: the card draws before the page is known to be one of them.
  api.override("/v1/saved-jobs/summary", { delay: 1500 });
}

test("saved jobs that arrive late: the untouched save card folds to 'Update this job from the page'", async () => {
  await savedBefore();
  const { panel, close } = await linkedin();
  await expect(panel.getByRole("button", { name: "Update this job from the page" })).toBeVisible({ timeout: 8000 });
  await expect(panel.getByLabel("Save to")).toHaveCount(0);
  await close();
});

test("saved jobs that arrive late: a save card the user already touched stays open", async () => {
  await savedBefore();
  const { panel, close } = await linkedin();
  // The user picks a folder before the saved jobs come back.
  await panel.getByLabel("Save to").selectOption({ label: LATER.name });
  await expect(panel.getByText("In My Jobs", { exact: true })).toBeVisible({ timeout: 8000 });
  await expect(panel.getByLabel("Save to")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Save this job" })).toBeVisible();
  await close();
});
