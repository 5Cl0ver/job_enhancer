// Spec 085 part C in real Chromium: work experience from the right résumé.
// With the work_experience switch on, an application tied to a saved job
// gets nothing from any résumé (no file, no past-job rows) until the user's
// one tap in the panel ("Fill with <job>'s résumé", that job pre-selected);
// then the rows are added with the page's own "+ Add another" only (never
// Save or Submit) and filled from THAT job's résumé, not the usual one.
// "Reason for leaving" and the like are asked once per past job and filled
// into the right job's block on the next application. Switch off: the job's
// résumé fills as it did before 085. Invented data; no live site.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

let api;
let ext;

const KELSO = "https://careers.kelso.example/jobs/4100001234";
const KELSO_APPLY = `${KELSO}/apply`;
const WD = "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Portland-OR/Ops-Analyst_JR-5678";
const WD_APPLY = `${WD}/apply`;
const lab = (name) => readFileSync(join(ROOT, "test", "lab", name), "utf8");

// The usual résumé's jobs: never on a Kelso application.
const USUAL = [
  { title: "Barista", company: "Usual Cafe", location: "Salem, OR", start_month: 1, start_year: 2015, end_month: 6, end_year: 2016, current: false, description: "" },
];
// The résumé tailored for the Kelso job.
const KELSO_WORK = [
  { title: "Support Analyst", company: "Quillstone", location: "Salem, OR", start_month: 1, start_year: 2020, end_month: 2, end_year: 2023, current: false, description: "Helped 200 users." },
  { title: "Help Desk Intern", company: "Tidewell", location: "Salem, OR", start_month: 6, start_year: 2019, end_month: 8, end_year: 2019, current: false, description: "Reset passwords." },
];
const job = (id, url, resumeId) => ({ id, job_listing_id: `L-${id}`, title: "Operations Analyst", company: "Kelso Labs", location: "", url, applied_at: null, resume_id: resumeId, cover_letter_id: null, company_url: null });

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  await ext.context.route(/^https:\/\/(careers\.kelso\.example|acme\.wd5\.myworkdayjobs\.com)\//, (route) => {
    const u = route.request().url();
    const body = u.startsWith("https://careers.kelso.example/") ? lab("work-followups.html") : lab("workday-sections.html");
    route.fulfill({ status: 200, contentType: "text/html", body });
  });
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

async function setup({ work = { mode: "on", follow_ups: [] }, jobs = [job("K", KELSO, "r-kelso")] } = {}) {
  api.reset();
  api.clearCalls();
  api.state.work = work;
  api.state.workSaves = [];
  api.state.answers = [];
  api.state.history = { work: USUAL, education: [], skills: [], certifications: [], websites: [] };
  api.state.resume = { filename: "usual.pdf", bytes: Buffer.from("%PDF-1.4 invented usual resume") };
  api.state.resumes = { "r-kelso": { filename: "kelso-tailored.pdf", bytes: Buffer.from("%PDF-1.4 invented tailored resume"), details: { work: KELSO_WORK } } };
  api.state.jobs = jobs;
  api.state.jobsVersion++;
  api.state.bundleVersion++;
  await ext.seedSignedIn();
  await ext.worker.evaluate(async (list) => {
    await chrome.storage.session.remove(["je_work_ok", "je_tab_press", "je_tab_pick"]);
    await chrome.storage.local.remove(["je_autofill", "je_chosen_resume", "je_resume_bytes"]);
    await chrome.storage.local.set({ je_saved_cache: { version: "seed", jobs: list, at: Date.now() } });
    await chrome.storage.sync.set({ je_super: false });
  }, jobs);
}

const fileName = (page, sel) => page.evaluate((s) => document.querySelector(s).files?.[0]?.name || "", sel);
const blocks = (page) => page.locator(".job").count();

test("off: a saved job's application fills from its résumé as before 085", async () => {
  await setup({ work: null });
  const page = await ext.context.newPage();
  await page.goto(KELSO_APPLY);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#co-1")).toHaveValue("Quillstone");
  await expect(page.locator("#co-2")).toHaveValue("Tidewell");
  await page.close();
});

test("on: nothing from any résumé until the one tap; then THAT job's rows, added with the page's own button only", async () => {
  await setup();
  const page = await ext.context.newPage();
  await page.goto(KELSO_APPLY);
  // A press before the tap (the toolbar, Alt+Shift+K): the rest fills, no
  // résumé file, no past job from either résumé, no row added.
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#first_name")).not.toHaveValue("");
  expect(await fileName(page, "#resume")).toBe("");
  await expect(page.locator("#co-1")).toHaveValue("");
  expect(await blocks(page)).toBe(1);
  expect(await page.evaluate(() => window.__clicks())).toEqual([]);
  expect(api.calls().some((c) => c.path.startsWith("/v1/autofill/resumes/r-kelso"))).toBe(false);

  // The panel: the job's résumé pre-selected, one button.
  const tabId = await ext.tabIdOf(page);
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  const card = panel.getByTestId("work-choice");
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(card.getByRole("radio").first()).toBeChecked();
  await card.getByRole("button", { name: "Fill with Operations Analyst's résumé" }).click();

  await expect(page.locator("#co-2")).toHaveValue("Tidewell", { timeout: 15_000 });
  await expect(page.locator("#co-1")).toHaveValue("Quillstone");
  await expect(page.locator("#ti-1")).toHaveValue("Support Analyst");
  expect(await blocks(page)).toBe(2);
  expect(await page.evaluate(() => window.__clicks())).toEqual(["add-job"]);
  expect(await page.evaluate(() => window.__sent())).toBe(0);
  expect(await fileName(page, "#resume")).toBe("kelso-tailored.pdf");
  // Never silent: the panel says whose résumé fills this application.
  await expect(panel.getByTestId("work-choice-line")).toContainText("Filling for Operations Analyst");
  await Promise.all([page.close(), panel.close()]);
});

test("'Reason for leaving' and the like: asked once per past job, kept for it, filled into its own block next time", async () => {
  await setup();
  const page = await ext.context.newPage();
  await page.goto(KELSO_APPLY);
  const tabId = await ext.tabIdOf(page);
  expect(await ext.bg({ type: "confirmWorkChoice", tabId, jobId: "K" })).toMatchObject({ ok: true });
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#co-2")).toHaveValue("Tidewell", { timeout: 15_000 });

  const session = await ext.bg({ type: "getFillSession", tabId });
  const asked = Object.values(session.frames || {})
    .flatMap((f) => f.need_you || f.needYou || [])
    .filter((n) => n.reason === "work_follow_up");
  // Reason, supervisor and "May we contact?" for each of the two jobs.
  expect(asked).toHaveLength(6);
  const reason = (company) => asked.find((n) => /Reason for leaving/.test(n.label) && n.note?.includes(company));
  for (const [company, value] of [["Quillstone", "Moved to Portland"], ["Tidewell", "Internship ended"]]) {
    const r = await ext.bg({ type: "fillAction", tabId, frameId: 0, action: "fix", id: reason(company).id, value, remember: true });
    expect(r.ok).toBe(true);
  }
  await expect.poll(() => api.state.workSaves.length).toBe(2);
  expect(api.state.workSaves.map((s) => [s.job_key, s.answers])).toEqual([
    ["quillstone|support analyst|2020", { reason_leaving: "Moved to Portland" }],
    ["tidewell|help desk intern|2019", { reason_leaving: "Internship ended" }],
  ]);
  // Never kept as an answer for any question on any site.
  expect(api.calls().filter((c) => c.method === "PUT" && c.path === "/v1/users/me/custom-answers")).toEqual([]);
  await page.close();

  // The next application (another tab: its own tap), each reason in its job's block.
  const again = await ext.context.newPage();
  await again.goto(KELSO_APPLY);
  const tab2 = await ext.tabIdOf(again);
  await ext.bg({ type: "confirmWorkChoice", tabId: tab2, jobId: "K" });
  expect((await ext.autofill(again)).ok).toBe(true);
  await expect(again.locator("#why-2")).toHaveValue("Internship ended", { timeout: 15_000 });
  await expect(again.locator("#why-1")).toHaveValue("Moved to Portland");
  // Supervisors were never answered: still asked, never guessed.
  await expect(again.locator("#sup-1")).toHaveValue("");
  await again.close();
});

test("Workday: the job's rows only after the tap; the usual résumé's never", async () => {
  await setup({ jobs: [job("W", WD, "r-kelso")] });
  const page = await ext.context.newPage();
  await page.goto(WD_APPLY);
  expect((await ext.autofill(page)).ok).toBe(true);
  // Workday's own reading of a résumé stays as it is: no row added, none from the usual résumé.
  await expect(page.locator('[aria-labelledby^="Work-Experience-"][role=group]')).toHaveCount(1);
  await expect(page.locator("#w1-company")).toHaveValue("");
  expect(api.calls("/v1/ai/work-history")).toEqual([]);

  const tabId = await ext.tabIdOf(page);
  await ext.bg({ type: "confirmWorkChoice", tabId, jobId: "W" });
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator('[aria-labelledby^="Work-Experience-"][role=group]')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator("#w1-company")).toHaveValue("Quillstone");
  await expect(page.locator("#w2-company")).toHaveValue("Tidewell");
  await page.close();
});

test("a confirm is only ever for the job this page is tied to", async () => {
  await setup();
  const page = await ext.context.newPage();
  await page.goto(KELSO_APPLY);
  const tabId = await ext.tabIdOf(page);
  expect(await ext.bg({ type: "confirmWorkChoice", tabId, jobId: "some-other-job" })).toMatchObject({ ok: false });
  expect(await ext.bg({ type: "getWorkChoice", tabId })).toMatchObject({ on: true, tie: { jobId: "K", hasResume: true }, confirmed: null });
  await page.close();
});

// Spec: "With no strong tie, the panel asks which job." With the switch on,
// a page tied to no saved job gets no résumé file and no past job from ANY
// résumé (the usual one too) until the user answers in the panel.
async function openPanel(page) {
  const tabId = await ext.tabIdOf(page);
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  return { tabId, panel };
}

test("on, no strong tie: nothing from any résumé until the panel's 'which job' is answered (usual résumé)", async () => {
  await setup({ jobs: [] });
  const page = await ext.context.newPage();
  await page.goto(KELSO_APPLY);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#first_name")).not.toHaveValue("");
  expect(await fileName(page, "#resume")).toBe("");
  await expect(page.locator("#co-1")).toHaveValue("");
  expect(await blocks(page)).toBe(1);

  const { tabId, panel } = await openPanel(page);
  expect(await ext.bg({ type: "getWorkChoice", tabId })).toMatchObject({ on: true, tie: null, asking: true, confirmed: null });
  const card = panel.getByTestId("work-choice");
  await expect(card).toBeVisible({ timeout: 10_000 });
  // Nothing pre-selected: the user says (090 FR-501). A press on "Fill this
  // page" before a pick says so and nothing goes in (091 FR-602: never a
  // silently dead button).
  await card.getByTestId("job-pick-go").click();
  await expect(card.getByTestId("job-pick-none")).toHaveText("Pick a job in the list first.");
  await expect(page.locator("#co-1")).toHaveValue("");
  expect(await fileName(page, "#resume")).toBe("");
  await card.getByLabel("Which job is this for?").selectOption({ label: "None of these: my usual résumé" });
  await card.getByRole("button", { name: "Fill this page" }).click();

  await expect(page.locator("#co-1")).toHaveValue("Usual Cafe", { timeout: 15_000 });
  expect(await fileName(page, "#resume")).toBe("usual.pdf");
  await expect(panel.getByTestId("work-choice-line")).toContainText("your usual résumé");
  await Promise.all([page.close(), panel.close()]);
});

test("on, no strong tie: a saved job picked in the panel fills from THAT job's résumé", async () => {
  const other = { ...job("S", "https://elsewhere.example/postings/77", "r-kelso"), title: "Data Steward", company: "Brightfold" };
  await setup({ jobs: [other] });
  const page = await ext.context.newPage();
  await page.goto(KELSO_APPLY);
  expect((await ext.autofill(page)).ok).toBe(true);
  expect(await fileName(page, "#resume")).toBe("");
  await expect(page.locator("#co-1")).toHaveValue("");

  const { tabId, panel } = await openPanel(page);
  // A job id that isn't one of the user's saved jobs is refused.
  expect(await ext.bg({ type: "confirmWorkChoice", tabId, jobId: "not-mine" })).toMatchObject({ ok: false });
  const card = panel.getByTestId("work-choice");
  await expect(card).toBeVisible({ timeout: 10_000 });
  await card.getByLabel("Which job is this for?").selectOption({ label: "Data Steward · Brightfold" });
  await card.getByRole("button", { name: "Fill this page" }).click();

  await expect(page.locator("#co-2")).toHaveValue("Tidewell", { timeout: 15_000 });
  await expect(page.locator("#co-1")).toHaveValue("Quillstone");
  expect(await fileName(page, "#resume")).toBe("kelso-tailored.pdf");
  expect(await page.evaluate(() => window.__sent())).toBe(0);
  await expect(panel.getByTestId("work-choice-line")).toContainText("Filling for Data Steward");
  await Promise.all([page.close(), panel.close()]);
});

test("off, no tie: today's path exactly (the usual résumé, no card)", async () => {
  await setup({ work: null, jobs: [] });
  const page = await ext.context.newPage();
  await page.goto(KELSO_APPLY);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#co-1")).toHaveValue("Usual Cafe", { timeout: 15_000 });
  expect(await fileName(page, "#resume")).toBe("usual.pdf");
  const { tabId, panel } = await openPanel(page);
  expect(await ext.bg({ type: "getWorkChoice", tabId })).toMatchObject({ on: false });
  await expect(panel.getByTestId("work-choice")).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
});
