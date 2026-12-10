// Spec 060 (PR B): quick cards. The questions a fill leaves for the user
// show one card at a time in the panel; a hint (the user's own kept answer —
// found by the rules, or, with Smart boost on, by the app matching this
// question's WORDING to an earlier question's) only marks a choice; one tap
// fills the box, it is read back, and the answer is kept so the next visit
// fills by itself. Nothing is written before a tap; no answer is ever sent
// to the app's AI. Real Chromium, the real panel, the lab, the fake server.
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

const SUGGEST = "/v1/answers/suggest";
// The page's questions (test/lab/quick-060.html)…
const SHIFT = "Which shift would you prefer?";
const TRAVEL = "Can you travel between our two warehouses?";
const TRUCK = "Do you own a hand truck?";
// …and what the user answered before, on other sites, worded another way.
const KEPT = [
  // No choice on this page means it: its card says so.
  { question_key: "@sensitive_veteran", question_text: "Are you a protected veteran?", answer: "I am not a protected veteran", options: ["I am a protected veteran", "I am not a protected veteran"] },
  // The same words, filler aside: the rules offer these by themselves.
  { question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Mornings" },
  { question_key: "could you travel between our two warehouses", question_text: "Could you travel between our two warehouses?", answer: "Yes", options: ["Yes", "No"] },
  // Too far apart in words for the rules: only the app's matching finds it.
  { question_key: "have you got your own hand truck", question_text: "Have you got your own hand truck?", answer: "Yes", options: ["Yes", "No"] },
];
const TRUCK_MATCH = { from_ref: "have you got your own hand truck", from_question: "Have you got your own hand truck?" };

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = KEPT.map((a) => ({ ...a }));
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

test("Smart boost off: the cards still work (a similar question's answer one tap away, a typed answer), the app is never asked, and one quiet line says how to get suggestions", async () => {
  const { page, panel } = await open();
  await fill(page, panel);
  // A new question no rule places: one quiet line, while it is open.
  await expect(panel.getByTestId("quick-boost-off")).toContainText("Turn on Smart boost");
  // A near wording of a kept question: offered from memory, with the old question shown.
  const travel = await cardFor(panel, TRAVEL);
  await expect(travel.getByTestId("quick-hint")).toHaveText("From your answer to “Could you travel between our two warehouses?”");
  await expect(travel.locator("[data-suggested]")).toHaveText(/Yes/);
  await empty(page);
  await travel.locator("[data-suggested]").click();
  await expect(page.locator("#travel")).toHaveValue("Yes");
  // Another answer than the one offered, typed.
  const typed = await cardFor(panel, SHIFT);
  await typed.getByRole("textbox").fill("Weekdays");
  await typed.getByRole("textbox").press("Enter");
  await expect(page.locator("#schedule")).toHaveValue("Weekdays");
  await expect.poll(() => api.state.answers.some((a) => a.answer === "Weekdays"), { timeout: 8000 }).toBe(true);
  expect(api.calls(SUGGEST)).toHaveLength(0);
  await Promise.all([page.close(), panel.close()]);
});

test("Smart boost on: the app matches a new question to an earlier one by wording; the answer comes from this computer, marks the card, and nothing is filled until the tap", async () => {
  api.state.smartBoost = true;
  api.state.suggestions = { [TRUCK]: TRUCK_MATCH };
  api.state.bundleVersion++;
  const { page, panel } = await open();
  await fill(page, panel);
  const card = await cardFor(panel, TRUCK);
  await expect(card.getByTestId("quick-hint")).toHaveText("It matched this to your answer to “Have you got your own hand truck?”.", { timeout: 8000 });
  await expect(card.locator("[data-suggested]")).toHaveText(/Yes/);
  // Shown, never written.
  await empty(page);
  // Different words: never part of "Use all" by itself (the two near wordings are).
  await expect(panel.getByTestId("quick-use-all")).toHaveText(/Use all 2 suggestions/);
  await card.locator("[data-suggested]").click();
  await expect(page.locator("#car")).toHaveValue("Yes");
  await expect(panel.getByTestId("quick-card")).not.toContainText(TRUCK);
  // One request for the step: only the question nothing here answered — never
  // the veteran question, never one a hint already covers, and no answer.
  const calls = api.calls(SUGGEST);
  expect(calls).toHaveLength(1);
  expect(calls[0].body.questions.map((q) => q.question)).toEqual([TRUCK]);
  const sent = JSON.stringify(calls[0].body);
  expect(sent).not.toMatch(/veteran/i);
  expect(sent).not.toContain("Mornings");
  await Promise.all([page.close(), panel.close()]);
});

test("a match the rules don't believe is no suggestion at all", async () => {
  api.state.smartBoost = true;
  // The fake "AI" says the hand-truck question is the pallet-jack one: another subject.
  api.state.answers.push({ question_key: "do you own a pallet jack", question_text: "Do you own a pallet jack?", answer: "No", options: ["Yes", "No"] });
  api.state.suggestions = { [TRUCK]: { from_ref: "do you own a pallet jack", from_question: "Do you own a pallet jack?" } };
  api.state.bundleVersion++;
  const { page, panel } = await open();
  await fill(page, panel);
  const card = await cardFor(panel, TRUCK);
  await expect.poll(() => api.calls(SUGGEST).length, { timeout: 8000 }).toBe(1);
  await expect(card.getByTestId("quick-hint")).toHaveCount(0);
  await expect(card.locator("[data-suggested]")).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
});

test("Use all fills only the cards whose hint is the same question in other words, after one look", async () => {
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

test("keys: a number picks that choice, → skips; a key pressed outside the deck does nothing", async () => {
  const { page, panel } = await open();
  await fill(page, panel);
  await cardFor(panel, TRAVEL);
  // With nothing of the deck in focus: no card is answered or skipped.
  await panel.locator("body").click({ position: { x: 2, y: 2 } });
  await panel.keyboard.press("1");
  await panel.keyboard.press("ArrowRight");
  await expect(panel.getByTestId("quick-card")).toContainText(TRAVEL);
  await expect(page.locator("#travel")).toHaveValue("");
  // With the focus on the deck.
  await panel.getByTestId("quick-skip").focus();
  await panel.keyboard.press("ArrowRight");
  await expect(panel.getByTestId("quick-card")).toContainText(TRUCK);
  await panel.keyboard.press("2");
  await expect(page.locator("#car")).toHaveValue("No");
  await Promise.all([page.close(), panel.close()]);
});
