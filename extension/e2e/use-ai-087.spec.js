// 087 US8, "Use AI" on any question, on the Headless UI page (its real
// markup, test/fixtures/headlessui-085.html). A fill leaves "Which shift do
// you prefer?" for the user (no kept answer); the panel's "Use AI" asks the
// app for the job this fill was for, shows the AI's pick, and only "Use it"
// clicks the page's own radio. The privacy agreement never gets the button.
// Real Chromium, the real panel, the fake server. Invented applicant only.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";
import { openList } from "./support/panel.js";

let api;
let lab;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url });
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

const PAGE = "/fixtures/headlessui-085.html";
const SHIFT = "Which shift do you prefer?";

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.smartBoost = true;
  api.state.essayOn = true;
  // Drawn radios are read with the matcher on (085 B1); no answer matched, so the shift is left.
  api.state.matcher = { mode: "on", ai: "off" };
  api.state.resolve = (b) => ({ matches: b.questions.map((q) => ({ id: q.id, field_key: null, layer: null, score: 0, decision: "fallback", transform: null, runner_up: null, ai: null, answer: null })), ai: "off" });
  api.state.answers = [];
  api.state.aiAnswer = { status: "ok", pick: "Night shift", text: "", flags: [], used: { job_title: "Night Dock Lead", company: "Fernwick Freight", resume_name: "dock-cv.pdf" } };
  api.state.jobs = [
    { id: "s-fern", job_listing_id: "l-fern", title: "Night Dock Lead", company: "Fernwick Freight", location: "Remote", url: lab.url(PAGE), applied_at: null },
  ];
  api.state.jobsVersion++;
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_answer_queue", "je_saved_cache"]));
});

async function panelFor(page) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return panel;
}

test("Use AI: the pick is shown, nothing goes in until Use it; never on the agreement", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url(PAGE));
  expect((await ext.autofill(page)).ok).toBe(true);
  await page.waitForTimeout(600);
  await expect(page.locator("#headlessui-radio-r4")).toHaveAttribute("aria-checked", "false");
  expect(api.calls("/v1/answers/ai-answer")).toHaveLength(0);

  const panel = await panelFor(page);
  await openList(panel, /^Need you/);
  const row = panel.getByRole("listitem").filter({ hasText: SHIFT });
  await expect(row).toBeVisible({ timeout: 8000 });
  const agree = panel.getByRole("listitem").filter({ hasText: "privacy policy" });
  if (await agree.count()) await expect(agree.getByTestId("ai-ask")).toHaveCount(0);

  await row.getByTestId("ai-ask").click();
  await expect(row.getByTestId("ai-pick")).toHaveText("Night shift", { timeout: 8000 });
  const asked = api.calls("/v1/answers/ai-answer");
  expect(asked).toHaveLength(1);
  expect(asked[0].body).toEqual({ saved_job_id: "s-fern", question: SHIFT, options: ["Day shift", "Night shift"] });
  // Still nothing on the page.
  await expect(page.locator("#headlessui-radio-r4")).toHaveAttribute("aria-checked", "false");

  await row.getByRole("button", { name: "Use it" }).click();
  await expect(page.locator("#headlessui-radio-r4")).toHaveAttribute("aria-checked", "true", { timeout: 10000 });
  await expect(page.locator("#headlessui-radio-r2")).toHaveAttribute("aria-checked", "false");
  await Promise.all([page.close(), panel.close()]);
});

test("switched off: no Use AI and nothing asked", async () => {
  api.state.essayOn = false;
  const page = await ext.context.newPage();
  await page.goto(lab.url(PAGE));
  expect((await ext.autofill(page)).ok).toBe(true);
  const panel = await panelFor(page);
  await openList(panel, /^Need you/);
  await expect(panel.getByRole("listitem").filter({ hasText: SHIFT })).toBeVisible({ timeout: 8000 });
  await expect(panel.getByTestId("ai-ask")).toHaveCount(0);
  expect(api.calls("/v1/answers/ai-answer")).toHaveLength(0);
  await Promise.all([page.close(), panel.close()]);
});
