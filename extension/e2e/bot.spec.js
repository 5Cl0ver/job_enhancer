// The browser bot in real Chromium (spec 046 C): the fake server hands work
// orders, the lab serves board-shaped pages. Waits are shortened through the
// test copy's config (an app on this computer only); everything else is the
// shipped code.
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
  page_limit: 3,
  posting_limit: 40,
  min_wait_ms_page: 8000,
  min_wait_ms_posting: 6000,
  status: "queued",
  ...more,
});

const reports = (kind) => api.calls().filter((c) => c.method === "POST" && new RegExp(`^/v1/bots/work/[^/]+/${kind}$`).test(c.path));
const orderOf = (call) => call.path.split("/")[4];

/** The panel (opened first, so the user's own page can be the active tab after). */
async function openPanel() {
  const panel = await ext.context.newPage();
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html`);
  return panel;
}

/** The user's own tab, in front, with tab switches recorded in the worker. */
async function userTab() {
  await ext.bg({ type: "botState" }); // the test's own messenger page, opened before the user's
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/classic.html"));
  await page.bringToFront();
  await ext.worker.evaluate(() => {
    self.__activated = [];
    chrome.tabs.onActivated.addListener((info) => self.__activated.push(info.tabId));
  });
  return page;
}

const botTabs = () =>
  ext.worker.evaluate(async () => (await chrome.tabs.query({})).filter((t) => /\/lab\/bot\//.test(t.url || "")).map((t) => ({ id: t.id, url: t.url, active: t.active, groupId: t.groupId })));

test("reads a results page, its postings, the next page, then is done — never in the user's tab", async () => {
  api.state.botOrders = [order("o1", "ziprecruiter", "/lab/bot/zip-p1.html")];
  // The server opens the first row of page 1 (the other is "too senior") and every row of page 2.
  api.state.botOpen = (body) => (body.rows.length === 2 ? [0] : body.rows.map((_, i) => i));
  // Slow the first rows answer a little, to see the bot at work.
  let seenAtWork = null;
  api.override("/v1/bots/work/o1/rows", async (body) => {
    if (!seenAtWork) {
      seenAtWork = {
        tabs: await botTabs(),
        groups: await ext.worker.evaluate(async () => (await chrome.tabGroups.query({})).map((g) => g.title)),
      };
      await new Promise((r) => setTimeout(r, 1500));
    }
    const open = api.state.botOpen(body);
    return { body: { open, dropped: [] } };
  });
  const panel = await openPanel();
  const mine = await userTab();
  const myTabId = await ext.tabIdOf(mine);

  await ext.bg({ type: "botPoll" });
  await expect(panel.getByTestId("bot-line")).toHaveText(/Reading ZipRecruiter — page 1 of 3 · 2 rows/, { timeout: 15_000 });
  await expect(panel.getByText("I never apply and never sneak past a site.")).toBeVisible();
  await expect.poll(() => reports("done").length, { timeout: 30_000 }).toBe(1);

  // Two results pages, in order, with what each card shows.
  const rows = reports("rows");
  expect(rows.map((c) => new URL(c.body.page_url).pathname)).toEqual(["/lab/bot/zip-p1.html", "/lab/bot/zip-p2.html"]);
  expect(rows[0].body.rows[0]).toMatchObject({ title: "Help Desk Analyst", company: "Quillfeather Supply", pay: "$24 - $30/hr", posted: "Posted today" });
  expect(rows[0].body.next_url).toBe(lab.url("/lab/bot/zip-p2.html"));
  // Only the postings the server asked for, read with Job Catcher's extractor.
  const postings = reports("posting");
  expect(postings.map((c) => c.body.capture.title)).toEqual(["Help Desk Analyst", "Desktop Support Technician"]);
  expect(postings[0].body.capture).toMatchObject({ company: "Quillfeather Supply" });
  expect(postings[0].body.capture.description).toContain("laptops, printers");
  expect(reports("done")[0].body.counts).toEqual({ pages: 2, rows: 3, postings: 2, unread: 0 });

  // Its own labeled tab, in the background; the user's tab stayed in front.
  expect(seenAtWork.tabs).toHaveLength(1);
  expect(seenAtWork.tabs[0].active).toBe(false);
  expect(seenAtWork.groups).toContain("Job Catcher bot");
  expect(await ext.worker.evaluate(() => self.__activated)).toEqual([]);
  expect(await ext.worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id)).toBe(myTabId);
  // The tab closes when the work is done, and nothing was submitted anywhere.
  await expect.poll(async () => (await botTabs()).length).toBe(0);
  expect(lab.submissions).toEqual([]);
  await expect(panel.getByTestId("bot-card")).toHaveCount(0);
});

test("a site check pauses that site, nothing on it is touched, and Continue picks it back up", async () => {
  api.state.botOrders = [order("o1", "indeed", "/lab/bot/check.html"), order("o2", "ziprecruiter", "/lab/bot/zip-p2.html")];
  const panel = await openPanel();
  await userTab();

  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("problem").length, { timeout: 20_000 }).toBe(1);
  expect(reports("problem")[0].body).toMatchObject({ kind: "check", site: "indeed", page_shape: { check: "cloudflare" } });
  // The other site carries on meanwhile.
  await expect.poll(() => reports("done").map(orderOf), { timeout: 20_000 }).toEqual(["o2"]);
  expect(reports("done").map(orderOf)).not.toContain("o1");

  // The check's tab is left for the user, untouched.
  const checkPage = ext.context.pages().find((p) => p.url().includes("/lab/bot/check.html"));
  expect(checkPage).toBeTruthy();
  expect(await checkPage.evaluate(() => ({ clicked: document.body.dataset.clicked || null, touched: document.body.dataset.touched || null }))).toEqual({ clicked: null, touched: null });
  expect(lab.submissions).toEqual([]);

  // The panel asks the user.
  await expect(panel.getByTestId("bot-needs-you")).toHaveText("Indeed wants you to confirm it's you — open the tab, do it, then press Continue.");
  expect(api.state.botOrders[0].status).toBe("waiting");

  // Nothing happens on that site until the user says so.
  expect(reports("rows").map(orderOf)).toEqual(["o2"]);

  // The user does the check (the page is fine now) and presses Continue: the site is read again.
  Object.assign(api.state.botOrders[0], { search_url: lab.url("/lab/bot/indeed-results.html"), page_limit: 1 });
  api.state.botOpen = () => [];
  await panel.getByRole("button", { name: "Continue" }).click();
  await expect(panel.getByTestId("bot-needs-you")).toHaveCount(0);
  expect(api.calls().some((c) => c.path === "/v1/bots/health/indeed/continue")).toBe(true);
  await expect.poll(() => reports("done").map(orderOf), { timeout: 20_000 }).toEqual(["o2", "o1"]);
  expect(reports("rows").map(orderOf)).toEqual(["o2", "o1"]);
  expect(reports("rows")[1].body.rows.map((r) => r.title)).toEqual(["Help Desk Technician II", "Senior IT Manager", "IT Support Specialist"]);
});

test("a page that stops reading right skips that site, reports its structure, and the run goes on", async () => {
  api.state.botOrders = [order("o1", "indeed", "/lab/bot/indeed-changed.html"), order("o2", "ziprecruiter", "/lab/bot/zip-p2.html")];
  await userTab();

  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("done").map(orderOf), { timeout: 30_000 }).toEqual(["o2"]);
  const problems = reports("problem");
  expect(problems).toHaveLength(1);
  expect(problems[0].body).toMatchObject({ kind: "not_reading", site: "indeed", page_shape: { has_count: true } });
  // Structure only: no word of the page.
  expect(JSON.stringify(problems[0].body.page_shape)).not.toMatch(/Help Desk|Quillfeather|Larkspur|Harborview/);
  expect(reports("rows").map(orderOf)).toEqual(["o2"]);
});

test("the daily limit stops a site for the day, across runs", async () => {
  // Earlier today another run opened 39 of ZipRecruiter's 40.
  await ext.worker.evaluate(() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return chrome.storage.local.set({ je_bot_daily: { day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, sites: { ziprecruiter: 39 } } });
  });
  api.state.botOrders = [order("o1", "ziprecruiter", "/lab/bot/zip-p1.html"), order("o2", "ziprecruiter", "/lab/bot/zip-p1.html", { run_id: "run-2" })];
  const panel = await openPanel();
  await userTab();

  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("done").length, { timeout: 30_000 }).toBe(2);
  expect(reports("posting")).toHaveLength(1); // the one left today
  const [first, second] = reports("done");
  expect(first.body.counts).toMatchObject({ postings: 1, limit_reached: 1 });
  // The next search doesn't even open the site.
  expect(second.body.counts).toEqual({ pages: 0, rows: 0, postings: 0, unread: 0, limit_reached: 1 });
  expect(reports("rows").map(orderOf)).toEqual(["o1"]);
  const daily = await ext.worker.evaluate(async () => (await chrome.storage.local.get("je_bot_daily")).je_bot_daily);
  expect(daily.sites.ziprecruiter).toBe(40);
  // Stop shows only while a run is going; the limit is said in plain words
  // here (050: the card stays for it) and in the app (run log).
  await expect(panel.getByTestId("bot-card")).toContainText("ZipRecruiter: today's limit is reached. It carries on tomorrow.");
  await expect(panel.getByRole("button", { name: "Stop" })).toHaveCount(0);
});

test("Stop ends the run and closes the bot's tab", async () => {
  api.state.botOrders = [order("o1", "ziprecruiter", "/lab/bot/zip-p1.html"), order("o2", "ziprecruiter", "/lab/bot/zip-p2.html")];
  // Hold the first rows answer so the user can press Stop mid-run.
  api.override("/v1/bots/work/o1/rows", { delay: 4000, body: { open: [0], dropped: [] } });
  const panel = await openPanel();
  await userTab();

  await ext.bg({ type: "botPoll" });
  await expect(panel.getByTestId("bot-line")).toHaveText(/page 1 of 3 · 2 rows/, { timeout: 15_000 });
  await panel.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => api.calls().some((c) => c.path === "/v1/bots/runs/run-1/stop")).toBe(true);
  await expect.poll(async () => (await botTabs()).length, { timeout: 15_000 }).toBe(0);
  // Nothing more was read or sent for the stopped run.
  expect(reports("posting")).toHaveLength(0);
  expect(reports("rows").map(orderOf)).toEqual(["o1"]);
  await expect(panel.getByTestId("bot-card")).toHaveCount(0);
  // The Stop is kept where a restarted worker finds it.
  expect(await ext.worker.evaluate(async () => (await chrome.storage.session.get("je_bot_live")).je_bot_live?.stopRun)).toBe("run-1");
});

/** Every page the bot's tab loaded, in order (lab pages and anything else). */
async function watchBotLoads() {
  await ext.worker.evaluate(() => {
    self.__loads = [];
    chrome.tabs.onUpdated.addListener((id, info, tab) => {
      if (info.status === "loading" && tab.url) self.__loads.push({ at: Date.now(), url: tab.url });
    });
  });
  return () => ext.worker.evaluate(() => self.__loads);
}

test("a wait before every page load, the first page and the next search too", async () => {
  // Two searches whose pages are empty: nothing to open, only waits between loads.
  api.state.botOrders = [order("o1", "indeed", "/lab/blank-frame.html"), order("o2", "indeed", "/lab/blank-frame.html?again")];
  await userTab();
  const loads = await watchBotLoads();
  const asked = Date.now();
  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("done").length, { timeout: 20_000 }).toBe(2);
  const seen = (await loads()).filter((l) => l.url.includes("/lab/blank-frame.html"));
  expect(seen).toHaveLength(2);
  // The tests' copy waits 100 ms where users wait 8–15 s: a wait before the first load…
  expect(seen[0].at - asked).toBeGreaterThanOrEqual(100);
  // …and between searches, never back to back.
  expect(seen[1].at - seen[0].at).toBeGreaterThanOrEqual(100);
  const pages = await ext.worker.evaluate(async () => (await chrome.storage.local.get("je_bot_daily_pages")).je_bot_daily_pages);
  expect(pages.sites.indeed).toBe(2);
});

test("the daily cap on results pages stops a site, empty searches included", async () => {
  await ext.worker.evaluate(() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return chrome.storage.local.set({ je_bot_daily_pages: { day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, sites: { ziprecruiter: 29 } } });
  });
  // The one page left today is read; the next page and the next search are not.
  api.state.botOrders = [order("o1", "ziprecruiter", "/lab/bot/zip-p1.html"), order("o2", "ziprecruiter", "/lab/bot/zip-p2.html")];
  api.state.botOpen = () => [];
  await userTab();
  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("done").length, { timeout: 20_000 }).toBe(2);
  expect(reports("rows").map((c) => new URL(c.body.page_url).pathname)).toEqual(["/lab/bot/zip-p1.html"]);
  const [first, second] = reports("done");
  expect(first.body.counts).toMatchObject({ pages: 1, limit_reached: 1 });
  expect(second.body.counts).toMatchObject({ pages: 0, limit_reached: 1 });
});

test("the user going to the bot's tab makes it theirs: never closed, and the bot stops for now", async () => {
  api.state.botOrders = [order("o1", "ziprecruiter", "/lab/bot/zip-p1.html"), order("o2", "ziprecruiter", "/lab/bot/zip-p2.html")];
  // While the server answers the rows, the user clicks the bot's tab.
  api.override("/v1/bots/work/o1/rows", async () => {
    const [tab] = await botTabs();
    await ext.worker.evaluate((id) => chrome.tabs.update(id, { active: true }), tab.id);
    return { body: { open: [0], dropped: [] } };
  });
  await userTab();
  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("done").map(orderOf), { timeout: 20_000 }).toEqual(["o1"]);
  expect(reports("done")[0].body.counts).toMatchObject({ user_on_tab: 1 });
  // No posting opened in the user's tab, the next search not started, the tab still there and out of the bot's group.
  expect(reports("posting")).toHaveLength(0);
  expect(api.state.botOrders[1].status).toBe("queued");
  const tabs = await botTabs();
  expect(tabs).toHaveLength(1);
  expect(tabs[0].active).toBe(true);
  expect(tabs[0].groupId).toBe(-1);
  expect(new URL(tabs[0].url).pathname).toBe("/lab/bot/zip-p1.html");
});

test("a tab a stopped worker left behind is closed at the next poll, only if it's still the bot's", async () => {
  const left = await ext.worker.evaluate(async (url) => {
    const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    const bot = await chrome.tabs.create({ windowId: win.id, url, active: false });
    const groupId = await chrome.tabs.group({ tabIds: [bot.id] });
    await chrome.tabGroups.update(groupId, { title: "Job Catcher bot" });
    await chrome.storage.session.set({ je_bot_live: { tabId: bot.id, stopRun: null, busyAt: 0 } });
    return bot.id;
  }, lab.url("/lab/bot/zip-p2.html"));
  await userTab();
  await ext.bg({ type: "botPoll" });
  await expect.poll(() => ext.worker.evaluate(async (id) => !!(await chrome.tabs.get(id).catch(() => null)), left)).toBe(false);

  // A remembered tab the user has since taken (not in the group) is left alone.
  const theirs = await ext.worker.evaluate(async (url) => {
    const t = await chrome.tabs.create({ url, active: false });
    await chrome.storage.session.set({ je_bot_live: { tabId: t.id, stopRun: null, busyAt: 0 } });
    return t.id;
  }, lab.url("/lab/bot/zip-p2.html"));
  await ext.bg({ type: "botPoll" });
  await new Promise((r) => setTimeout(r, 1000));
  expect(await ext.worker.evaluate(async (id) => !!(await chrome.tabs.get(id).catch(() => null)), theirs)).toBe(true);
});

test("never goes off the board: an off-site search, row or next page is dropped", async () => {
  api.state.botOrders = [
    { ...order("o1", "indeed", "/x"), search_url: "https://elsewhere.example/jobs?q=help" },
    order("o2", "ziprecruiter", "/lab/bot/zip-offsite.html"),
  ];
  await userTab();
  const loads = await watchBotLoads();
  await ext.bg({ type: "botPoll" });
  await expect.poll(() => reports("done").length, { timeout: 20_000 }).toBe(2);
  expect(reports("done")[0].body.counts).toMatchObject({ off_site: 1, pages: 0 });
  // Only the on-site row was sent; the off-site next page was never followed.
  const rows = reports("rows");
  expect(rows).toHaveLength(1);
  expect(rows[0].body.rows.map((r) => r.title)).toEqual(["Help Desk Analyst"]);
  expect(rows[0].body.next_url).toBeNull();
  expect((await loads()).some((l) => l.url.includes("elsewhere.example"))).toBe(false);
});
