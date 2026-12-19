// 086 A: answer once. On three question blocks copied from a recorded real
// Lever application (test/fixtures/answer-once-wealthfront-r2.html, every
// personal value taken out), the app (the fake server) says the Series 7
// question is the user's own earlier answer on site A (a sure fill) and the
// hours question is only close (a card). Real Chromium, the real panel.
// The request carries words and choices only; the filled row says where the
// answer came from; the card says "On <site> (<date>) you answered …" and
// "Use it" fills the box and tells the app it is the same question.
import { test, expect } from "@playwright/test";
import { startFakeApi, PERSON } from "./support/fake-api.js";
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

const ONCE = "/v1/answers/answer-once";
const VERDICT = "/v1/answers/answer-once/verdict";
const SITE_A = "jobs.alpha-hire.example";
const ZONE = "I am currently located on the West Coast (PST/PDT)";
const SERIES = "Do you currently have a Series 7 License?";
const HOURS = "Please select all that apply";

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.smartBoost = false; // only answer once here: no sealed AI pass
  api.state.answerOnce = {
    "Series 7": { decision: "fill", why: "sure", field_key: "custom.seriesaa", value: "Yes", from: { site: SITE_A, wording: "Do you hold a Series 7?", answered_at: "2026-12-02T10:00:00+00:00" } },
    [HOURS]: { decision: "card", why: "unsure", field_key: "custom.hoursaaa", value: ZONE, from: { site: SITE_A, wording: "Which hours can you work?", answered_at: "2026-12-02T10:00:00+00:00" } },
  };
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_answer_queue"]));
});

async function panelFor(page) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return panel;
}

test("a sure match fills with where it came from; a close one is a card, and Use it fills it as the user's", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/fixtures/answer-once-wealthfront-r2.html"));
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);
  // The Series 7 tick box: the user's own answer from site A.
  await expect(page.locator('input[type="checkbox"][value="Yes"]')).toBeChecked({ timeout: 15000 });
  // The hours: only a card, nothing written.
  await expect(page.locator(`input[type="radio"][value="${ZONE}"]`)).not.toBeChecked();
  // What went: words, kinds and choices only — never a value, a name or the site's address.
  const calls = api.calls(ONCE);
  expect(calls).toHaveLength(1);
  const sent = JSON.stringify(calls[0].body);
  for (const never of [PERSON.profile.first_name, PERSON.email, "127.0.0.1", "localhost"]) expect(sent).not.toContain(never);
  expect(calls[0].body.boxes.some((b) => b.question.includes("Series 7"))).toBe(true);

  const panel = await panelFor(page);
  await openList(panel, /^Filled/);
  await expect(panel.getByTestId("once-from").first()).toContainText(`Your answer on ${SITE_A} (Dec 2, 2026)`, { timeout: 8000 });
  // The quick card on show (and the row under Need you) carries the offer.
  const card = panel.getByTestId("quick-card").getByTestId("once-card");
  await expect(card).toContainText(`On ${SITE_A} (Dec 2, 2026) you answered "Which hours can you work?": ${ZONE}. Use it here?`, { timeout: 8000 });
  // 090 FR-302: the button carries the value ("Use '<value>'").
  await card.getByTestId("once-use").click();
  await expect(page.locator(`input[type="radio"][value="${ZONE}"]`)).toBeChecked({ timeout: 8000 });
  await expect.poll(() => api.calls(VERDICT).length, { timeout: 8000 }).toBe(1);
  expect(api.calls(VERDICT)[0].body).toMatchObject({ field_key: "custom.hoursaaa", verdict: "same", by: "you" });
  expect(JSON.stringify(api.calls(VERDICT)[0].body)).not.toContain(ZONE); // never a value
  await Promise.all([page.close(), panel.close()]);
});

// 087 PR 1: the AI's rows come from the second call, later, and only ever
// as cards: an AI "fill" (planted in the fake) is never written.
test("the AI's card arrives later on its own call, and an AI fill is never written", async () => {
  api.state.answerOnce = {
    "Series 7": { decision: "fill", why: "sure", source: "ai", field_key: "custom.seriesaa", value: "Yes", from: { site: SITE_A, wording: "Do you hold a Series 7?", answered_at: "2026-12-02T10:00:00+00:00" } },
    [HOURS]: { decision: "card", why: "ai", source: "ai", field_key: "custom.hoursaaa", value: ZONE, from: { site: SITE_A, wording: "Which hours can you work?", answered_at: "2026-12-02T10:00:00+00:00" } },
  };
  const page = await ext.context.newPage();
  await page.goto(lab.url("/fixtures/answer-once-wealthfront-r2.html"));
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);
  await expect.poll(() => api.calls(`${ONCE}/ai`).length, { timeout: 15000 }).toBe(1);
  expect(api.calls(ONCE)).toHaveLength(1);
  expect(JSON.stringify(api.calls(`${ONCE}/ai`)[0].body)).not.toContain(PERSON.email);
  const panel = await panelFor(page);
  await openList(panel, /^Need you/);
  const row = panel.getByRole("listitem").filter({ hasText: HOURS });
  await expect(row.getByTestId("once-card")).toContainText(`you answered "Which hours can you work?": ${ZONE}. Use it here?`, { timeout: 10000 });
  // The AI's "fill": never written, and no card for it either.
  await expect(panel.getByRole("listitem").filter({ hasText: SERIES }).getByTestId("once-card")).toHaveCount(0);
  await expect(page.locator('input[type="checkbox"][value="Yes"]')).not.toBeChecked();
  await Promise.all([page.close(), panel.close()]);
});

test("switched off: nothing filled or offered, the boxes stay the user's", async () => {
  api.state.answerOnce = null;
  const page = await ext.context.newPage();
  await page.goto(lab.url("/fixtures/answer-once-wealthfront-r2.html"));
  await ext.autofill(page);
  await page.waitForTimeout(800);
  await expect(page.locator('input[type="checkbox"][value="Yes"]')).not.toBeChecked();
  const panel = await panelFor(page);
  await openList(panel, /^Need you/);
  await expect(panel.getByRole("listitem").filter({ hasText: SERIES })).toBeVisible({ timeout: 8000 });
  await expect(panel.getByTestId("once-card")).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
});
