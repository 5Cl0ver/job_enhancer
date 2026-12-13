// 079 C "fill and panel leftovers", in real Chromium with the real panel, on
// the 0.78.0 tester's own saved pages (Grok, 2026-12-12: test/real-private/,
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

async function focusOf(page) {
  const tabId = await ext.tabIdOf(page);
  return (await ext.bg({ type: "getFillSession", tabId }))?.focus || null;
}

test("C5: a fill moving through the boxes never makes a 'This box' card (NVIDIA My Information)", async () => {
  const myInfo = recording("1212-191935");
  test.skip(!myInfo, "The tester's NVIDIA My Information page isn't in test/real-private/.");
  const a = atHome(myInfo);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  // Emptied, so the fill writes them (and moves into each one as it does).
  await page.evaluate(() => {
    for (const id of ["name--legalName--firstName", "name--legalName--lastName", "addressSection--addressLine1", "addressSection--city", "addressSection--postalCode"]) {
      const el = document.getElementById(id);
      if (el) el.value = "";
    }
  });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  // Give a late card every chance to arrive.
  await page.waitForTimeout(1500);
  expect(await focusOf(page)).toBeNull();
  await page.close();
  await undo();
});

test("C5: 'This box: Login – Not known yet' goes once Use mine fills the Login (Canon step 1)", async () => {
  const step1 = recording("1212-205827");
  test.skip(!step1, "The tester's Canon step 1 page isn't in test/real-private/.");
  const a = atHome(step1);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const form = () => page.frames().find((f) => f !== page.mainFrame() && f.url().includes("/candidate")) || page.mainFrame();
  await expect.poll(async () => form().locator('[id="PersonProfileFields.Login"]').count(), { timeout: 10000 }).toBe(1);
  // As the tester's page held them: another address in Email AND Login (not the résumé's here).
  await form().evaluate(() => {
    document.getElementById("PersonProfileFields.Email").value = "old.address@example.net";
    document.getElementById("PersonProfileFields.Login").value = "old.address@example.net";
  });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const panel = await panelFor(page);
  const login = form().locator('[id="PersonProfileFields.Login"]');
  await login.click();
  await expect.poll(async () => (await focusOf(page))?.field?.label || "", { timeout: 8000 }).toMatch(/^Login/);
  await expect(panel.getByTestId("focus-card")).toContainText("Not known yet", { timeout: 8000 });
  await panel.getByRole("button", { name: "Use mine" }).first().click();
  await expect(login).not.toHaveValue("old.address@example.net");
  await expect.poll(() => focusOf(page), { timeout: 8000 }).toBeNull();
  await expect(panel.getByTestId("focus-card")).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("C5: a box the user typed in keeps its 'This box' card when Autofill is pressed again (review)", async () => {
  const step1 = recording("1212-205827");
  test.skip(!step1, "The tester's Canon step 1 page isn't in test/real-private/.");
  const a = atHome(step1);
  const undo = await serveAll(a);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const form = () => page.frames().find((f) => f !== page.mainFrame() && f.url().includes("/candidate")) || page.mainFrame();
  await expect.poll(async () => form().locator('[id="PersonProfileFields.Login"]').count(), { timeout: 10000 }).toBe(1);
  expect((await ext.autofill(page)).ok).toBe(true);
  const panel = await panelFor(page);
  const login = form().locator('[id="PersonProfileFields.Login"]');
  await login.click();
  await expect.poll(async () => (await focusOf(page))?.field?.label || "", { timeout: 8000 }).toMatch(/^Login/);
  await login.pressSequentially("wren-own-login");
  // Autofill pressed again (from the panel): the user's own typing is never "Job Catcher filled it".
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect(login).toHaveValue(/wren-own-login/);
  await page.waitForTimeout(1500);
  expect((await focusOf(page))?.field?.label || "").toMatch(/^Login/);
  await expect(panel.getByTestId("focus-card")).toBeVisible();
  await Promise.all([page.close(), panel.close()]);
  await undo();
});
