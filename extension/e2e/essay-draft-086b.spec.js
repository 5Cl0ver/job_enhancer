// 086 B, "Write it for me", on a real recorded Greenhouse essay page (Figma,
// stripped: test/fixtures/greenhouse-essay-086b.html). A fill leaves the
// essay boxes for the user (never filled by itself); the panel's "Write a
// draft" asks the app for the job this fill was for, shows the draft to
// edit with where it came from, and only "Use it" puts it in the box. The
// pay box never gets the button. Real Chromium, the real panel, the fake
// server. Invented applicant only.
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

const PAGE = "/fixtures/greenhouse-essay-086b.html";
const WHY = "Why do you want to join Figma?";
const DRAFT = "I have spent three years helping people get unstuck with design tools, and I want to do that for Figma's customers. [add your example]";

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.smartBoost = true;
  api.state.essayOn = true;
  api.state.essayDraft = {
    status: "ok",
    draft: DRAFT,
    flags: ["three years"],
    used: { job_title: "Customer Support Specialist", company: "Figma", resume_name: "support-cv.pdf" },
  };
  api.state.jobs = [
    { id: "s-figma", job_listing_id: "l-figma", title: "Customer Support Specialist", company: "Figma", location: "Remote", url: lab.url(PAGE), applied_at: null },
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

test("Write a draft for this job; nothing goes in until Use it; never on the pay box", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url(PAGE));
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);
  // The essay is left for the user: never filled by a fill.
  await page.waitForTimeout(600);
  await expect(page.locator("#question_20895265004")).toHaveValue("");
  expect(api.calls("/v1/answers/essay-draft")).toHaveLength(0);

  const panel = await panelFor(page);
  await openList(panel, /^Need you/);
  const row = panel.getByRole("listitem").filter({ hasText: WHY });
  await expect(row).toBeVisible({ timeout: 8000 });
  // The pay box: listed, no draft button.
  const pay = panel.getByRole("listitem").filter({ hasText: "salary expectations" });
  await expect(pay).toBeVisible();
  await expect(pay.getByTestId("essay-write")).toHaveCount(0);

  await row.getByTestId("essay-write").click();
  await expect(row.getByRole("textbox", { name: `Draft for ${WHY}` })).toHaveValue(DRAFT, { timeout: 8000 });
  await expect(row.getByTestId("essay-from")).toHaveText("From: Customer Support Specialist at Figma posting + support-cv.pdf");
  await expect(row.getByTestId("essay-flags")).toContainText("three years");
  const asked = api.calls("/v1/answers/essay-draft");
  expect(asked).toHaveLength(1);
  // For the job this fill was for, and nothing else about the user.
  expect(asked[0].body).toEqual({ saved_job_id: "s-figma", question: WHY, box_limit_chars: 1500 });
  // Still nothing in the box.
  await expect(page.locator("#question_20895265004")).toHaveValue("");

  await row.getByRole("button", { name: "Use it" }).click();
  await expect(page.locator("#question_20895265004")).toHaveValue(DRAFT, { timeout: 10000 });
  await expect.poll(() => api.calls("/v1/answers/essay-used").map((c) => c.body)).toEqual([
    { saved_job_id: "s-figma", question: WHY, text: DRAFT, edited: false },
  ]);
  await Promise.all([page.close(), panel.close()]);
});

test("switched off: no button and nothing asked", async () => {
  api.state.essayOn = false;
  const page = await ext.context.newPage();
  await page.goto(lab.url(PAGE));
  expect((await ext.autofill(page)).ok).toBe(true);
  // The background asks the switch once; a fresh worker state isn't needed: off reads as off.
  const panel = await panelFor(page);
  await openList(panel, /^Need you/);
  await expect(panel.getByRole("listitem").filter({ hasText: WHY })).toBeVisible({ timeout: 8000 });
  await expect(panel.getByTestId("essay-write")).toHaveCount(0);
  expect(api.calls("/v1/answers/essay-draft")).toHaveLength(0);
  await Promise.all([page.close(), panel.close()]);
});
