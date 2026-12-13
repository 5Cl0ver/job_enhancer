// The bot runner's site checks and Stop (050 D), on a fake Chrome and a fake
// app: a check is saved and its tab let go of BEFORE the app hears; "Open the
// tab" opens the check's page again when its tab is gone; a check is cleared
// only for its own run and when the app says the site is fine; a Stop (or the
// app saying the run is over) ends the run's checks and closes their tabs
// unless the user is looking at one.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBotRunner } from "../../src/bot/runner.js";
import { fakeApp, fakeChrome, reply } from "./fake-chrome.js";

const SEARCH = "https://www.indeed.com/jobs?q=help+desk";
const order = (more = {}) => ({ id: "o1", run_id: "run-1", site: "indeed", title: "help desk", search_url: SEARCH, page_limit: 1, posting_limit: 40, ...more });

let fake;
beforeEach(() => {
  fake = null;
});
afterEach(() => {
  delete globalThis.chrome;
});

function setup({ read, routes }) {
  fake = fakeChrome({ read });
  globalThis.chrome = fake.chrome;
  const app = fakeApp(routes);
  const runner = createBotRunner({ api: app.api, sleep: async () => {}, testPaceMs: 0, testLoadMs: 2000 });
  return { runner, app };
}

/** The app hands out `orders` once each, then nothing; `status` rides along. */
function handOut(orders, status = { runs: ["run-1"], sites: {}, skipped: [] }) {
  const left = [...orders];
  return () => ({ order: left.shift() || null, ...(typeof status === "function" ? status() : status) });
}

describe("a site check", () => {
  it("is saved with its page and run, and its tab let go of, before the app hears", async () => {
    let seenAtReport = null;
    const { runner } = setup({
      read: () => ({ check: { kind: "verify" } }),
      routes: {
        "GET /v1/bots/work": handOut([order()]),
        "GET /v1/bots/work/o1": { going: true, run_going: true },
        "POST /v1/bots/work/o1/problem": async () => {
          const check = fake.state().needsYou?.indeed;
          const tab = check && fake.tabs.get(check.tabId);
          const live = (await fake.chrome.storage.session.get("je_bot_live")).je_bot_live;
          seenAtReport = { check, groupId: tab?.groupId, botTab: live?.tabId ?? null };
          return { site: "indeed", status: "check" };
        },
      },
    });
    fake.userTab();
    await runner.poll();
    expect(seenAtReport.check).toMatchObject({ url: SEARCH, run_id: "run-1", reported: false });
    expect(seenAtReport.check.tabId).toEqual(expect.any(Number));
    expect(seenAtReport.groupId).toBe(-1); // out of the bot's group already
    expect(seenAtReport.botTab).toBeNull(); // no longer the bot's tab
    // Heard: marked so, and the tab is still there after the run's tidy-up.
    const check = fake.state().needsYou.indeed;
    expect(check.reported).toBe(true);
    expect(fake.tabs.has(check.tabId)).toBe(true);
  });

  it("is let go of even when Chrome refuses the first try", async () => {
    const { runner } = setup({
      read: () => ({ check: { kind: "captcha" } }),
      routes: { "GET /v1/bots/work": handOut([order()]), "POST /v1/bots/work/o1/problem": { site: "indeed" } },
    });
    fake.userTab();
    fake.chrome.__failUngroup = 1;
    await runner.poll();
    const { tabId } = fake.state().needsYou.indeed;
    expect(fake.tabs.get(tabId).groupId).toBe(-1);
  });
});

describe("Open the tab", () => {
  it("shows the check's tab, out of the bot's group", async () => {
    const { runner } = setup({ routes: {} });
    const mine = fake.userTab();
    const left = fake.userTab("https://www.indeed.com/jobs?q=x", false);
    fake.setState({ needsYou: { indeed: { message: "m", tabId: left, url: SEARCH, run_id: "run-1", at: Date.now() } } });
    expect(await runner.openTab("indeed")).toEqual({ ok: true });
    expect(fake.tabs.get(left).active).toBe(true);
    expect(fake.tabs.get(mine).active).toBe(false);
    expect(fake.calls.some(([n]) => n === "tabs.create")).toBe(false);
  });

  it("opens the check's page again when its tab is gone, and remembers the new tab", async () => {
    const { runner } = setup({ routes: {} });
    fake.userTab();
    fake.setState({ needsYou: { indeed: { message: "m", tabId: 999, url: SEARCH, run_id: "run-1", at: Date.now() } } });
    expect(await runner.openTab("indeed")).toEqual({ ok: true });
    const made = fake.calls.find(([n]) => n === "tabs.create");
    expect(made[1]).toEqual({ url: SEARCH, active: true });
    const { tabId } = fake.state().needsYou.indeed;
    expect(tabId).not.toBe(999);
    expect(fake.tabs.get(tabId)).toMatchObject({ url: SEARCH, active: true, groupId: -1 });
  });

  it("never opens an address off the board", async () => {
    const { runner } = setup({ routes: {} });
    fake.setState({ needsYou: { indeed: { message: "m", tabId: 999, url: "https://elsewhere.example/x", run_id: "run-1", at: Date.now() } } });
    expect((await runner.openTab("indeed")).ok).toBe(false);
    expect(fake.calls.some(([n]) => n === "tabs.create")).toBe(false);
  });
});

describe("keeping checks in step with the app", () => {
  const results = () => ({ rows: [] });

  it("another run's search of the site never clears the check", async () => {
    const { runner } = setup({
      read: results,
      routes: { "GET /v1/bots/work": handOut([order({ id: "o2", run_id: "run-2" })], { runs: ["run-1", "run-2"], sites: { indeed: "ok" }, skipped: [] }), "POST /v1/bots/work/o2/done": { done: true } },
    });
    fake.userTab();
    const left = fake.userTab(SEARCH, false);
    fake.setState({ needsYou: { indeed: { message: "m", tabId: left, url: SEARCH, run_id: "run-1", at: Date.now(), reported: false } } });
    await runner.poll();
    expect(fake.state().needsYou.indeed).toBeTruthy();
  });

  it("the check's own run handed back with the site fine clears it", async () => {
    const { runner } = setup({
      read: results,
      routes: { "GET /v1/bots/work": handOut([order()], { runs: ["run-1"], sites: { indeed: "ok" }, skipped: [] }), "POST /v1/bots/work/o1/done": { done: true } },
    });
    fake.userTab();
    fake.setState({ needsYou: { indeed: { message: "m", tabId: null, url: SEARCH, run_id: "run-1", at: Date.now(), reported: true } } });
    await runner.poll();
    expect(fake.state().needsYou.indeed).toBeUndefined();
  });

  it("a check whose run is over goes, its tab closed unless the user is on it", async () => {
    const { runner } = setup({ routes: { "GET /v1/bots/work": handOut([], { runs: [], sites: { indeed: "ok", ziprecruiter: "ok" }, skipped: [] }) } });
    const looking = fake.userTab(SEARCH, true);
    const behind = fake.userTab("https://www.ziprecruiter.com/jobs-search?search=x", false);
    fake.setState({
      needsYou: {
        indeed: { message: "m", tabId: looking, url: SEARCH, run_id: "run-1", at: Date.now(), reported: true },
        ziprecruiter: { message: "m", tabId: behind, url: null, run_id: "run-1", at: Date.now(), reported: true },
      },
    });
    await runner.poll(); // the idle alarm's poll
    expect(fake.state().needsYou).toEqual({});
    expect(fake.tabs.has(looking)).toBe(true);
    expect(fake.tabs.has(behind)).toBe(false);
    expect((await runner.view()).needsYou).toEqual([]);
  });

  it("a check not yet heard by the app stays while its run goes on", async () => {
    const { runner } = setup({ routes: { "GET /v1/bots/work": handOut([], { runs: ["run-1"], sites: { indeed: "ok" }, skipped: [] }) } });
    fake.userTab();
    fake.setState({ needsYou: { indeed: { message: "m", tabId: null, url: SEARCH, run_id: "run-1", at: Date.now(), reported: false } } });
    await runner.poll();
    expect(fake.state().needsYou.indeed).toBeTruthy();
  });

  it("boards a running run left out show in the panel, with why", async () => {
    const skipped = [{ run_id: "run-1", site: "ziprecruiter", why: "waiting for you to clear a check", retry: true }];
    const { runner } = setup({ routes: { "GET /v1/bots/work": handOut([], { runs: ["run-1"], sites: { ziprecruiter: "not_reading" }, skipped }) } });
    fake.userTab();
    await runner.poll();
    expect((await runner.view()).skipped).toEqual([{ site: "ziprecruiter", label: "ZipRecruiter", why: "waiting for you to clear a check", retry: true, runId: "run-1" }]);
  });
});

describe("a check the app still waits on (082 D)", () => {
  const waiting = { runs: [], sites: { indeed: "needs_you", ziprecruiter: "ok" }, skipped: [{ run_id: "run-1", site: "indeed", why: "waiting for you to clear a check", retry: true }] };

  it("shows as a needs-you row though this side has no check of its own, and not as left out", async () => {
    const { runner } = setup({ routes: { "GET /v1/bots/work": handOut([], waiting) } });
    fake.userTab();
    await runner.poll();
    const view = await runner.view();
    expect(view.needsYou).toEqual([{ site: "indeed", label: "Indeed", message: expect.any(String), tabId: null, runId: null }]);
    expect(view.skipped).toEqual([]);
  });

  it("Open opens the board itself in front", async () => {
    const { runner } = setup({ routes: { "GET /v1/bots/work": handOut([], waiting) } });
    fake.userTab();
    await runner.poll();
    expect(await runner.openTab("indeed")).toEqual({ ok: true });
    expect(fake.calls.find(([n]) => n === "tabs.create")[1]).toEqual({ url: "https://www.indeed.com/", active: true });
    // A site the app isn't waiting on opens nothing.
    expect((await runner.openTab("ziprecruiter")).ok).toBe(false);
  });

  it("Open shows a board tab already open instead of a new one", async () => {
    const { runner } = setup({ routes: { "GET /v1/bots/work": handOut([], waiting) } });
    fake.userTab();
    const there = fake.userTab("https://www.indeed.com/jobs?q=x", false);
    await runner.poll();
    expect(await runner.openTab("indeed")).toEqual({ ok: true });
    expect(fake.tabs.get(there).active).toBe(true);
    expect(fake.calls.some(([n]) => n === "tabs.create")).toBe(false);
  });

  it("signed out: Continue and Open say to sign in first", async () => {
    const { runner } = setup({ routes: { "GET /v1/bots/work": handOut([], waiting), "POST /v1/bots/health/indeed/continue": reply(401) } });
    fake.userTab();
    await runner.poll();
    expect(await runner.resume("indeed")).toEqual({ ok: false, error: "Sign in to Job Catcher first." });
  });

  it("forget (sign out) drops every check", async () => {
    const { runner } = setup({ routes: { "GET /v1/bots/work": handOut([], waiting) } });
    fake.userTab();
    await runner.poll();
    await runner.forget();
    expect((await runner.view()).needsYou).toEqual([]);
  });

  it("Continue tells the app and the row goes", async () => {
    const { runner, app } = setup({ routes: { "GET /v1/bots/work": handOut([], waiting), "POST /v1/bots/health/indeed/continue": { site: "indeed", status: "ok" } } });
    fake.userTab();
    await runner.poll();
    expect(await runner.resume("indeed")).toEqual({ ok: true });
    expect(app.seen.some((c) => c.method === "POST" && c.path === "/v1/bots/health/indeed/continue")).toBe(true);
    expect((await runner.view()).needsYou).toEqual([]);
  });

  it("Dismiss hides it while the app still waits; a later check shows again", async () => {
    let sites = { indeed: "needs_you" };
    const { runner } = setup({ routes: { "GET /v1/bots/work": () => ({ order: null, runs: [], sites, skipped: [] }) } });
    fake.userTab();
    await runner.poll();
    await runner.dismiss("indeed");
    await runner.poll();
    expect((await runner.view()).needsYou).toEqual([]);
    sites = { indeed: "ok" };
    await runner.poll();
    sites = { indeed: "needs_you" };
    await runner.poll();
    expect((await runner.view()).needsYou.map((s) => s.site)).toEqual(["indeed"]);
  });
});

describe("Stop", () => {
  it("works while only a check waits: the run's checks go and their tabs close unless the user is on one", async () => {
    const { runner, app } = setup({ routes: { "POST /v1/bots/runs/run-1/stop": { status: "stopped" } } });
    const looking = fake.userTab(SEARCH, true);
    const behind = fake.userTab("https://www.ziprecruiter.com/jobs-search?search=x", false);
    const other = fake.userTab("https://www.indeed.com/jobs?q=y", false);
    fake.setState({
      needsYou: {
        indeed: { message: "m", tabId: looking, url: SEARCH, run_id: "run-1", at: Date.now() },
        ziprecruiter: { message: "m", tabId: behind, url: null, run_id: "run-1", at: Date.now() },
        linkedin: { message: "m", tabId: other, url: null, run_id: "run-2", at: Date.now() },
      },
    });
    expect(await runner.stop(null)).toEqual({ ok: true });
    expect(app.seen.some((c) => c.method === "POST" && c.path === "/v1/bots/runs/run-1/stop")).toBe(true);
    expect(Object.keys(fake.state().needsYou)).toEqual(["linkedin"]);
    expect(fake.tabs.has(looking)).toBe(true);
    expect(fake.tabs.has(behind)).toBe(false);
    expect(fake.tabs.has(other)).toBe(true);
  });

  it("Dismiss only stops showing the check", async () => {
    const { runner } = setup({ routes: {} });
    const left = fake.userTab(SEARCH, false);
    fake.setState({ needsYou: { indeed: { message: "m", tabId: left, url: SEARCH, run_id: "run-1", at: Date.now() } } });
    expect(await runner.dismiss("indeed")).toEqual({ ok: true });
    expect(fake.state().needsYou).toEqual({});
    expect(fake.tabs.has(left)).toBe(true);
  });
});

describe("review fixes (050 D)", () => {
  it("a fresh check stays shown though the app's last word said the site was fine", async () => {
    let asked = 0;
    const { runner } = setup({
      read: () => ({ check: { kind: "verify" } }),
      routes: {
        // First answer: the order, with Indeed fine. After that the app can't be reached.
        "GET /v1/bots/work": () => (asked++ === 0 ? { order: order(), runs: ["run-1"], sites: { indeed: "ok" }, skipped: [] } : reply(503)),
        "POST /v1/bots/work/o1/problem": { site: "indeed", status: "check" },
      },
    });
    fake.userTab();
    await runner.poll();
    expect(fake.state().needsYou.indeed.reported).toBe(true);
    expect((await runner.view()).needsYou.map((s) => s.site)).toEqual(["indeed"]);
  });

  it("a check tab the user took somewhere else is never closed with its run", async () => {
    const { runner } = setup({ routes: { "GET /v1/bots/work": handOut([], { runs: [], sites: {}, skipped: [] }) } });
    fake.userTab();
    const moved = fake.userTab("https://news.example.com/story", false);
    const still = fake.userTab(SEARCH, false);
    fake.setState({
      needsYou: {
        indeed: { message: "m", tabId: moved, url: SEARCH, run_id: "run-1", at: Date.now(), reported: true },
        ziprecruiter: { message: "m", tabId: still, url: null, run_id: "run-1", at: Date.now(), reported: true },
      },
    });
    // ZipRecruiter's tab is still on ZipRecruiter: it closes with its run.
    fake.tabs.get(still).url = "https://www.ziprecruiter.com/jobs-search?search=x";
    await runner.poll();
    expect(fake.state().needsYou).toEqual({});
    expect(fake.tabs.has(moved)).toBe(true);
    expect(fake.tabs.has(still)).toBe(false);
  });

  it("a Stop the app never heard is sent again when that run hands out a search, which is never read", async () => {
    let stops = 0;
    const { runner, app } = setup({
      read: () => ({ rows: [] }),
      routes: {
        "POST /v1/bots/runs/run-1/stop": () => (stops++ === 0 ? reply(503) : { status: "stopped" }),
        "GET /v1/bots/work": handOut([order()]),
      },
    });
    fake.userTab();
    fake.setState({ run: { run_id: "run-1" } });
    expect((await runner.stop("run-1")).ok).toBe(false);
    await runner.poll();
    expect(stops).toBe(2);
    expect(fake.calls.some(([n]) => n === "tabs.create")).toBe(false); // the search was never opened
    expect(app.seen.some((c) => /\/work\/o1\//.test(c.path))).toBe(false);
    expect((await fake.chrome.storage.session.get("je_bot_live")).je_bot_live.stopUnsent).toBe(false);
  });

  it("two quick presses of Open the tab open one tab", async () => {
    const { runner } = setup({ routes: {} });
    fake.userTab();
    fake.setState({ needsYou: { indeed: { message: "m", tabId: 999, url: SEARCH, run_id: "run-1", at: Date.now() } } });
    await Promise.all([runner.openTab("indeed"), runner.openTab("indeed")]);
    expect(fake.calls.filter(([n]) => n === "tabs.create")).toHaveLength(1);
  });
});

describe("progress", () => {
  it("says which job of how many it is opening", async () => {
    const seen = [];
    const rows = [0, 1, 2].map((n) => ({ title: `Help Desk ${n}`, company: "Quillfeather Supply", url: `https://www.indeed.com/viewjob?jk=a${n}` }));
    const { runner } = setup({
      read: (url, what) => (what === "results" ? { rows, nextUrl: null, total: 3 } : what === "posting" ? { posting: { capture: { title: "Help Desk" } } } : { pressed: 0 }),
      routes: {
        "GET /v1/bots/work": handOut([order()]),
        "POST /v1/bots/work/o1/rows": { open: [0, 2], dropped: [] },
        "POST /v1/bots/work/o1/posting": async () => {
          seen.push({ ...fake.state().run });
          return { kept: true };
        },
        "POST /v1/bots/work/o1/done": { done: true },
      },
    });
    fake.userTab();
    await runner.poll();
    expect(seen.map((r) => [r.job, r.jobs])).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });
});
