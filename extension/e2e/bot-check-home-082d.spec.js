// A waiting check on the panel's home (082 D, US5): the app says a board
// wants the user to confirm it's them (its health is needs_you, e.g. from an
// earlier run) though this browser has no check of its own. The panel's
// first screen says so in one row, with "1 · Open Indeed" and "2 · Continue";
// Continue tells the app and the row goes.
import { expect, test } from "@playwright/test";
import { launchExtension } from "./support/launch.js";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";

let api;
let lab;
let ext;

test.beforeEach(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url, config: { BOT_TEST_PACE_MS: 100 } });
  // Indeed itself is never reached from the tests.
  await ext.context.route("https://www.indeed.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>Indeed</title><h1>Indeed</h1>" }));
});

test.afterEach(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

const indeedTabs = () => ext.worker.evaluate(async () => (await chrome.tabs.query({})).filter((t) => /indeed\.com/.test(t.url || t.pendingUrl || "")).map((t) => ({ id: t.id, active: t.active })));

test("a check the app is waiting on shows on the panel's home, Open opens Indeed, Continue clears it", async () => {
  api.state.botHealth = { indeed: "needs_you", ziprecruiter: "ok" };
  const panel = await ext.context.newPage();
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html`);
  await ext.bg({ type: "botState" });
  const mine = await ext.context.newPage();
  await mine.goto(lab.url("/lab/classic.html"));
  await mine.bringToFront();

  await ext.bg({ type: "botPoll" }); // what the idle alarm does every minute
  // The panel's home (This page) shows the one row.
  await expect(panel.getByRole("button", { name: "This page", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(panel.getByTestId("bot-needs-you")).toHaveText("Indeed wants you to confirm it's you", { timeout: 15_000 });
  await expect(panel.getByTestId("bot-needs-you")).toHaveCount(1);

  await panel.getByRole("button", { name: "1 · Open Indeed" }).click();
  await expect.poll(async () => (await indeedTabs()).length, { timeout: 10_000 }).toBe(1);
  expect((await indeedTabs())[0].active).toBe(true);
  await expect(panel.getByTestId("bot-needs-you")).toHaveCount(1);
  // Pressed again (after going back to the user's page): the same Indeed tab, not a second one.
  await mine.bringToFront();
  await expect.poll(async () => (await indeedTabs())[0]?.active).toBe(false);
  await panel.getByRole("button", { name: "1 · Open Indeed" }).click();
  await expect.poll(async () => (await indeedTabs())[0]?.active, { timeout: 10_000 }).toBe(true);
  expect(await indeedTabs()).toHaveLength(1);

  await panel.getByRole("button", { name: "2 · Continue" }).click();
  await expect.poll(() => api.calls().some((c) => c.method === "POST" && c.path === "/v1/bots/health/indeed/continue")).toBe(true);
  await expect(panel.getByTestId("bot-needs-you")).toHaveCount(0);
  await expect(panel.getByTestId("bot-card")).toHaveCount(0);
  // Nothing was touched on any page.
  expect(lab.submissions).toEqual([]);
});

/** The panel and the user's page, with the app's idle look done: the row shows. */
async function rowShown() {
  api.state.botHealth = { indeed: "needs_you" };
  const panel = await ext.context.newPage();
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html`);
  await ext.bg({ type: "botState" });
  const mine = await ext.context.newPage();
  await mine.goto(lab.url("/lab/classic.html"));
  await mine.bringToFront();
  await ext.bg({ type: "botPoll" });
  await expect(panel.getByTestId("bot-needs-you")).toHaveCount(1, { timeout: 15_000 });
  return panel;
}

test("signing out takes the row away at once", async () => {
  const panel = await rowShown();
  await ext.bg({ type: "signOut" });
  await expect(panel.getByTestId("bot-needs-you")).toHaveCount(0, { timeout: 5_000 });
  expect(await ext.worker.evaluate(async () => (await chrome.storage.local.get("je_bot_state")).je_bot_state ?? null)).toBeNull();
});

test("Continue with no one signed in says to sign in, and the app is never asked", async () => {
  const panel = await rowShown();
  // The sign-in is gone (ran out) while the panel still shows the row.
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_token", "je_expires", "je_refresh"]));
  await panel.getByRole("button", { name: "2 · Continue" }).click();
  await expect(panel.getByText("Sign in to Job Catcher first.")).toBeVisible();
  expect(api.calls().some((c) => c.path === "/v1/bots/health/indeed/continue")).toBe(false);
  await panel.getByRole("button", { name: "1 · Open Indeed" }).click();
  await expect(panel.getByText("Sign in to Job Catcher first.")).toBeVisible();
  expect(await indeedTabs()).toHaveLength(0);
});

test("nothing shows while no check is waiting", async () => {
  api.state.botHealth = { indeed: "ok" };
  const panel = await ext.context.newPage();
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html`);
  await ext.bg({ type: "botState" });
  const mine = await ext.context.newPage();
  await mine.goto(lab.url("/lab/classic.html"));
  await mine.bringToFront();
  await ext.bg({ type: "botPoll" });
  await expect.poll(() => api.calls().some((c) => c.path === "/v1/bots/work")).toBe(true);
  await new Promise((r) => setTimeout(r, 1000));
  await expect(panel.getByTestId("bot-card")).toHaveCount(0);
});
