// Spec 057 J3: Job Catcher learns by meaning. Answer a question by hand on
// one site, press Next; another site asking it in other words gets the
// answer when Fill is pressed in the panel — never a question that only
// looks alike (another weight). A typed profile fact teaches its box for
// that site. Real Chromium, the real panel, the lab, the fake server.
// Invented applicant only.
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

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.taught = [];
  api.state.promoted = true;
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill"]));
});

async function panelFor(page) {
  const p = await ext.context.newPage();
  await p.setViewportSize({ width: 380, height: 900 });
  await p.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return p;
}

const SHOTS = process.env.JEC_SHOTS || "";

test("answered by hand on site A: site B's other wording of it is filled; another weight never is", async () => {
  // Site A (localhost): Fill, then the user answers what it didn't know.
  const a = await ext.context.newPage();
  await a.goto(lab.url("/lab/learn-meaning-a.html"));
  expect((await ext.autofill(a)).ok).toBe(true);
  await a.locator('#lift input[value="Yes"]').click();
  // Chosen the way a person does (a real key press: the page sees a trusted change).
  await a.locator("#travel").focus();
  await a.keyboard.press("ArrowDown");
  await expect(a.locator("#travel")).toHaveValue("Yes");
  await a.locator('#ada input[value="Yes"]').click();
  await a.locator("#reach").click();
  await a.keyboard.type(PERSON.profile.phone);
  await a.locator("#next").click();
  await expect.poll(() => api.state.answers.length, { timeout: 8000 }).toBeGreaterThanOrEqual(3);

  // Site B (127.0.0.1): the panel's Fill.
  const b = await ext.context.newPage();
  await b.goto(lab.url("/lab/learn-meaning-b.html").replace("localhost", "127.0.0.1"));
  const panel = await panelFor(b);
  await panel.getByRole("button", { name: /Autofill this page/ }).click();
  await expect(b.locator("#first")).toHaveValue(PERSON.profile.first_name, { timeout: 8000 });
  // Kept by what each question means, never as one site's words (or a copy of the phone).
  expect(api.state.answers.map((x) => `${x.question_key}=${x.answer}`).sort()).toEqual(["@m:lift_weight#50lb=Yes", "@m:physical_requirements=Yes", "@m:willing_travel#25%=Yes"]);
  expect(api.state.taught.map((t) => t.profile_key)).toEqual(["phone"]);
  await expect(b.locator('#lift input[value="Yes"]')).toBeChecked();
  // (Its Yes only restates the question, spec 060: "Yes, I can travel".)
  await expect(b.locator("#travel")).toHaveValue("Yes, I can travel");
  await expect(b.locator('#ada input[value="Yes"]')).toBeChecked();
  // 75 pounds is another question: never 50's answer.
  await expect(b.locator('#lift75 input[value="Yes"]')).not.toBeChecked();
  await expect(b.locator('#lift75 input[value="No"]')).not.toBeChecked();
  // The phone box was taught for site A only.
  await expect(b.locator("#reach")).toHaveValue("");
  // The three lists.
  await expect(panel.getByRole("heading", { name: /^Filled and checked \(\d+\)$/ })).toBeVisible();
  await expect(panel.getByRole("heading", { name: /^Need you/ })).toBeVisible();
  if (SHOTS) await panel.screenshot({ path: `${SHOTS}/learn-b-panel.png`, fullPage: true });

  // Site A again: the box the phone number was typed in is the phone box there.
  const a2 = await ext.context.newPage();
  await a2.goto(lab.url("/lab/learn-meaning-a.html"));
  expect((await ext.autofill(a2)).ok).toBe(true);
  await expect(a2.locator("#reach")).toHaveValue(PERSON.profile.phone);
  await Promise.all([a.close(), b.close(), a2.close(), panel.close()]);
});

test("the box you're in: the panel says what it would answer; Fill it, Remember everywhere, Not this", async () => {
  api.state.answers = [{ question_key: "@m:lift_weight#50lb", question_text: "Are you comfortable lifting 50 lbs?", answer: "Yes" }];
  api.state.bundleVersion++;
  const b = await ext.context.newPage();
  await b.goto(lab.url("/lab/learn-meaning-b.html").replace("localhost", "127.0.0.1"));
  const panel = await panelFor(b);
  await panel.getByRole("button", { name: /Autofill this page/ }).click();
  await expect(b.locator("#first")).toHaveValue(PERSON.profile.first_name, { timeout: 8000 });
  await b.locator('#lift input[value="No"]').click(); // the user changes it by hand…
  await b.locator('#lift input[value="No"]').focus();
  const card = panel.getByTestId("focus-card");
  await expect(card).toContainText("Can you lift up to 50 pounds", { timeout: 5000 });
  await expect(card.getByTestId("focus-answer")).toContainText("I'd answer Yes");
  await card.getByRole("button", { name: "Fill it" }).click(); // …and puts the remembered one back
  await expect(b.locator('#lift input[value="Yes"]')).toBeChecked();
  await expect(card.getByTestId("focus-done")).toHaveText("Filled.");

  // A question it doesn't know: picked in the panel, kept for every site by meaning.
  // (The user's own click: a focus Job Catcher's last write left behind is never a card, 079 C5.)
  await b.locator('#lift75 input[value="Yes"]').click();
  await expect(card).toContainText("Can you lift up to 75 pounds", { timeout: 5000 });
  await expect(card.getByTestId("focus-answer")).toContainText("Not known yet");
  if (SHOTS) await panel.screenshot({ path: `${SHOTS}/focus-card.png`, fullPage: true });
  await card.getByLabel(/Answer for/).selectOption("No");
  await card.getByRole("button", { name: "Remember everywhere" }).click();
  await expect(b.locator('#lift75 input[value="No"]')).toBeChecked();
  await expect.poll(() => api.state.answers.find((x) => x.question_key === "@m:lift_weight#75lb")?.answer).toBe("No");
  await expect(card.getByTestId("focus-done")).toContainText("every site");
  // Answered: the card goes by itself (079 C5), never left up with its buttons.
  await expect(card).toHaveCount(0, { timeout: 6000 });
  // Nothing drawn on the page.
  expect(await b.locator("[class*=jec-focus], jec-ui-focus").count()).toBe(0);
  await Promise.all([b.close(), panel.close()]);
});
