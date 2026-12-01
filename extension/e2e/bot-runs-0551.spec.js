// Job Catcher bot 0.55.1 fixes, in real Chromium: a run of several searches
// goes through every one of them in ONE tab and ONE "Job Catcher bot" group,
// a Stop in the app closes that tab at once, a worker Chrome restarted
// mid-run takes its tab back instead of opening a second one, and a page that
// never finishes loading is given up on so the run moves on.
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
  // Short waits and a 3 s page time limit: the test copy only (an app on this computer).
  ext = await launchExtension({ apiUrl: api.url, config: { BOT_TEST_PACE_MS: 100, BOT_TEST_LOAD_MS: 3000 } });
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
  page_limit: 3,
  posting_limit: 40,
  min_wait_ms_page: 8000,
  min_wait_ms_posting: 6000,
  status: "queued",
  ...more,
});

const reports = (kind) => api.calls().filter((c) => c.method === "POST" && new RegExp(`^/v1/bots/work/[^/]+/${kind}$`).test(c.path));
const orderOf = (call) => call.path.split("/")[4];

/**
 * An extension page that counts, every 50 ms, the bot's tabs (lab board pages
 * or anything in its group) and its groups, keeping the most seen at once.
 * It lives outside the worker, so it keeps counting across a worker restart.
 */
async function watchTabs() {
  const page = await ext.context.newPage();
  await page.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html`);
  await page.evaluate(() => {
    const seen = (self.__seen = { tabs: 0, groups: 0, now: { tabs: [], groups: 0 }, ever: [] });
    const look = async () => {
      const groups = await chrome.tabGroups.query({ title: "Job Catcher bot" });
      const ids = new Set(groups.map((g) => g.id));
      const tabs = (await chrome.tabs.query({})).filter((t) => ids.has(t.groupId) || /\/lab\/bot\//.test(t.url || t.pendingUrl || ""));
      seen.tabs = Math.max(seen.tabs, tabs.length);
      seen.groups = Math.max(seen.groups, groups.length);
      seen.now = { tabs: tabs.map((t) => t.id), groups: groups.length };
      for (const t of tabs) if (!seen.ever.includes(t.id)) seen.ever.push(t.id);
    };
    setInterval(() => look().catch(() => {}), 50);
  });
  return {
    page,
    seen: () => page.evaluate(() => self.__seen),
  };
}

/** The user's own tab, in front. */
async function userTab() {
  await ext.bg({ type: "botState" });
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/classic.html"));
  await page.bringToFront();
  return page;
}

test("a run of three searches reads every one in one tab and one group, then closes it", async () => {
  api.state.botOrders = [
    order("o1", "indeed", "/lab/bot/indeed-results.html", { page_limit: 1 }),
    order("o2", "indeed", "/lab/bot/indeed-results.html?again", { page_limit: 1 }),
    order("o3", "ziprecruiter", "/lab/bot/zip-p1.html"),
  ];
  api.state.botOpen = (body, o) => (o.site === "ziprecruiter" ? [0] : []);
  const tabs = await watchTabs();
  await userTab();

  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("done").map(orderOf), { timeout: 45_000 }).toEqual(["o1", "o2", "o3"]);
  // Each search's own counts: one results page each for Indeed, two for ZipRecruiter.
  const counts = Object.fromEntries(reports("done").map((c) => [orderOf(c), c.body.counts]));
  expect(counts.o1).toMatchObject({ pages: 1, rows: 3 });
  expect(counts.o2).toMatchObject({ pages: 1, rows: 3 });
  expect(counts.o3).toMatchObject({ pages: 2, rows: 3, postings: 2 });
  expect(api.state.botOrders.map((o) => o.status)).toEqual(["done", "done", "done"]);

  // Never more than one bot tab or group, and nothing left open at the end.
  await expect.poll(async () => (await tabs.seen()).now, { timeout: 10_000 }).toEqual({ tabs: [], groups: 0 });
  expect(await tabs.seen()).toMatchObject({ tabs: 1, groups: 1 });
});

test("Stop pressed in the app closes the bot's tab and group at once", async () => {
  api.state.botOrders = [order("o1", "ziprecruiter", "/lab/bot/zip-p1.html"), order("o2", "ziprecruiter", "/lab/bot/zip-p2.html")];
  // Hold the first rows answer: the bot is mid-search when the user presses Stop in the app.
  api.override("/v1/bots/work/o1/rows", { delay: 6000, body: { open: [0], dropped: [] } });
  const tabs = await watchTabs();
  await userTab();

  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("rows").length, { timeout: 15_000 }).toBe(1);
  expect((await tabs.seen()).now.tabs).toHaveLength(1);

  // The app's Stop (the server ends the run); Job Catcher hears within a moment.
  const stoppedAt = Date.now();
  await fetch(`${api.url}/v1/bots/runs/run-1/stop`, { method: "POST", headers: { Authorization: "Bearer test-token" } });
  await expect.poll(async () => (await tabs.seen()).now, { timeout: 4_000 }).toEqual({ tabs: [], groups: 0 });
  expect(Date.now() - stoppedAt).toBeLessThan(4_000);

  // Nothing more read or sent for the stopped run, and the tab stays closed.
  await new Promise((r) => setTimeout(r, 7000));
  expect(reports("posting")).toHaveLength(0);
  expect(reports("rows").map(orderOf)).toEqual(["o1"]);
  expect((await tabs.seen()).now).toEqual({ tabs: [], groups: 0 });
  expect(await tabs.seen()).toMatchObject({ tabs: 1, groups: 1 });
});

test("a search ended elsewhere ends only that search: the run goes on", async () => {
  api.state.botOrders = [order("o1", "ziprecruiter", "/lab/bot/zip-p1.html"), order("o2", "ziprecruiter", "/lab/bot/zip-p2.html")];
  api.state.botOpen = () => [];
  // Hold the first rows answer: meanwhile another computer finishes that search.
  api.override("/v1/bots/work/o1/rows", { delay: 5000, body: { open: [], dropped: [] } });
  const tabs = await watchTabs();
  await userTab();

  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("rows").length, { timeout: 15_000 }).toBe(1);
  api.state.botOrders[0].status = "done";

  // The next search is read and done; the run was never stopped here.
  await expect.poll(() => reports("done").map(orderOf), { timeout: 30_000 }).toEqual(["o2"]);
  expect(reports("rows").map(orderOf)).toEqual(["o1", "o2"]);
  expect(api.calls().some((c) => /\/stop$/.test(c.path))).toBe(false);
  expect(await tabs.page.evaluate(async () => (await chrome.storage.session.get("je_bot_live")).je_bot_live?.stopRun ?? null)).toBeNull();
  expect(await tabs.seen()).toMatchObject({ tabs: 1, groups: 1 });
  await expect.poll(async () => (await tabs.seen()).now, { timeout: 10_000 }).toEqual({ tabs: [], groups: 0 });
});

test("a worker Chrome restarts mid-run takes its tab back: never a second tab", async () => {
  api.state.botOrders = [order("o1", "ziprecruiter", "/lab/bot/zip-p1.html")];
  // Hold the first rows answer long enough to stop the worker mid-search.
  let held = true;
  api.override("/v1/bots/work/o1/rows", async (body) => {
    if (held) {
      held = false;
      await new Promise((r) => setTimeout(r, 3000));
    }
    return { body: { open: body.rows.length === 2 ? [0] : [], dropped: [] } };
  });
  const tabs = await watchTabs();
  await userTab();

  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("rows").length, { timeout: 15_000 }).toBe(1);
  const [first] = (await tabs.seen()).now.tabs;
  expect(first).toBeTruthy();

  // Chrome stops the worker (as it does after a while): its search dies half way.
  const cdp = await ext.context.newCDPSession(tabs.page);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  // A while later (its "working" mark gone stale), the next poll starts a fresh worker.
  await tabs.page.evaluate(() => chrome.storage.session.get("je_bot_live").then(({ je_bot_live: l }) => chrome.storage.session.set({ je_bot_live: { ...(l || {}), busyAt: 0 } })));
  await ext.bg({ type: "botPoll" });

  // The server hands the half-read search back: read again in the SAME tab, then done.
  await expect.poll(() => reports("done").map(orderOf), { timeout: 30_000 }).toEqual(["o1"]);
  const loads = reports("rows").map((c) => new URL(c.body.page_url).pathname);
  // Page 1 twice (the stopped worker's half, then again), then page 2.
  expect(loads).toEqual(["/lab/bot/zip-p1.html", "/lab/bot/zip-p1.html", "/lab/bot/zip-p2.html"]);
  expect(await tabs.seen()).toMatchObject({ tabs: 1, groups: 1, ever: [first] });
  await expect.poll(async () => (await tabs.seen()).now, { timeout: 10_000 }).toEqual({ tabs: [], groups: 0 });
});

test("a page that never finishes loading is given up on and the run moves on", async () => {
  api.state.botOrders = [order("o1", "indeed", "/lab/bot/never-loads.html"), order("o2", "ziprecruiter", "/lab/bot/zip-p2.html")];
  api.state.botOpen = () => [];
  const tabs = await watchTabs();
  await userTab();

  const asked = Date.now();
  await ext.bg({ type: "botPoll" });
  // The stuck search ends with its reason; the next one is read.
  await expect.poll(() => reports("problem").length, { timeout: 20_000 }).toBe(1);
  expect(reports("problem")[0].body).toMatchObject({ kind: "error", site: "indeed", page_shape: { page_timeout: true } });
  expect(orderOf(reports("problem")[0])).toBe("o1");
  await expect.poll(() => reports("done").map(orderOf), { timeout: 20_000 }).toEqual(["o2"]);
  expect(Date.now() - asked).toBeLessThan(25_000);
  expect(await tabs.seen()).toMatchObject({ tabs: 1, groups: 1 });
  await expect.poll(async () => (await tabs.seen()).now, { timeout: 10_000 }).toEqual({ tabs: [], groups: 0 });
});
