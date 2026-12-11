// 071 C-2: cards that answer and learn everything. Learning is always
// automatic: what the user answers is kept as they move on — "Next →"
// included, and a one-page application's next step with no Next pressed —
// and kept on this browser when signed out (it survives a restart and fills
// the next page). A card's Undo puts the older kept answer back, never
// deletes it. Real Chromium, the real panel, the lab, the fake server.
// Invented applicant only.
import { test, expect } from "@playwright/test";
import { startFakeApi, PERSON } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";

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

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.taught = [];
  api.state.promoted = true;
  api.state.smartBoost = false;
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_answer_queue"]));
});

const TOOL_KEY = "which tool do you use most at work";
const answerFor = (key) => api.state.answers.find((a) => a.question_key === key)?.answer;

async function panelFor(page, e = ext) {
  const p = await e.context.newPage();
  await p.setViewportSize({ width: 380, height: 900 });
  await p.goto(`chrome-extension://${e.extensionId}/dist/panel/index.html?tab=${await e.tabIdOf(page)}`);
  return p;
}

test("'Next →' pressed: what the user typed is learned (the old exact label missed it)", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/apply/learn-071.html"));
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#first")).toHaveValue(PERSON.profile.first_name);
  await page.locator("#tool").fill("Torque wrench");
  await page.locator("#next").click();
  await expect.poll(() => answerFor(TOOL_KEY), { timeout: 8000 }).toBe("Torque wrench");
  await page.close();
});

test("a one-page application's next step, with no Next pressed: the first step's answer is still learned", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/apply/steps-071.html"));
  expect((await ext.autofill(page)).ok).toBe(true);
  await page.locator("#tool").fill("Pallet jack");
  // "Onward" is no Next / Continue: the page draws its next step in place.
  await page.locator("#onward").click();
  await expect(page.locator("#step")).toHaveText("Experience");
  await expect(page.locator("#tool")).toHaveCount(0);
  await expect.poll(() => answerFor(TOOL_KEY), { timeout: 8000 }).toBe("Pallet jack");
  await page.close();
});

test("a card's Undo puts the older kept answer back (never deletes it), and the question comes back as a card", async () => {
  // Kept before, from a list with other choices: no choice here says it, so it's a card.
  const TRAVEL = "can you travel between our two warehouses";
  api.state.answers = [{ question_key: TRAVEL, question_text: "Can you travel between our two warehouses?", answer: "Sometimes", options: ["Sometimes", "Never"] }];
  api.state.bundleVersion++;
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/quick-060.html"));
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: /Autofill this page|Fill again/ }).click();
  await expect(page.locator("#first")).toHaveValue(PERSON.profile.first_name, { timeout: 8000 });
  const card = panel.getByTestId("quick-card");
  await expect(panel.getByTestId("quick-cards")).toBeVisible({ timeout: 8000 });
  for (let i = 0; i < 6 && !(await card.textContent())?.includes("travel between"); i++) await panel.getByTestId("quick-skip").click();
  await expect(card).toContainText("travel between");
  await card.getByRole("group").getByRole("button", { name: /^Yes/ }).click();
  await expect(page.locator("#travel")).toHaveValue("Yes");
  await expect.poll(() => answerFor(TRAVEL), { timeout: 8000 }).toBe("Yes");
  // Undo, within its few seconds: the box empty, the older answer kept again.
  await panel.getByTestId("quick-undo-go").click();
  await expect(panel.getByTestId("quick-undo")).toContainText("Undone");
  await expect(page.locator("#travel")).toHaveValue("");
  await expect.poll(() => answerFor(TRAVEL), { timeout: 8000 }).toBe("Sometimes");
  // The question is back: its card is there to answer again.
  for (let i = 0; i < 6 && !(await card.textContent())?.includes("travel between"); i++) await panel.getByTestId("quick-skip").click();
  await expect(card).toContainText("travel between");
  await Promise.all([page.close(), panel.close()]);
});

test("signed out: an answer is kept on this browser, survives a restart, fills the next page, and reaches the account at sign-in", async () => {
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    const page = await out.context.newPage();
    await page.goto(lab.url("/lab/apply/learn-071.html"));
    await expect.poll(async () => !!(await out.fillState(page))?.form, { timeout: 10000 }).toBe(true);
    await page.locator("#tool").fill("Torque wrench");
    await page.locator("#next").click();
    // Kept on this browser (never asked to press Remember).
    const queued = () => out.worker.evaluate(async () => ((await chrome.storage.local.get("je_answer_queue")).je_answer_queue || []).map((e) => `${e.question_key}=${e.answer}`));
    await expect.poll(queued, { timeout: 8000 }).toContain(`${TOOL_KEY}=Torque wrench`);
    await page.close();

    // The browser's session ends (what a restart does to session storage): the answer stays.
    await out.reload();
    expect(await queued()).toContain(`${TOOL_KEY}=Torque wrench`);

    // Another company's application, still signed out: a press fills it.
    const next = await out.context.newPage();
    await next.goto(lab.otherOrigin("/lab/apply/learn-071.html"));
    const res = await out.autofill(next);
    expect(res.ok).toBe(true);
    await expect(next.locator("#tool")).toHaveValue("Torque wrench");
    await expect(next.locator("#first")).toHaveValue(""); // nothing else: no account, no profile
    expect(api.state.answers).toEqual([]);

    // Signed in, the panel opens: the answer goes to the account, and leaves the browser's queue.
    await out.seedSignedIn();
    await out.bg({ type: "authStatus" });
    await expect.poll(() => answerFor(TOOL_KEY), { timeout: 8000 }).toBe("Torque wrench");
    await expect.poll(queued).toEqual([]);
    await next.close();
  } finally {
    await out.close();
  }
});
