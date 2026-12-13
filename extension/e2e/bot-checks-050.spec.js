// Bots that don't stall (050 D), in real Chromium: a site check's tab is the
// user's and "Open the tab" always works (its page opens again if the tab was
// closed); Stop works from a check's card and ends its prompt and tab; a Stop
// in the app reaches the panel on the next idle look; boards a run left out
// show with why and a "Try it again". The bot never touches a check.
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
});

test.afterEach(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

const order = (id, site, page, more = {}) => ({
  id,
  run_id: "run-1",
  site,
  title: "help desk",
  search_url: lab.url(page),
  page_limit: 1,
  posting_limit: 40,
  min_wait_ms_page: 8000,
  min_wait_ms_posting: 6000,
  status: "queued",
  ...more,
});

const reports = (kind) => api.calls().filter((c) => c.method === "POST" && new RegExp(`^/v1/bots/work/[^/]+/${kind}$`).test(c.path));

async function openPanel() {
  const panel = await ext.context.newPage();
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html`);
  return panel;
}

async function userTab() {
  await ext.bg({ type: "botState" });
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/classic.html"));
  await page.bringToFront();
  return page;
}

const checkTabs = () =>
  ext.worker.evaluate(async () => (await chrome.tabs.query({})).filter((t) => /\/lab\/bot\/check\.html/.test(t.url || t.pendingUrl || "")).map((t) => ({ id: t.id, active: t.active, groupId: t.groupId })));

/** A run whose Indeed search lands on a check, left waiting for the user. */
async function checkWaiting(panel) {
  api.state.botOrders = [order("o1", "indeed", "/lab/bot/check.html")];
  await userTab();
  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("problem").length, { timeout: 20_000 }).toBe(1);
  await expect(panel.getByTestId("bot-needs-you")).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => (await checkTabs()).length).toBe(1);
}

test("Open the tab shows the check's tab, and opens its page again when that tab was closed", async () => {
  const panel = await openPanel();
  await checkWaiting(panel);
  const [first] = await checkTabs();
  expect(first.groupId).toBe(-1); // never in the bot's group

  await panel.getByRole("button", { name: "1 · Open Indeed" }).click();
  await expect.poll(async () => (await checkTabs())[0]?.active).toBe(true);

  // The user (or Chrome) closed it: Open the tab brings the check's page back, and it stays.
  await ext.worker.evaluate((id) => chrome.tabs.remove(id), first.id);
  await expect.poll(async () => (await checkTabs()).length).toBe(0);
  await panel.getByRole("button", { name: "1 · Open Indeed" }).click();
  await expect.poll(async () => (await checkTabs()).length, { timeout: 10_000 }).toBe(1);
  await new Promise((r) => setTimeout(r, 1500));
  const [again] = await checkTabs();
  expect(again).toMatchObject({ active: true, groupId: -1 });
  expect(again.id).not.toBe(first.id);
  await expect(panel.getByText("That tab was closed")).toHaveCount(0);
  // Nothing on the check was touched or sent.
  expect(lab.submissions).toEqual([]);
});

test("Stop run on a check's card ends the run, its prompt and its tab", async () => {
  const panel = await openPanel();
  await checkWaiting(panel);
  await panel.getByRole("button", { name: "Stop run" }).click();
  await expect.poll(() => api.calls().some((c) => c.path === "/v1/bots/runs/run-1/stop")).toBe(true);
  await expect(panel.getByTestId("bot-needs-you")).toHaveCount(0);
  await expect.poll(async () => (await checkTabs()).length, { timeout: 10_000 }).toBe(0);
  await expect(panel.getByTestId("bot-card")).toHaveCount(0);
});

test("a Stop in the app reaches the panel on the next idle look", async () => {
  const panel = await openPanel();
  await checkWaiting(panel);
  // Stopped in the web app: the run's searches stop and the site is fine again.
  for (const o of api.state.botOrders) o.status = "stopped";
  api.state.botHealth.indeed = "ok";
  await ext.bg({ type: "botPoll" }); // what the idle alarm does every minute
  await expect(panel.getByTestId("bot-needs-you")).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(async () => (await checkTabs()).length, { timeout: 10_000 }).toBe(0);
});

test("a board the run left out shows with why, and Try it again hands it back", async () => {
  api.state.botOrders = [order("o1", "indeed", "/lab/bot/indeed-results.html")];
  api.state.botSkipped = [{ run_id: "run-1", site: "ziprecruiter", why: "waiting for you to clear a check", retry: true }];
  // Indeed's search holds a moment, so the run is still going when the panel looks.
  api.override("/v1/bots/work/o1/rows", { delay: 4000, body: { open: [], dropped: [] } });
  const panel = await openPanel();
  await userTab();
  await ext.bg({ type: "botPoll" });
  await expect(panel.getByTestId("bot-skipped")).toHaveText(/ZipRecruiter was left out of this run: waiting for you to clear a check\./, { timeout: 15_000 });
  await panel.getByRole("button", { name: "Try it again" }).click();
  await expect.poll(() => api.calls().some((c) => c.path === "/v1/bots/health/ziprecruiter/continue")).toBe(true);
  await expect(panel.getByTestId("bot-skipped")).toHaveCount(0);
});
