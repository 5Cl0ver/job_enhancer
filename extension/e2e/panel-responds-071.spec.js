// 071 P in real Chromium: a panel that always responds.
// (1) A site that hangs while Job Catcher writes a quick card's answer: the
//     card frees itself with a plain "didn't answer" line, and the rest of
//     the panel (Skip, the other views, Autofill) keeps taking clicks. Before
//     071 the card's buttons stayed disabled until the panel was closed.
// (2) "Save this page for testing" is there on an application page BEFORE
//     any fill, with the same preview (personal details replaced) and Send.
// (3) An Autofill press whose fill ends on a step no longer on show (the
//     site's own step marker moved mid-fill) says so under the button.
//     Before 071 the panel went back to exactly what it showed before the
//     press, as if the button never took the click.
// Invented company and applicant only.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";

// The panel's waits on a press, shortened for this app on this computer only.
const WAIT_MS = 5000;
const HANG_MS = 25_000;

let api;
let lab;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url, config: { PANEL_TEST_WAIT_MS: WAIT_MS } });
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.state.answers = [];
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill"]);
    await chrome.storage.sync.set({ je_super: false });
  });
});

async function open(url) {
  const page = await ext.context.newPage();
  await page.goto(url);
  const panel = await ext.context.newPage();
  const errors = [];
  panel.on("pageerror", (e) => errors.push(e.message));
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return { page, panel, errors };
}

test("a site that hangs on a quick card's answer: the card frees itself and says so, and the panel keeps taking clicks", async () => {
  test.setTimeout(90_000);
  const { page, panel, errors } = await open(lab.url(`/lab/hang-071.html?hang=${HANG_MS}`));
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await expect(panel.getByTestId("fill-headline")).toHaveText(/of \d+ filled/, { timeout: 20000 });

  // The deck: the two questions nothing answered. The tool question first.
  const deck = panel.getByTestId("quick-cards");
  await expect(deck).toBeVisible();
  const skip = deck.getByTestId("quick-skip");
  for (let i = 0; i < 2 && !(await deck.getByTestId("quick-card").innerText()).includes("Which tool"); i++) await skip.click();
  await expect(deck.getByTestId("quick-card")).toContainText("Which tool");
  await deck.getByRole("textbox", { name: /Answer for Which tool/ }).fill("Torque wrench");
  const pressedAt = Date.now();
  await deck.getByRole("button", { name: "Fill", exact: true }).click();

  // The site is stuck for 25 s. Well before that, the card is free again
  // and says why; Skip works; the panel's other views open.
  await expect(skip).toBeEnabled({ timeout: WAIT_MS + 5000 });
  expect(Date.now() - pressedAt).toBeLessThan(HANG_MS - 5000);
  await expect(deck.getByTestId("quick-error")).toContainText("didn't answer in time");
  await skip.click();
  await expect(deck.getByTestId("quick-card")).toContainText("Which shift");
  await panel.getByRole("button", { name: "My Jobs" }).click();
  await expect(panel.getByRole("button", { name: "My Jobs" })).toHaveAttribute("aria-current", "page");
  await panel.getByRole("button", { name: "This page" }).click();
  await expect(panel.getByRole("button", { name: /Fill again|Autofill this page/ })).toBeEnabled();

  // Once the site lets go, the answer went in after all: the page holds it.
  await expect(page.locator("#tool")).toHaveValue("Torque wrench", { timeout: HANG_MS + 15000 });
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("Save this page for testing is there before any fill, with the same preview and Send", async () => {
  const { page, panel, errors } = await open(lab.url("/lab/hang-071.html"));
  await expect(panel.getByTestId("fill-status")).toHaveText("Form found: ready to fill.", { timeout: 10000 });
  // Nothing filled yet: no "Something not filled?", and still a way to save the page.
  await expect(panel.getByTestId("fill-headline")).toHaveText(/Ready to fill/);
  await page.locator("#first").fill("Wren"); // the user's own typing: still replaced
  const before = api.state.recordings.length;
  await panel.getByRole("button", { name: "Save this page for testing", exact: true }).click();
  const preview = panel.getByTestId("save-page-preview");
  await expect(preview).toBeVisible({ timeout: 15000 });
  await expect(preview).toContainText("personal detail");
  expect(api.state.recordings).toHaveLength(before); // nothing leaves before Send
  await preview.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Sent. Thanks!")).toBeVisible();
  const [{ body }] = api.state.recordings.slice(-1);
  expect(JSON.stringify(body)).not.toContain("Wren");
  // Still there after a fill too, once (never a second copy under "Something not filled?").
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await expect(panel.getByTestId("fill-headline")).toHaveText(/of \d+ filled/, { timeout: 20000 });
  const notFilled = panel.getByRole("button", { name: "Something not filled?" });
  if (await notFilled.count()) await notFilled.click();
  await expect(panel.getByRole("button", { name: "Save this page for testing", exact: true })).toHaveCount(1);
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("a press whose page moved on mid-fill is never silent: the panel says to press again for this step", async () => {
  const { page, panel, errors } = await open(lab.url("/lab/step-moves-071.html"));
  await expect(panel.getByTestId("fill-status")).toHaveText("Form found: ready to fill.", { timeout: 10000 });
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  // The fill ran (the page holds the name), and the panel says what happened.
  await expect(page.locator("#first")).toHaveValue("Wren", { timeout: 15000 });
  await expect(panel.getByTestId("press-note")).toHaveText("The page moved to its next step while filling. Press Autofill again for this step.", { timeout: 15000 });
  // Pressed again on the step now on show: a normal fill and its result.
  await panel.getByRole("button", { name: /Autofill this page|Fill again/ }).click();
  await expect(panel.getByTestId("fill-status")).toHaveText(/Done|Your details were already in/, { timeout: 15000 });
  await expect(panel.getByTestId("press-note")).toHaveCount(0);
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("an answer that timed out is never written over by a second one to the same box: 'Still working on that box'", async () => {
  test.setTimeout(60_000);
  // The app is slow to keep the answer (a waking server): the box's first
  // answer is still going in after the panel stopped waiting on it.
  api.override("PUT /v1/users/me/custom-answers", { delay: 15_000 });
  const { page, panel, errors } = await open(lab.url("/lab/hang-071.html"));
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await expect(panel.getByTestId("fill-headline")).toHaveText(/of \d+ filled/, { timeout: 20000 });
  const deck = panel.getByTestId("quick-cards");
  const skip = deck.getByTestId("quick-skip");
  for (let i = 0; i < 2 && !(await deck.getByTestId("quick-card").innerText()).includes("Which shift"); i++) await skip.click();
  const box = deck.getByRole("textbox", { name: /Answer for Which shift/ });
  await box.fill("Nights");
  await deck.getByRole("button", { name: "Fill", exact: true }).click();
  await expect(deck.getByTestId("quick-error")).toContainText("didn't answer in time", { timeout: WAIT_MS + 5000 });
  await expect(page.locator("#shift")).toHaveValue("Nights");

  // A second answer to the same box while the first is still going in (from
  // the This box card the user's click on it opened — never Job Catcher's own
  // move into the box, 079 C5): refused, said plainly.
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  await page.locator("#shift").click();
  const card = panel.getByTestId("focus-card");
  await expect(card).toContainText("Which shift");
  await card.getByRole("textbox", { name: /Answer for Which shift/ }).fill("Days");
  await card.getByRole("button", { name: "Fill it" }).click();
  await expect(card).toContainText("Still working on that box. Check it on the page in a moment.");
  await expect(page.locator("#shift")).toHaveValue("Nights");

  // Once the first answer is kept, only it was kept: never a later one over it.
  await expect.poll(() => JSON.stringify(api.state.answers), { timeout: 25000 }).toContain("Nights");
  const puts = api.calls("/v1/users/me/custom-answers").filter((c) => c.method === "PUT");
  expect(puts).toHaveLength(1);
  expect(JSON.stringify(puts[0].body)).not.toContain("Days");
  await expect(page.locator("#shift")).toHaveValue("Nights");
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});
