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

test("signed out: an answer is kept on this browser, survives a restart, fills the next page, and reaches an account only when the user says Add", async () => {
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

    // Signed in, the panel opens: never added by itself (review B2) — one card asks.
    await out.seedSignedIn();
    await out.bg({ type: "authStatus" });
    const panel = await panelFor(next, out);
    const ask = panel.getByTestId("signed-out-answers");
    await expect(ask).toContainText("1 answer was given on this browser while signed out", { timeout: 8000 });
    expect(answerFor(TOOL_KEY)).toBeUndefined();
    await ask.getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => answerFor(TOOL_KEY), { timeout: 8000 }).toBe("Torque wrench");
    await expect.poll(queued).toEqual([]);
    await Promise.all([next.close(), panel.close()]);
  } finally {
    await out.close();
  }
});

test("Don't add drops the signed-out answers; signing out wipes the account's waiting answers and any given signed out (review B2)", async () => {
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    const queued = () => out.worker.evaluate(async () => ((await chrome.storage.local.get("je_answer_queue")).je_answer_queue || []).map((e) => `${e.owner || "-"}:${e.answer}`));
    const page = await out.context.newPage();
    await page.goto(lab.url("/lab/apply/learn-071.html"));
    await expect.poll(async () => !!(await out.fillState(page))?.form, { timeout: 10000 }).toBe(true);
    await page.locator("#tool").fill("Torque wrench");
    await page.locator("#next").click();
    await expect.poll(queued, { timeout: 8000 }).toEqual(["-:Torque wrench"]);
    await out.seedSignedIn();
    const panel = await panelFor(page, out);
    const ask = panel.getByTestId("signed-out-answers");
    await ask.getByRole("button", { name: "Don't add" }).click();
    await expect.poll(queued).toEqual([]);
    expect(answerFor(TOOL_KEY)).toBeUndefined();

    // Waiting while signed in (offline): the account's own, and one given signed out.
    await out.worker.evaluate((key) => chrome.storage.local.set({ je_answer_queue: [{ question_key: key, question_text: "Which tool?", answer: "Pallet jack", owner: "wren@example.com", at: Date.now() }, { question_key: "other", question_text: "Other?", answer: "Yes", owner: null, at: Date.now() }] }), TOOL_KEY);
    // Sign out: every copy of the account's data goes, the waiting answers too.
    await out.bg({ type: "signOut" });
    await expect.poll(queued).toEqual([]);
    await Promise.all([page.close(), panel.close()]);
  } finally {
    await out.close();
  }
});

test("a card's Undo of an answer that was already kept changes nothing (never deletes it, review S1)", async () => {
  // "How did you hear about us?" is kept as LinkedIn, but never filled by itself (each job's is its own): a card.
  api.state.answers = [{ question_key: "@how_heard", question_text: "How did you hear about this job?", answer: "LinkedIn" }];
  api.state.bundleVersion++;
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/react-form/index.html"));
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: /Autofill this page|Fill again/ }).click();
  await expect(panel.getByTestId("quick-cards")).toBeVisible({ timeout: 8000 });
  const card = panel.getByTestId("quick-card");
  for (let i = 0; i < 8 && !(await card.textContent())?.includes("How did you hear"); i++) await panel.getByTestId("quick-skip").click();
  await expect(card).toContainText("How did you hear");
  // The user answers it with the very answer already kept…
  await card.getByLabel(/^Answer for/).fill("LinkedIn");
  await card.getByRole("button", { name: "Fill" }).click();
  await expect(panel.getByTestId("quick-undo-go")).toBeVisible();
  // …then presses Undo: the kept answer is still there.
  await panel.getByTestId("quick-undo-go").click();
  await expect(panel.getByTestId("quick-undo")).toContainText("Undone");
  await new Promise((r) => setTimeout(r, 1000));
  expect(answerFor("@how_heard")).toBe("LinkedIn");
  await Promise.all([page.close(), panel.close()]);
});

test("an answer the panel replaced is never learned back from an earlier read (review S2)", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/apply/steps-071.html"));
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: /Autofill this page|Fill again/ }).click();
  await expect(page.locator("#first")).toHaveValue(PERSON.profile.first_name, { timeout: 8000 });
  await ext.bg({ type: "authStatus" }); // the test's own helper tab opened now, never mid-answer
  await expect.poll(async () => (await ext.fillState(page))?.status?.phase, { timeout: 15000 }).toBe("done");
  // Typed on the page first (the page in front, so leaving the box is a real change)…
  await page.bringToFront();
  await page.locator("#tool").fill("Hammer");
  await page.locator("#tool").press("Tab");
  // …then the user points at that box and gives the panel's answer instead.
  await ext.bg({ type: "startPick", tabId: await ext.tabIdOf(page) });
  await expect(panel.getByTestId("pointing")).toBeVisible({ timeout: 5000 });
  const b = await page.locator("#tool").boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 });
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  const ask = panel.getByTestId("what-goes-here");
  await ask.getByLabel("The answer").fill("Pallet jack");
  await ask.getByRole("button", { name: "Always use this", exact: true }).click();
  await expect(page.locator("#tool")).toHaveValue("Pallet jack");
  await expect.poll(() => answerFor(TOOL_KEY), { timeout: 8000 }).toBe("Pallet jack");
  await ext.bg({ type: "stopPick", tabId: await ext.tabIdOf(page) });
  // The page draws its next step: the panel's answer stays, never the earlier "Hammer".
  await page.locator("#onward").click();
  await expect(page.locator("#step")).toHaveText("Experience");
  await new Promise((r) => setTimeout(r, 1500));
  expect(answerFor(TOOL_KEY)).toBe("Pallet jack");
  await Promise.all([page.close(), panel.close()]);
});

test("a box the page re-uses for its next question: the first answer is learned, the page's default under the new question never is (review S3)", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/apply/reuse-071.html"));
  expect((await ext.autofill(page)).ok).toBe(true);
  await page.locator("#q").fill("Pallet jack");
  await page.locator("#onward").click();
  await expect(page.locator("#qlabel")).toHaveText("Which forklift brands have you driven?");
  await expect.poll(() => answerFor(TOOL_KEY), { timeout: 8000 }).toBe("Pallet jack");
  // Moving on from the new step: its default was never the user's.
  await page.waitForTimeout(500);
  await page.locator("#next").click();
  await page.waitForTimeout(1500);
  expect(answerFor("which forklift brands have you driven")).toBeUndefined();
  expect(api.state.answers.map((a) => a.answer)).not.toContain("None yet");
  await page.close();
});

test("a session a 401 or revoke removed owns nothing: answers given then are kept as signed out (re-check)", async () => {
  const out = await launchExtension({ apiUrl: api.url });
  try {
    // The app said 401: the session is gone, the email stays behind.
    await out.worker.evaluate(() => chrome.storage.local.remove(["je_token", "je_expires", "je_refresh"]));
    const page = await out.context.newPage();
    await page.goto(lab.url("/lab/apply/learn-071.html"));
    await expect.poll(async () => !!(await out.fillState(page))?.form, { timeout: 10000 }).toBe(true);
    await page.locator("#tool").fill("Torque wrench");
    await page.locator("#next").click();
    const queued = () => out.worker.evaluate(async () => ((await chrome.storage.local.get("je_answer_queue")).je_answer_queue || []).map((e) => `${e.owner || "-"}:${e.answer}`));
    await expect.poll(queued, { timeout: 8000 }).toEqual(["-:Torque wrench"]);
    await page.close();
  } finally {
    await out.close();
  }
});
