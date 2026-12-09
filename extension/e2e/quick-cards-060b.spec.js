// Spec 060 (PR B): quick cards. The questions a fill leaves for the user
// show one card at a time in the panel; a hint (the user's own kept answer)
// or a suggestion (from the app, taken from their own answers) only marks a
// choice; one tap fills the box, it is read back, and the answer is kept so
// the next visit fills by itself. Nothing is written before a tap. Real
// Chromium, the real panel, the lab, the fake server. Invented applicant only.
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

const VETERAN = { question_key: "@sensitive_veteran", question_text: "Are you a protected veteran?", answer: "I am not a protected veteran", options: ["I am a protected veteran", "I am not a protected veteran"] };
const SUGGEST = "/v1/answers/suggest";
const SCHEDULE = "What is your preferred work schedule?";
const TRAVEL = "Can you travel between our two warehouses?";
const TRUCK = "Do you own a hand truck?";

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = [VETERAN, { question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Mornings" }];
  api.state.taught = [];
  api.state.promoted = true;
  api.state.smartBoost = false;
  api.state.suggestions = {};
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill"]));
});

async function open() {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/quick-060.html"));
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return { page, panel };
}

async function fill(page, panel) {
  await panel.getByRole("button", { name: /Autofill this page|Fill again/ }).click();
  await expect(page.locator("#first")).toHaveValue(PERSON.profile.first_name, { timeout: 8000 });
  await expect(panel.getByTestId("quick-cards")).toBeVisible({ timeout: 8000 });
}

/** Skip along the deck until the card for this question is the one on show. */
async function cardFor(panel, question) {
  const card = panel.getByTestId("quick-card");
  for (let i = 0; i < 8; i++) {
    if ((await card.textContent())?.includes(question)) return card;
    await panel.getByTestId("quick-skip").click();
  }
  throw new Error(`no card for ${question}`);
}

const empty = async (page) => {
  for (const id of ["#vet", "#schedule", "#travel", "#car"]) await expect(page.locator(id)).toHaveValue("");
};

test("a kept answer no choice matches: its card shows it, one tap fills the right choice, and the next visit fills by itself", async () => {
  const { page, panel } = await open();
  await fill(page, panel);
  // Four open questions, one card at a time; nothing is in the page before a tap.
  await expect(panel.getByTestId("quick-count")).toHaveText("1 of 4");
  await empty(page);
  const card = await cardFor(panel, "Veteran status");
  await expect(card.getByTestId("quick-hint")).toContainText("You answered “I am not a protected veteran” before");
  // No choice says exactly that: none is marked.
  await expect(card.locator("[data-suggested]")).toHaveCount(0);
  await card.getByRole("button", { name: /I am not a veteran/ }).click();
  await expect(page.locator("#vet")).toHaveValue("I am not a veteran");
  // The card flips to the next one; the row left Need you too.
  await expect(panel.getByTestId("quick-count")).toHaveText("1 of 3");
  await expect(panel.getByTestId("quick-card")).not.toContainText("Veteran status");
  // Kept as the user's own, with the list it was chosen from.
  await expect.poll(() => api.state.answers.find((a) => a.question_key === "@sensitive_veteran")?.answer, { timeout: 8000 }).toBe("I am not a veteran");
  expect(api.state.answers.find((a) => a.question_key === "@sensitive_veteran")).toMatchObject({ options: ["I am a veteran", "I am not a veteran"], widget: "select" });
  expect(api.state.answers.find((a) => a.question_key === "@own:veteran status")).toMatchObject({ answer: "I am not a veteran" });
  // Smart boost is off: the cards worked, and the app was never asked.
  expect(api.calls(SUGGEST)).toHaveLength(0);
  await Promise.all([page.close(), panel.close()]);

  // The next visit: a press fills it by itself.
  const again = await open();
  await again.panel.getByRole("button", { name: /Autofill this page/ }).click();
  await expect(again.page.locator("#vet")).toHaveValue("I am not a veteran", { timeout: 8000 });
  await Promise.all([again.page.close(), again.panel.close()]);
});

test("Smart boost off: the cards still work (a tap, a typed answer), the app is never asked, and one quiet line says how to get suggestions", async () => {
  const { page, panel } = await open();
  await fill(page, panel);
  const card = await cardFor(panel, TRUCK);
  await card.getByRole("button", { name: /Yes/ }).click();
  await expect(page.locator("#car")).toHaveValue("Yes");
  const typed = await cardFor(panel, SCHEDULE);
  await typed.getByRole("textbox").fill("Weekdays");
  await typed.getByRole("textbox").press("Enter");
  await expect(page.locator("#schedule")).toHaveValue("Weekdays");
  await expect.poll(() => api.state.answers.some((a) => a.answer === "Weekdays"), { timeout: 8000 }).toBe(true);
  await expect(panel.getByTestId("quick-boost-off")).toContainText("Turn on Smart boost");
  expect(api.calls(SUGGEST)).toHaveLength(0);
  await Promise.all([page.close(), panel.close()]);
});

test("Smart boost on: a suggestion from an earlier answer marks the card, nothing is filled until the tap, personal questions are never sent", async () => {
  api.state.smartBoost = true;
  api.state.suggestions = { [SCHEDULE]: { answer: "Mornings", from_question: "Which shift do you prefer?" } };
  api.state.bundleVersion++;
  const { page, panel } = await open();
  await fill(page, panel);
  const card = await cardFor(panel, SCHEDULE);
  await expect(card.getByTestId("quick-hint")).toHaveText("Suggested from your answer to “Which shift do you prefer?”", { timeout: 8000 });
  // Shown, never written.
  await empty(page);
  await card.getByTestId("quick-use").click();
  await expect(page.locator("#schedule")).toHaveValue("Mornings");
  await expect(panel.getByTestId("quick-card")).not.toContainText(SCHEDULE);
  // One request for the step, and the veteran question was not in it.
  const calls = api.calls(SUGGEST);
  expect(calls).toHaveLength(1);
  expect(calls[0].body.questions.map((q) => q.question).sort()).toEqual([TRAVEL, TRUCK, SCHEDULE].sort());
  expect(JSON.stringify(calls[0].body)).not.toMatch(/veteran/i);
  await Promise.all([page.close(), panel.close()]);
});

test("Use all fills only the cards with a sure suggestion, after one look", async () => {
  api.state.smartBoost = true;
  api.state.suggestions = {
    [SCHEDULE]: { answer: "Mornings", from_question: "Which shift do you prefer?" },
    [TRAVEL]: { answer: "Yes", from_question: "Are you willing to travel?" },
    // Not sure: marked on its card, never part of "Use all".
    [TRUCK]: { answer: "No", from_question: "Do you own a forklift?", confidence: "medium" },
  };
  api.state.bundleVersion++;
  const { page, panel } = await open();
  await fill(page, panel);
  await expect(panel.getByTestId("quick-use-all")).toHaveText(/Use all 2 suggestions/, { timeout: 8000 });
  await panel.getByTestId("quick-use-all").click();
  // What goes in is listed first; still nothing in the page.
  await expect(panel.getByTestId("quick-all-review")).toContainText("Mornings");
  await empty(page);
  await panel.getByTestId("quick-all-go").click();
  await expect(panel.getByTestId("quick-all-done")).toContainText("Filled 2", { timeout: 15000 });
  await expect(page.locator("#schedule")).toHaveValue("Mornings");
  await expect(page.locator("#travel")).toHaveValue("Yes");
  // The others are still the user's.
  await expect(page.locator("#car")).toHaveValue("");
  await expect(page.locator("#vet")).toHaveValue("");
  await expect(panel.getByTestId("quick-count")).toHaveText("1 of 2");
  const truck = await cardFor(panel, TRUCK);
  await expect(truck.locator("[data-suggested]")).toHaveText(/No/);
  await Promise.all([page.close(), panel.close()]);
});

test("too old to fill: a card's tap is refused like any other write, and says Update", async () => {
  const { page, panel } = await open();
  await fill(page, panel);
  const card = await cardFor(panel, TRUCK);
  // The app raises its minimum while the cards are on show.
  await ext.worker.evaluate(() => chrome.storage.local.set({ je_min_fill: "99.0.0" }));
  try {
    await card.getByRole("button", { name: /Yes/ }).click();
    await expect(panel.getByTestId("quick-error")).toContainText("Update Job Catcher to fill");
    await expect(page.locator("#car")).toHaveValue("");
    const tabId = await ext.tabIdOf(page);
    for (const msg of [
      { type: "fillAction", tabId, frameId: 0, action: "fix", id: "any", value: "Yes", own: true, via: "ai" },
      { type: "addToProfile", tabId, frameId: 0, id: "any", key: "willing_to_relocate", value: "Yes" },
    ]) {
      expect(await ext.bg(msg)).toMatchObject({ ok: false, reason: "update" });
    }
    await empty(page);
  } finally {
    await ext.worker.evaluate(() => chrome.storage.local.remove("je_min_fill"));
  }
  await Promise.all([page.close(), panel.close()]);
});

test("keys: a number picks that choice, → skips", async () => {
  const { page, panel } = await open();
  await fill(page, panel);
  await cardFor(panel, TRAVEL);
  await panel.locator("body").press("ArrowRight");
  await expect(panel.getByTestId("quick-card")).toContainText(TRUCK);
  await panel.locator("body").press("2");
  await expect(page.locator("#car")).toHaveValue("No");
  await Promise.all([page.close(), panel.close()]);
});
