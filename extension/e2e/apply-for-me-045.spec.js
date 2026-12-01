// Apply for me (spec 045) in a real Chromium: a run the APP drives (no AI).
// On the lab's invented three-step application, Job Catcher fills each step
// by itself (never a press), sends each step's sheet to the app, waits while
// a required box needs the user, puts in the user's answer from the app,
// never presses Next or Submit itself, keeps Submit locked until the final
// OK, and reports the thank-you page. Another job's application in the same
// tab is never filled. Against the fake server (support/fake-api.js).
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";

let api;
let lab;
let ext;

const stepUrl = (job, n) => lab.url(`/lab/apply-steps-045.html?job=${job}&step=${n}`);

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url });
  api.state.resumes = { "resume-run": { filename: "Wren_Tidewell.pdf", bytes: Buffer.from("%PDF-1.4\n% made for this job\n") } };
  api.state.coverLetters = { "cl-run": { filename: "Cover letter.pdf", text: "Dear Hiring Team, I repair lab equipment." } };
  api.state.jobs = [
    { id: "saved-a", job_listing_id: "listing-a", title: "Field Service Technician", company: "Tidewell Labs", url: stepUrl(4711, 1), applied_at: null },
    { id: "saved-b", job_listing_id: "listing-b", title: "Bench Technician", company: "Tidewell Labs", url: stepUrl(5822, 1), applied_at: null },
  ];
  api.state.jobsVersion++;
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

test.beforeEach(() => {
  api.reset();
  api.clearCalls();
  api.state.applyRun = { run_id: null };
});

const appRun = (id, more = {}) => ({
  run_id: id,
  driver: "app",
  status: "filling",
  saved_job_id: "saved-a",
  guard: true,
  watch: false,
  hosts: [new URL(lab.url("/")).hostname],
  resume_id: "resume-run",
  cover_letter_id: "cl-run",
  live: false,
  requests: [],
  ...more,
  // `step`: the app's key for the step last reported (this lab's first step).
  drive: { fill: true, step: "s1", go_on: null, fixes: [], final_ok: false, ...(more.drive || {}) },
});
const reports = (id) => api.calls(`/v1/apply/runs/${id}/step-report`).map((c) => c.body);
const events = (id, kind) => api.calls(`/v1/apply/runs/${id}/event`).filter((c) => c.body?.kind === kind);
const box = (report, q) => report?.boxes?.find((b) => b.q === q);

test("an app run: every step fills by itself, each step goes to the app, Submit waits for the final OK", async () => {
  test.setTimeout(180_000);
  // The files aren't OK'd yet: nothing fills.
  api.state.applyRun = appRun("r1", { status: "prepare", drive: { fill: false, go_on: null, fixes: [], final_ok: false } });
  const page = await ext.context.newPage();
  await page.goto(stepUrl(4711, 1));
  await page.bringToFront();
  await expect.poll(async () => (await ext.bg({ type: "getAppRun", tabId: await ext.tabIdOf(page) }))?.run?.text, { timeout: 15_000 }).toMatch(/OK the files/);
  await page.waitForTimeout(2000);
  expect(await page.inputValue("#first")).toBe("");
  expect(reports("r1")).toHaveLength(0);

  // Files OK'd in the app: step 1 fills with no press, and goes to the app.
  api.state.applyRun = appRun("r1");
  await expect.poll(() => page.inputValue("#first"), { timeout: 30_000 }).toBe("Wren");
  await expect.poll(() => reports("r1").length, { timeout: 15_000 }).toBeGreaterThan(0);
  const one = reports("r1").at(-1);
  expect(one.url).toBe(stepUrl(4711, 1));
  expect(one.step).toBe("My Information");
  expect(one.final).toBe(false);
  expect(box(one, "First name")).toMatchObject({ a: "Wren", by: "job_catcher", from: "profile" });
  expect(box(one, "Email")).toMatchObject({ a: "wren@example.com", from: "profile" });
  // Nobody's profile answers it: required, empty, with the site's choices.
  expect(box(one, "How did you hear about us?")).toMatchObject({ a: "", required: true, options: ["Tidewell newsletter", "Harborview job fair"] });

  // The app: it needs you. The user answers in the app; the answer comes back as a fix.
  api.state.applyRun = appRun("r1", { status: "needs_you", drive: { fill: false, go_on: null, fixes: [], final_ok: false } });
  await expect.poll(async () => (await ext.bg({ type: "getAppRun", tabId: await ext.tabIdOf(page) }))?.run?.text, { timeout: 15_000 }).toMatch(/needs you/);
  const before = reports("r1").length;
  api.state.applyRun = appRun("r1", { drive: { fill: true, go_on: null, fixes: [{ id: "fx1", step: "s1", q: "How did you hear about us?", k: 1, to: "Harborview job fair" }], final_ok: false } });
  await expect.poll(() => page.inputValue("#heard"), { timeout: 15_000 }).toBe("Harborview job fair");
  await expect.poll(() => reports("r1").length, { timeout: 15_000 }).toBeGreaterThan(before);
  expect(box(reports("r1").at(-1), "How did you hear about us?")).toMatchObject({ a: "Harborview job fair", from: "you" });

  // Step 1 is done: the app says go on. Job Catcher never presses Next itself.
  api.state.applyRun = appRun("r1", { drive: { fill: true, go_on: { step: "s1", n: 1 }, fixes: [], final_ok: false } });
  await expect.poll(async () => (await ext.bg({ type: "getAppRun", tabId: await ext.tabIdOf(page) }))?.run?.text, { timeout: 15_000 }).toMatch(/Press Next/);
  await page.waitForTimeout(3000);
  expect(page.url()).toBe(stepUrl(4711, 1));

  // The user presses Next: step 2 fills by itself, the run's résumé and
  // letter each into its own box.
  const atTwo = reports("r1").length;
  await page.click("#next");
  await page.waitForURL(stepUrl(4711, 2));
  await expect.poll(() => page.evaluate(() => document.getElementById("resume").files[0]?.name || ""), { timeout: 30_000 }).toBe("Wren_Tidewell.pdf");
  await expect.poll(() => page.evaluate(() => document.getElementById("cover").files[0]?.name || ""), { timeout: 15_000 }).toBe("Cover letter.pdf");
  await expect.poll(() => reports("r1").filter((r) => r.url === stepUrl(4711, 2)).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const two = reports("r1").slice(atTwo).filter((r) => r.url === stepUrl(4711, 2)).at(-1);
  expect(two.step).toBe("Documents");
  expect(box(two, "Resume/CV")).toMatchObject({ a: "Wren_Tidewell.pdf", by: "job_catcher" });
  expect(box(two, "Cover Letter")).toMatchObject({ a: "Cover letter.pdf", by: "job_catcher" });
  expect(two.resume).toBe("attached");
  expect(two.cover_letter).toBe("attached");

  // Step 3: the last one, with the site's Submit on it.
  api.state.applyRun = appRun("r1", { drive: { fill: true, go_on: { step: "s2", n: 2 }, fixes: [], final_ok: false } });
  await page.click("#next");
  await page.waitForURL(stepUrl(4711, 3));
  await expect.poll(() => page.inputValue("#sign-email"), { timeout: 30_000 }).toBe("wren@example.com");
  await expect.poll(() => reports("r1").filter((r) => r.url === stepUrl(4711, 3)).length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(reports("r1").filter((r) => r.url === stepUrl(4711, 3)).at(-1).final).toBe(true);

  // The final check: Submit stays locked until the user's OK in the app.
  api.state.applyRun = appRun("r1", { status: "final_check", drive: { fill: false, go_on: { step: "s2", n: 2 }, fixes: [], final_ok: false } });
  await expect.poll(async () => (await ext.bg({ type: "getAppRun", tabId: await ext.tabIdOf(page) }))?.run?.text, { timeout: 15_000 }).toMatch(/waiting for your OK in Job Enhancer/);
  await expect.poll(async () => {
    await page.click("#submit");
    return events("r1", "blocked_submit").length;
  }, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(await page.textContent("#sent")).toBe("0");

  // OK'd: the user presses the site's Submit; the thank-you page is reported.
  api.state.applyRun = appRun("r1", { status: "submitting", guard: false, drive: { fill: false, go_on: { step: "s2", n: 2 }, fixes: [], final_ok: true } });
  await page.waitForTimeout(3500); // the page's next tick hears it
  await page.click("#submit");
  await expect.poll(() => page.textContent("#sent")).toBe("1");
  await expect.poll(() => events("r1", "confirmation_seen").length, { timeout: 15_000 }).toBe(1);
  expect(events("r1", "confirmation_seen")[0].body.words).toBe("Thank you for applying");
  await page.close();
});

test("another job's application in the run's tab is never filled by itself", async () => {
  test.setTimeout(90_000);
  api.state.applyRun = appRun("r2");
  const page = await ext.context.newPage();
  await page.goto(stepUrl(4711, 1));
  await page.bringToFront();
  await expect.poll(() => page.inputValue("#first"), { timeout: 30_000 }).toBe("Wren");
  await expect.poll(() => reports("r2").length, { timeout: 15_000 }).toBeGreaterThan(0);

  // A box the user changed on the page is theirs: a fix from the app never writes over it.
  await page.fill("#last", "Calloway-Reyes");
  await page.locator("#last").blur();
  api.state.applyRun = appRun("r2", { drive: { fixes: [{ id: "fx9", step: "s1", q: "Last name", k: 1, to: "Calloway" }] } });
  await page.waitForTimeout(5000);
  expect(await page.inputValue("#last")).toBe("Calloway-Reyes");
  api.state.applyRun = appRun("r2");

  // The same tab moves to another saved job's application.
  const sent = reports("r2").length;
  await page.goto(stepUrl(5822, 1));
  await page.waitForTimeout(6000);
  expect(await page.inputValue("#first")).toBe("");
  expect(reports("r2").length).toBe(sent);
  expect(reports("r2").some((r) => r.url.includes("job=5822"))).toBe(false);
  // The panel says the run is in another tab.
  expect((await ext.bg({ type: "getAppRun", tabId: await ext.tabIdOf(page) }))?.run?.text).toMatch(/another tab/);

  // Back on the run's application, then Stop from the panel: the run ends in
  // the app, and its next step no longer fills by itself.
  await page.goto(stepUrl(4711, 1));
  await expect.poll(async () => (await ext.bg({ type: "getAppRun", tabId: await ext.tabIdOf(page) }))?.run?.onTab, { timeout: 15_000 }).toBe(true);
  await ext.bg({ type: "stopAppRun", runId: "r2" });
  expect(api.calls("/v1/apply/runs/r2/stop")).toHaveLength(1);
  await page.click("#next");
  await page.waitForURL(stepUrl(4711, 2));
  await page.waitForTimeout(6000);
  expect(await page.evaluate(() => document.getElementById("resume").files.length)).toBe(0);
  expect(await page.inputValue("#linkedin")).toBe("");
  await page.close();
});
