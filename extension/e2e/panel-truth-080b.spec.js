// 080 B "panel truth", in real Chromium with the real panel, on the 0.79.0
// tester's own saved pages (Grok, 2026-12-12: test/real-private/,
// git-ignored; each test is skipped when its page is missing). The pages are
// served at their real addresses; nothing reaches a real site. Invented
// applicant (the fake server's) only.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { privateRecordings, servePage } from "./support/real-pages.js";

let api;
let ext;

const recording = (prefix) => privateRecordings().find((r) => r.name.startsWith(prefix)) || null;
const fix = (u) => String(u || "").replace(/\[[A-Z_]+\]/g, "tenant");
const atHome = (saved) => ({ ...saved, url: fix(saved.url), frames: saved.frames.map((f) => ({ ...f, url: fix(f.url) })) });

test.describe.configure({ timeout: 120_000 });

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
  api.state.answers = [];
  api.state.jobs = [];
  api.state.jobsVersion++;
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]);
    await chrome.storage.sync.set({ je_super: false });
  });
});

const serveAll = (...saved) => servePage(ext.context, { frames: saved.flatMap((s) => s.frames) }, api.url);

async function panelFor(page, height = 1400) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 400, height });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return panel;
}

async function sessionOf(page) {
  const tabId = await ext.tabIdOf(page);
  return ext.bg({ type: "getFillSession", tabId });
}

test("B1: Ashby's résumé shown attached (name + Delete file) is not 'Required, still empty'", async () => {
  const after = recording("1213-025206");
  test.skip(!after, "The tester's Ashby page after the upload isn't in test/real-private/.");
  const a = atHome(after);
  // No résumé to attach from the app: the page's own (the tester's upload) is the one.
  api.state.resume = null;
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const report = (await sessionOf(page))?.frames?.[0] || {};
  // The file the page shows is read as there: the box isn't listed as empty.
  expect((report.check || []).filter((c) => c.note).map((c) => `${c.label} – ${c.note}`)).toEqual([]);
  const panel = await panelFor(page);
  await expect(panel.locator("body")).toContainText(/Resume/, { timeout: 8000 });
  await expect(panel.locator("body")).not.toContainText("Required, still empty");
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("B1: before the upload, Ashby's empty résumé box is still 'Required, still empty'", async () => {
  const before = recording("1213-025145");
  test.skip(!before, "The tester's Ashby page before the upload isn't in test/real-private/.");
  const a = atHome(before);
  api.state.resume = null;
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  expect((await ext.autofill(page)).ok).toBe(true);
  const report = (await sessionOf(page))?.frames?.[0] || {};
  expect((report.check || []).filter((c) => c.note).map((c) => `${c.label} – ${c.note}`)).toEqual(["Resume – Required, still empty"]);
  const panel = await panelFor(page);
  await expect(panel.locator("body")).toContainText("Required, still empty", { timeout: 8000 });
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("B5: Ashby's recording-consent choice is asked by its own title, never 'Unlabelled field'", async () => {
  const after = recording("1213-025206");
  test.skip(!after, "The tester's Ashby page isn't in test/real-private/.");
  const a = atHome(after);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  expect((await ext.autofill(page)).ok).toBe(true);
  const report = (await sessionOf(page))?.frames?.[0] || {};
  const consent = (report.need_you || []).find((n) => /consent to be recorded/.test((n.options || []).join(" ")));
  // Still the user's to answer (never hidden), by its real question.
  expect(consent).toMatchObject({ label: "Interview Recording Consent", personal: true });
  const panel = await panelFor(page);
  await expect(panel.locator("body")).toContainText("Interview Recording Consent", { timeout: 8000 });
  await expect(panel.locator("body")).not.toContainText("Unlabelled field");
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

// A saved job on that company's iCIMS site (invented), so the panel has one to ask about.
const ICIMS_JOB = { id: "J1", job_listing_id: "L1", title: "Field Technician", company: "Northwind", location: "", url: "https://external-canoncareers.icims.com/jobs/40001/field-technician/job", applied_at: null, resume_id: null, cover_letter_id: null, company_url: null };

test("B6: the iCIMS sign-in page (login.icims.com) never asks 'Which job is this?'", async () => {
  const pw = recording("1213-024326");
  const step = recording("1213-024312");
  test.skip(!pw || !step, "The tester's iCIMS pages aren't in test/real-private/.");
  api.state.jobs = [ICIMS_JOB];
  api.state.jobsVersion++;
  await ext.worker.evaluate(async (list) => chrome.storage.local.set({ je_saved_cache: { version: "seed", jobs: list, at: Date.now() } }), [ICIMS_JOB]);
  const undo = await serveAll(atHome(pw), atHome(step));
  // The company's own application step still asks (no saved job is surely it).
  const page = await ext.context.newPage();
  await page.goto(atHome(step).url, { waitUntil: "domcontentloaded" });
  let panel = await panelFor(page);
  await expect(panel.getByTestId("which-job")).toBeVisible({ timeout: 10000 });
  await panel.close();
  // The sign-in step on iCIMS's login site: not a job page.
  await page.goto(atHome(pw).url, { waitUntil: "domcontentloaded" });
  panel = await panelFor(page);
  await expect(panel.getByText("Job Catcher").first()).toBeVisible({ timeout: 10000 });
  await panel.waitForTimeout(2500);
  await expect(panel.getByTestId("which-job")).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

/** Workday's Save and Continue, as it is live: the next step drawn in place (same address). */
async function nextStepInPlace(page, saved) {
  await page.evaluate((h) => {
    const doc = new DOMParser().parseFromString(h, "text/html");
    document.body.innerHTML = doc.body.innerHTML;
  }, saved.frames[0].html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, ""));
}

for (const [name, info, experience] of [
  ["NVIDIA", "1213-023526", "1213-023603"],
  ["Intel", "1213-023827", "1213-023905"],
]) {
  test(`B4: Super autofill starts on ${name}'s My Experience by itself after a press on My Information`, async () => {
    const a = recording(info);
    const b = recording(experience);
    test.skip(!a || !b, `The tester's ${name} Workday pages aren't in test/real-private/.`);
    await ext.worker.evaluate(async () => chrome.storage.sync.set({ je_super: true }));
    const undo = await serveAll(atHome(a));
    const page = await ext.context.newPage();
    await page.goto(atHome(a).url, { waitUntil: "domcontentloaded" });
    expect((await ext.autofill(page)).ok).toBe(true);
    const tabId = await ext.tabIdOf(page);
    const before = (await ext.bg({ type: "getFillSession", tabId }))?.presence?.status?.at || 0;
    await nextStepInPlace(page, atHome(b));
    // A fill of its own starts (not a press): the panel's line says it's
    // filling. (Workday's section rows need the live site to finish.)
    await expect
      .poll(async () => {
        const st = (await ext.bg({ type: "getFillSession", tabId }))?.presence?.status;
        return st && st.at > before && st.phase !== "problem" ? "started" : JSON.stringify(st);
      }, { timeout: 15000 })
      .toBe("started");
    await page.close();
    await undo();
  });
}

test("B4: Peraton's EEO step, only-you questions: the panel says Super autofill ran and what's left", async () => {
  const step1 = recording("1213-025003");
  const eeo = recording("1213-025049");
  test.skip(!step1 || !eeo, "The tester's Peraton pages aren't in test/real-private/.");
  await ext.worker.evaluate(async () => chrome.storage.sync.set({ je_super: true }));
  const undo = await serveAll(atHome(step1), atHome(eeo));
  const page = await ext.context.newPage();
  await page.goto(atHome(step1).url, { waitUntil: "domcontentloaded" });
  expect((await ext.autofill(page)).ok).toBe(true);
  const panel = await panelFor(page);
  // Update Profile: the next step loads (a new page at /eeo).
  await page.goto(atHome(eeo).url, { waitUntil: "domcontentloaded" });
  const tabId = await ext.tabIdOf(page);
  await expect.poll(async () => (await ext.bg({ type: "getFillSession", tabId }))?.presence?.status?.phase || "", { timeout: 20000 }).toBe("done");
  const line = panel.getByTestId("fill-status");
  await expect(line).toContainText("Super autofill ran", { timeout: 10000 });
  await expect(line).toContainText("only you can answer");
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("B4 review: on Intel's My Experience (all résumé sections), deleting or adding a row never starts another fill by itself", async () => {
  test.setTimeout(150_000);
  const a = recording("1213-023827");
  const b = recording("1213-023905");
  test.skip(!a || !b, "The tester's Intel Workday pages aren't in test/real-private/.");
  await ext.worker.evaluate(async () => chrome.storage.sync.set({ je_super: true }));
  const undo = await serveAll(atHome(a));
  const page = await ext.context.newPage();
  await page.goto(atHome(a).url, { waitUntil: "domcontentloaded" });
  expect((await ext.autofill(page)).ok).toBe(true);
  const tabId = await ext.tabIdOf(page);
  const status = async () => (await ext.bg({ type: "getFillSession", tabId }))?.presence?.status || null;
  const pressed = (await status())?.at || 0;
  await nextStepInPlace(page, atHome(b));
  // Its own fill runs once and ends.
  await expect.poll(async () => { const st = await status(); return st && st.at > pressed ? st.phase : ""; }, { timeout: 120_000 }).toBe("done");
  const after = (await status()).at;
  // Delete the second job's row, then add one (as Workday's Delete / Add do).
  const rows = (change) =>
    page.evaluate((c) => {
      const all = [...document.querySelectorAll('[role="group"]')].filter((g) => g.querySelectorAll('[data-automation-id="formField-jobTitle"]').length === 1);
      if (c === "delete") all[1].remove();
      else all.at(-1).after(all.at(-1).cloneNode(true));
    }, change);
  for (const change of ["delete", "add"]) {
    await rows(change);
    await page.waitForTimeout(6000);
    const now = await status();
    expect(now?.at ?? 0, `${change}: ${JSON.stringify(now)}`).toBeLessThanOrEqual(after);
  }
  await page.close();
  await undo();
});
