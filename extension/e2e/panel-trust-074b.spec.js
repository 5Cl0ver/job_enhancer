// 074 B "panel you can trust", in real Chromium with the real panel, on the
// 0.77.0 tester's own saved pages (Grok, 2026-12-11: test/real-private/,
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

/** Serve these saved pages (all at once, one handler: a tab can go from one to the next). */
const serveAll = (...saved) => servePage(ext.context, { frames: saved.flatMap((s) => s.frames) }, api.url);

async function panelFor(page, height = 1400) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 400, height });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return panel;
}

const TRAVEL = "There is overnight travel necessary for this role. What percentage of time are you willing to travel?";

test("1: What the AI saw is for THIS page: Canon's travel question is gone once the tab moves on to Peraton", async () => {
  const canon = recording("1212-064737");
  const peraton = recording("1212-065830");
  test.skip(!canon || !peraton, "The tester's Canon and Peraton iCIMS pages aren't in test/real-private/.");
  api.state.smartBoost = true;
  api.state.aiFill = { [TRAVEL]: { labels: ["up to 25%"], sure: false } };
  api.state.bundleVersion++;
  const a = atHome(canon);
  const b = atHome(peraton);
  const undo = await serveAll(a, b);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  // The Canon question frame is what fills (iCIMS draws the form in a frame).
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect.poll(() => api.calls("/v1/answers/fill-assist").length, { timeout: 15000 }).toBe(1);
  const tabId = await ext.tabIdOf(page);
  const seenNow = () => ext.worker.evaluate(async (k) => (await chrome.storage.session.get(k))[k] || null, `je_ai_seen:${tabId}`);
  await expect.poll(async () => (await seenNow())?.questions?.[0]?.text, { timeout: 8000 }).toBe(TRAVEL);
  // On Canon's page, the panel shows it.
  const panel = await panelFor(page);
  await expect(panel.getByTestId("ai-seen-link")).toBeVisible({ timeout: 8000 });
  // The same tab goes on to another company's application.
  await page.goto(b.url, { waitUntil: "domcontentloaded" });
  await expect.poll(seenNow, { timeout: 8000 }).toBeNull();
  await panel.waitForTimeout(1500);
  await expect(panel.getByTestId("ai-seen-link")).toHaveCount(0);
  await expect(panel.locator("body")).not.toContainText("overnight travel");
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("2: Smart boost on: the cards never say 'Turn on Smart boost' (the app's retired suggestions always answer 'off')", async () => {
  const canon = recording("1212-064631");
  test.skip(!canon, "The tester's Canon Candidate Questions page isn't in test/real-private/.");
  api.state.smartBoost = true;
  api.state.bundleVersion++;
  // What the real app answers since 071 C, whatever the switch.
  api.override("/v1/answers/suggest", { status: 200, body: { available: false, reason: "off", suggestions: [] } });
  const a = atHome(canon);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const panel = await panelFor(page);
  await expect(panel.getByTestId("quick-cards")).toBeVisible({ timeout: 10000 });
  await expect.poll(() => api.calls("/v1/answers/suggest").length, { timeout: 10000 }).toBeGreaterThan(0);
  await panel.waitForTimeout(800);
  await expect(panel.getByTestId("quick-boost-off")).toHaveCount(0);
  await expect(panel.getByText("Turn on Smart boost")).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("2: Smart boost off: the cards still offer to turn it on", async () => {
  const canon = recording("1212-064631");
  test.skip(!canon, "The tester's Canon Candidate Questions page isn't in test/real-private/.");
  api.state.smartBoost = false;
  api.state.bundleVersion++;
  const a = atHome(canon);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const panel = await panelFor(page);
  await expect(panel.getByTestId("quick-boost-off")).toBeVisible({ timeout: 10000 });
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("4: Lever (saved page): saved from the panel, then the page reloaded: 'Update this job from the page', never the old 'Save this job' card", async () => {
  const lever = recording("1212-070527");
  test.skip(!lever, "The tester's Lever application page isn't in test/real-private/.");
  const a = atHome(lever);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: "Not saved yet? Save this job" }).click({ timeout: 10000 });
  await expect(panel.getByText(/^Saved: Help Desk Support Technician at Redhorse Corporation/)).toBeVisible({ timeout: 10000 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(panel.getByRole("button", { name: "Update this job from the page" })).toBeVisible({ timeout: 10000 });
  await expect(panel.getByText(/^Saved: /)).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Save this job", exact: true })).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

/** The tab's "This box" record, as the panel reads it. */
async function focusOf(page) {
  const tabId = await ext.tabIdOf(page);
  return (await ext.bg({ type: "getFillSession", tabId }))?.focus || null;
}

/** Workday's Save and Continue, as it is live: the next step drawn in place (same address). */
async function nextStepInPlace(page, saved) {
  const html = saved.frames[0].html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, "");
  await page.evaluate((h) => {
    const doc = new DOMParser().parseFromString(h, "text/html");
    document.body.innerHTML = doc.body.innerHTML;
  }, html);
}

test("5: Workday (saved pages): 'This box: Type to Add Skills' goes when the next step is drawn in place", async () => {
  const experience = recording("1212-062017");
  const questions = recording("1212-062116");
  test.skip(!experience || !questions, "The tester's Intel Workday pages aren't in test/real-private/.");
  const a = atHome(experience);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const skills = page.getByRole("textbox", { name: /skills/i }).first();
  await skills.click();
  await expect.poll(async () => (await focusOf(page))?.field?.label || "", { timeout: 8000 }).toMatch(/Skills/i);
  const panel = await panelFor(page);
  await expect(panel.getByTestId("focus-card")).toBeVisible({ timeout: 8000 });
  // Save and Continue: Workday draws Application Questions in place.
  await nextStepInPlace(page, atHome(questions));
  await expect.poll(() => focusOf(page), { timeout: 8000 }).toBeNull();
  await expect(panel.getByTestId("focus-card")).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("5: a box with no question of its own is named on the 'This box' card, never 'This box / This box'", async () => {
  const myInfo = recording("1212-062742");
  test.skip(!myInfo, "The tester's NVIDIA My Information page isn't in test/real-private/.");
  const a = atHome(myInfo);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  // The phone box with its label taken off (Workday draws some boxes with only an aria-label).
  await page.evaluate(() => {
    document.querySelector('label[for="phoneNumber--phoneNumber"]')?.remove();
    document.getElementById("phoneNumber--phoneNumber").setAttribute("aria-label", "Phone Number");
  });
  await page.locator('[id="phoneNumber--phoneNumber"]').click();
  await expect.poll(async () => (await focusOf(page))?.field?.label ?? null, { timeout: 8000 }).toBe("Phone Number");
  await page.close();
  await undo();
});

const answerFor = (key) => api.state.answers.find((a) => a.question_key === key)?.answer;

test("3: Canon (saved page): two cards answered: both keep their Undo past a few seconds, and the first one's Undo puts back its box AND its kept answer", async () => {
  const canon = recording("1212-064631");
  test.skip(!canon, "The tester's Canon Candidate Questions page isn't in test/real-private/.");
  const a = atHome(canon);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const panel = await panelFor(page);
  const card = panel.getByTestId("quick-card");
  await expect(card).toContainText("close personal relationship", { timeout: 10000 });
  await card.getByRole("group").getByRole("button", { name: /^No/ }).click();
  let q7 = null;
  for (const f of page.frames()) if (await f.locator("#Q7").count()) q7 = f.locator("#Q7");
  expect(q7).toBeTruthy();
  await expect.poll(async () => (await q7.evaluate((el) => el.options[el.selectedIndex]?.text || "")).trim(), { timeout: 8000 }).toBe("No");
  // The next card is answered too.
  await expect(card).toContainText("non-competition", { timeout: 8000 });
  await card.getByRole("group").getByRole("button", { name: /^No/ }).click();
  // Seconds later (a refill, the next card): both still have their Undo.
  await panel.waitForTimeout(8000);
  await expect(panel.getByTestId("quick-undo-go")).toHaveCount(2);
  const keyOf = () => api.state.answers.find((x) => /close personal relationship/.test(x.question_text))?.question_key;
  await expect.poll(keyOf, { timeout: 8000 }).toBeTruthy();
  const key = keyOf();
  expect(answerFor(key)).toBe("No");
  // The first answer's Undo (the older row): its box as it was, its kept answer gone.
  await panel.getByRole("button", { name: /^Undo Do you have a close personal relationship/ }).click();
  await expect(panel.getByTestId("quick-undo").filter({ hasText: "Undone" })).toHaveCount(1, { timeout: 8000 });
  await expect.poll(async () => (await q7.evaluate((el) => el.value || "")).trim(), { timeout: 8000 }).toBe("");
  await expect.poll(() => answerFor(key) ?? null, { timeout: 8000 }).toBeNull();
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("3 (review): an Undo is refused for another account, and a profile changed since is left as it is", async () => {
  const page = await ext.context.newPage();
  await page.goto("about:blank");
  // A answered; now B is signed in on this browser.
  api.state.answers = [{ question_key: "which shift would you prefer", question_text: "Which shift would you prefer?", answer: "Nights" }];
  await ext.worker.evaluate(() => chrome.storage.local.set({ je_email: "someone.else@example.com" }));
  const refused = await ext.bg({ type: "undoSavedAnswer", tabId: 1, question_key: "which shift would you prefer", account: "wren@example.com" });
  expect(refused).toMatchObject({ ok: false, reason: "account" });
  const before = api.state.profile.desired_salary;
  const refusedProfile = await ext.bg({ type: "undoProfileAnswer", tabId: 1, key: "desired_salary", previous: null, answered: before, account: "wren@example.com" });
  expect(refusedProfile).toMatchObject({ ok: false, reason: "account" });
  expect(api.calls("/v1/users/me/application-profile").filter((c) => c.method === "PUT")).toHaveLength(0);
  expect(api.state.answers).toHaveLength(1);
  await ext.seedSignedIn();
  // The same account: a profile value changed since (in the app) is left as it is.
  api.state.profile = { ...api.state.profile, desired_salary: 80000 };
  const changed = await ext.bg({ type: "undoProfileAnswer", tabId: 1, key: "desired_salary", previous: null, answered: 75000, account: "wren@example.com" });
  expect(changed).toMatchObject({ ok: true, changed: true });
  expect(api.state.profile.desired_salary).toBe(80000);
  // Still what this answer put there: put back.
  const back = await ext.bg({ type: "undoProfileAnswer", tabId: 1, key: "desired_salary", previous: null, answered: 80000, account: "wren@example.com" });
  expect(back).toMatchObject({ ok: true });
  expect(api.state.profile.desired_salary).toBeNull();
  await page.close();
});
