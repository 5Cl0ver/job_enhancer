// 071 C: one sealed AI pass per page. With Smart boost off nothing is sent
// and what the rules left stays for the user. With it on, ONE request goes
// with the page's open questions only — never a veteran or gender list,
// never the user's earlier answers, never the site — and a sure answer is
// filled and marked "AI guess — check"; where the rules had a near answer
// and the AI reads it differently, NOTHING is written (a wrong fill is worse
// than an empty box): the card shows both; an unsure answer fills nothing. Real Chromium, the real panel, the lab, the
// fake server. Invented applicant only.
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

const ASSIST = "/v1/answers/fill-assist";
const FORKLIFT = "Do you have a forklift certificate?";
const WEEKENDS = "Are you able to work weekends?";
const TOOLS = "Which inventory tool do you use most?";
const KEPT = [{ question_key: "are you able to work weekends regularly", question_text: "Are you able to work weekends regularly?", answer: "Yes", options: ["Yes", "No"] }];

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = KEPT.map((a) => ({ ...a }));
  api.state.taught = [];
  api.state.promoted = true;
  api.state.aiFill = {
    [FORKLIFT]: { labels: ["Yes"], sure: true, evidence: "Certified forklift operator" },
    [WEEKENDS]: { labels: ["No"], sure: true, evidence: "Weekdays only" },
    [TOOLS]: { labels: ["SAP"], sure: false },
  };
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_answer_queue"]));
});

async function open() {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/ai-pass-071c.html"));
  return page;
}

async function panelFor(page) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return panel;
}

test("Smart boost off: no request at all, and what the rules left stays for you", async () => {
  api.state.smartBoost = false;
  const page = await open();
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);
  await expect(page.locator("#first")).toHaveValue(PERSON.profile.first_name);
  await page.waitForTimeout(600);
  expect(api.calls(ASSIST)).toHaveLength(0);
  for (const id of ["#forklift", "#weekends", "#tools", "#vet", "#sex"]) await expect(page.locator(id)).toHaveValue("");
  const panel = await panelFor(page);
  await openList(panel, /^Need you/);
  await expect(panel.getByRole("listitem").filter({ hasText: FORKLIFT })).toBeVisible({ timeout: 8000 });
  await Promise.all([page.close(), panel.close()]);
});

test("Smart boost on: one sealed request; a sure answer filled and marked to check; a disagreement fills nothing", async () => {
  api.state.smartBoost = true;
  const page = await open();
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);
  await expect(page.locator("#forklift")).toHaveValue("Yes", { timeout: 15000 });
  // The near wording said Yes, the AI read No: nothing written, both on the card.
  // Unsure: nothing written. Personal lists: never touched.
  for (const id of ["#weekends", "#tools", "#vet", "#sex"]) await expect(page.locator(id)).toHaveValue("");
  const calls = api.calls(ASSIST);
  expect(calls).toHaveLength(1);
  const body = calls[0].body;
  const sent = JSON.stringify(body);
  expect(body.questions.map((q) => q.text).sort()).toEqual([FORKLIFT, TOOLS, WEEKENDS].sort());
  for (const q of body.questions) {
    expect(q.id).toMatch(/^q\d+$/);
    for (const o of q.options) expect(o.id).toMatch(/^o\d+$/);
  }
  // Never a personal question, the user's earlier question or answer, the site, a page id.
  for (const never of ["Veteran", "Male", "regularly", "127.0.0.1", "localhost", "\"forklift\"", "\"weekends\"", PERSON.profile.first_name]) expect(sent).not.toContain(never);
  // The posting's own words (its job data), as no saved job is linked.
  expect(body.posting_text).toContain("Requires a forklift certificate.");
  expect(Object.keys(body).sort()).toEqual(["ats", "posting_text", "questions", "resume_id", "saved_job_id", "v"]);
  const panel = await panelFor(page);
  // Filled by the AI: listed apart, to look over ("AI · check").
  await expect(panel.getByText(/Smart boost answered/)).toBeVisible({ timeout: 8000 });
  await expect(panel.getByRole("listitem").filter({ hasText: FORKLIFT })).toContainText("AI", { timeout: 8000 });
  await openList(panel, /^Need you/);
  await expect(panel.getByRole("listitem").filter({ hasText: WEEKENDS })).toBeVisible({ timeout: 8000 });
  // What the AI saw is kept for the tab's panel.
  const tabId = await ext.tabIdOf(page);
  const seen = await ext.worker.evaluate(async (k) => (await chrome.storage.session.get(k))[k], `je_ai_seen:${tabId}`);
  expect(seen.questions).toHaveLength(3);
  await Promise.all([page.close(), panel.close()]);
});

const FORKLIFT_KEY = "do you have a forklift certificate";
const answerFor = (key) => api.state.answers.find((a) => a.question_key === key)?.answer;

/** Skip along the deck until the card for this question is the one on show. */
async function cardFor(panel, question) {
  const card = panel.getByTestId("quick-card");
  for (let i = 0; i < 8; i++) {
    if ((await card.textContent())?.includes(question)) return card;
    await panel.getByTestId("quick-skip").click();
  }
  throw new Error(`no card for ${question}`);
}

test("the AI's cards (C-2): its guess chip on an unsure card, Keep makes an AI fill the user's own, and What the AI saw", async () => {
  api.state.smartBoost = true;
  const page = await open();
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#forklift")).toHaveValue("Yes", { timeout: 15000 });
  // Filled by the AI and left alone: never learned as the user's.
  await page.waitForTimeout(600);
  expect(answerFor(FORKLIFT_KEY)).toBeUndefined();
  const panel = await panelFor(page);
  await expect(panel.getByTestId("quick-cards")).toBeVisible({ timeout: 8000 });
  // The unsure answer: a card with the AI's pick marked, nothing written.
  const tools = await cardFor(panel, TOOLS);
  await expect(tools.getByTestId("quick-ai-chip")).toBeVisible();
  await expect(tools.locator('[data-ai="true"]')).toContainText("SAP");
  await expect(page.locator("#tools")).toHaveValue("");
  // The sure one the AI filled: "AI's guess · check it", and Keep makes it the user's.
  const fork = await cardFor(panel, FORKLIFT);
  await expect(panel.getByTestId("quick-cards")).toContainText("AI's guess · check it");
  await fork.getByTestId("quick-keep").click();
  await expect.poll(() => answerFor(FORKLIFT_KEY), { timeout: 8000 }).toBe("Yes");
  // What the AI saw: the questions it was sent, never the personal ones.
  await panel.getByTestId("ai-seen-link").click();
  const sheet = panel.getByTestId("ai-seen");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId("ai-seen-questions")).toContainText(FORKLIFT);
  await expect(sheet.getByTestId("ai-seen-questions")).not.toContainText("Veteran");
  await Promise.all([page.close(), panel.close()]);
});
