// Spec 085 part E in real Chromium: work history row by row on a site whose
// Experience and Education sections are only an empty list and an "Add"
// link (Breezy, as the live run found it). With the work_experience switch
// on, nothing goes in before the one tap; after it each job of THAT job's
// résumé gets its own row, added with the page's own link (never Submit).
// Switch off: the sections stay a card for the user, as before. Invented
// data; the page copies Breezy's live markup.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

let api;
let ext;

const POSTING = "https://kelso.breezy.example/p/abc123-data-analyst";
const APPLY = `${POSTING}/apply`;

const USUAL = [{ title: "Barista", company: "Usual Cafe", location: "Salem, OR", start_month: 1, start_year: 2015, end_month: 6, end_year: 2016, current: false, description: "" }];
const KELSO_WORK = [
  { title: "Support Analyst", company: "Quillstone", location: "Salem, OR", start_month: 1, start_year: 2020, end_month: 2, end_year: 2023, current: false, description: "" },
  { title: "Help Desk Intern", company: "Tidewell", location: "Salem, OR", start_month: 6, start_year: 2019, end_month: 8, end_year: 2019, current: false, description: "" },
];
const KELSO_SCHOOLS = [{ school: "Harborview Community College", degree: "Associate", field_of_study: "Computer Science", start_year: 2016, end_year: 2018 }];
const job = { id: "K", job_listing_id: "L-K", title: "Data Analyst", company: "Kelso Labs", location: "", url: POSTING, applied_at: null, resume_id: "r-kelso", cover_letter_id: null, company_url: null };

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  const body = readFileSync(join(ROOT, "test", "lab", "breezy-sections-085e.html"), "utf8");
  await ext.context.route(/^https:\/\/kelso\.breezy\.example\//, (route) => route.fulfill({ status: 200, contentType: "text/html", body }));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

async function setup(work) {
  api.reset();
  api.clearCalls();
  api.state.work = work;
  api.state.workSaves = [];
  api.state.answers = [];
  api.state.history = { work: USUAL, education: [], skills: [], certifications: [], websites: [] };
  api.state.resume = { filename: "usual.pdf", bytes: Buffer.from("%PDF-1.4 invented usual resume") };
  api.state.resumes = { "r-kelso": { filename: "kelso-tailored.pdf", bytes: Buffer.from("%PDF-1.4 invented tailored resume"), details: { work: KELSO_WORK, education: KELSO_SCHOOLS } } };
  api.state.jobs = [job];
  api.state.jobsVersion++;
  api.state.bundleVersion++;
  await ext.seedSignedIn();
  await ext.worker.evaluate(async (list) => {
    await chrome.storage.session.remove(["je_work_ok", "je_tab_press", "je_tab_pick"]);
    await chrome.storage.local.remove(["je_autofill", "je_chosen_resume", "je_resume_bytes"]);
    await chrome.storage.local.set({ je_saved_cache: { version: "seed", jobs: list, at: Date.now() } });
    await chrome.storage.sync.set({ je_super: false });
  }, [job]);
}

const rowValues = (page, list) => page.evaluate((id) => [...document.querySelectorAll(`#${id} li`)].map((li) => [...li.querySelectorAll("input")].map((i) => i.value)), list);

test("on: no row before the tap; then one row per job of THAT job's résumé, added with Breezy's own link", async () => {
  await setup({ mode: "on", follow_ups: [] });
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  expect((await ext.autofill(page)).ok).toBe(true);
  expect(await rowValues(page, "work-list")).toEqual([]);
  expect(await page.evaluate(() => window.__clicks())).toEqual([]);

  const tabId = await ext.tabIdOf(page);
  expect(await ext.bg({ type: "confirmWorkChoice", tabId, jobId: "K" })).toMatchObject({ ok: true });
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(() => rowValues(page, "work-list"), { timeout: 15_000 }).toEqual([
    ["Quillstone", "Support Analyst", "2020-01-01", "2023-02-01"],
    ["Tidewell", "Help Desk Intern", "2019-06-01", "2019-08-01"],
  ]);
  expect(await rowValues(page, "edu-list")).toEqual([["Harborview Community College", "Computer Science", "2016-09-01", "2018-06-01"]]);
  // Never the usual résumé's job, never Submit: the page's own Add links only.
  expect(JSON.stringify(await rowValues(page, "work-list"))).not.toContain("Usual Cafe");
  expect(await page.evaluate(() => window.__clicks())).toEqual(["add-position", "add-position", "add-education"]);
  expect(await page.evaluate(() => window.__sent())).toBe(0);
  await page.close();
});

test("off: the sections are a card for the user, as before; nothing pressed", async () => {
  await setup(null);
  const page = await ext.context.newPage();
  await page.goto(APPLY);
  expect((await ext.autofill(page)).ok).toBe(true);
  const tabId = await ext.tabIdOf(page);
  await expect
    .poll(async () => {
      const s = await ext.bg({ type: "getFillSession", tabId });
      return Object.values(s.frames || {}).flatMap((f) => f.need_you || []).filter((n) => n.reason === "add_entries").map((n) => n.label);
    }, { timeout: 15_000 })
    .toContain("Experience");
  expect(await rowValues(page, "work-list")).toEqual([]);
  expect(await page.evaluate(() => window.__clicks())).toEqual([]);
  await page.close();
});
