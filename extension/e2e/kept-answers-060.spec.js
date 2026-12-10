// Spec 060 (PR A): answer an application by hand — Job Catcher never pressed
// there — and press Next: every answer is kept with the choices it was
// picked from. The next site, asking the same with its own choices, gets the
// one that means the same on a press; a list with no such choice is left
// under Need you, saying why. Real Chromium, the real panel, the lab, the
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

const A_LIST = ["I identify as one or more of the classifications of protected veteran listed above", "I am not a protected veteran", "I do not wish to self-identify"];

test("answered by hand where Job Catcher never filled: kept with its choices, and filled on the next site's other wording", async () => {
  // Site A: no Fill press, ever. The user answers and presses Next.
  const a = await ext.context.newPage();
  // (An apply address: answers are kept without a fill only where the page clearly is an application.)
  await a.goto(lab.url("/lab/apply/kept-060-a.html"));
  await a.locator("#first").click();
  await a.keyboard.type(PERSON.profile.first_name);
  await a.locator('#vet input[value="n"]').click();
  // Chosen the way a person does (a real key press: the page sees a trusted change).
  await a.locator("#shift").focus();
  await a.keyboard.press("ArrowDown");
  await expect(a.locator("#shift")).toHaveValue("Morning");
  await a.locator("#code").click();
  await a.keyboard.type("399723");
  await a.locator("#next").click();
  await expect.poll(() => api.state.answers.length, { timeout: 8000 }).toBeGreaterThanOrEqual(2);

  const kept = Object.fromEntries(api.state.answers.map((x) => [x.question_key, x]));
  expect(kept["@sensitive_veteran"]).toMatchObject({ question_text: "Veteran status", answer: "I am not a protected veteran", options: A_LIST, widget: "radio" });
  expect(kept["@sensitive_veteran"].host).toBeTruthy();
  expect(kept["which shift do you prefer"]).toMatchObject({ answer: "Morning", options: ["Morning", "Evening"], widget: "select" });
  // Never the page's own default (Gender was never chosen), never a code.
  expect(Object.keys(kept).sort()).toEqual(["@sensitive_veteran", "which shift do you prefer"]);

  // Site B (another host): the panel's Fill.
  const b = await ext.context.newPage();
  await b.goto(lab.url("/lab/kept-060-b.html").replace("localhost", "127.0.0.1"));
  const panel = await panelFor(b);
  await panel.getByRole("button", { name: /Autofill this page/ }).click();
  await expect(b.locator("#first")).toHaveValue(PERSON.profile.first_name, { timeout: 8000 });
  await expect(b.locator("#vet")).toHaveValue("No, I am not a protected veteran");
  await expect(b.locator("#shift")).toHaveValue("MORNING");
  await expect(b.locator("#gender")).toHaveValue(""); // nothing kept for it: the user's
  // The kept answers it used are counted.
  await expect.poll(() => api.calls("/v1/users/me/custom-answers/used").length, { timeout: 8000 }).toBeGreaterThan(0);
  const used = api.calls("/v1/users/me/custom-answers/used").flatMap((c) => c.body?.question_keys || []);
  expect(used.sort()).toEqual(["@sensitive_veteran", "which shift do you prefer"]);

  // Left as filled and Next pressed: seen again — the answer stays the user's own words.
  const before = api.calls("/v1/users/me/custom-answers").length;
  await b.locator("#next").click();
  await expect.poll(() => api.calls("/v1/users/me/custom-answers").length, { timeout: 8000 }).toBeGreaterThan(before);
  const sent = api.calls("/v1/users/me/custom-answers").at(-1).body.answers;
  expect(sent.map((x) => [x.question_key, x.confirmed]).sort()).toEqual([
    ["@sensitive_veteran", true],
    ["which shift do you prefer", true],
  ]);
  expect(api.state.answers.find((x) => x.question_key === "@sensitive_veteran")).toMatchObject({ answer: "I am not a protected veteran", options: A_LIST });
  await Promise.all([a.close(), b.close(), panel.close()]);
});

test("no choice means the same: Need you says why, with the answer and the choices", async () => {
  api.state.answers = [{ question_key: "@sensitive_veteran", question_text: "Veteran status", answer: "I am not a protected veteran", options: A_LIST }];
  api.state.bundleVersion++;
  const c = await ext.context.newPage();
  await c.goto(lab.url("/lab/kept-060-c.html"));
  const panel = await panelFor(c);
  await panel.getByRole("button", { name: /Autofill this page/ }).click();
  await expect(c.locator("#first")).toHaveValue(PERSON.profile.first_name, { timeout: 8000 });
  await expect(c.locator("#vet")).toHaveValue("");
  await openList(panel, /^Need you/);
  await expect(panel.getByText("None of the choices matched your saved answer", { exact: true })).toBeVisible();
  await expect(panel.getByTestId("need-note").filter({ hasText: "I am not a protected veteran" })).toBeVisible();
  await expect(panel.getByTestId("need-choices")).toContainText("I am a veteran · I am not a veteran");
  await Promise.all([c.close(), panel.close()]);
});

test("a contact form (a name and an email box, not an application) never filled: nothing is kept", async () => {
  const c = await ext.context.newPage();
  await c.goto(lab.url("/lab/contact-060.html"));
  await c.locator("#first").click();
  await c.keyboard.type(PERSON.profile.first_name);
  await c.locator("#topic").focus();
  await c.keyboard.press("ArrowDown");
  await expect(c.locator("#topic")).toHaveValue("An order");
  await c.locator("#message").click();
  await c.keyboard.type("Where is my parcel?");
  await c.locator("#send").click();
  await c.waitForTimeout(1500);
  expect(api.calls("/v1/users/me/custom-answers").filter((x) => x.method === "PUT")).toEqual([]);
  expect(api.state.answers).toEqual([]);
  await c.close();
});
