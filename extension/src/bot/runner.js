// The browser bot (spec 046 C, US3/US4/US5/US10): Job Catcher reads the job
// boards' searches a bot run asks for, in the user's own browser, politely.
//
// - While Chrome is open and Job Catcher is connected, it asks the app for
//   work (GET /v1/bots/work): every minute when idle (an alarm wakes the
//   worker), every 15 s for a while after a run had work, at once after a
//   Continue. One order at a time; the server decides everything about the
//   jobs (contracts/bot-api.md "Work orders"): this only reads, paces, spots
//   checks and reports.
// - ONE visible tab in the user's current window, opened in the background
//   (never the tab the user is on), in a tab group named "Job Catcher bot"
//   with the same words in front of its title. If the user goes to that tab,
//   it's theirs: the bot lets go of it (never closes it) and stops for now.
//   Closing it is the same as pressing Stop. Its tab, a Stop and "working"
//   are kept in chrome.storage.session, so a worker Chrome restarted never
//   forgets a Stop and tidies a tab it left behind.
// - Only https pages on the board's own hosts (hosts.js): a search, row or
//   next page pointing anywhere else is dropped.
// - Per order: the search page → its rows to the server → the postings the
//   server wants opened, one at a time, in the same tab → the next page, up to
//   the order's page limit → done. A wait before EVERY page load (the first
//   page of each search too), and per-site daily limits on postings and on
//   results pages, counted across runs (pace.js). At a limit the site stops
//   for the day and the order says limit_reached.
// - A site check (checks.js) stops that site at once and asks the user
//   ("Needs you"); its tab is left open for them and nothing on it is touched.
//   The site carries on only after the user's Continue (here or in the app).
// - A page that plainly has results but gives no rows twice in a row: the
//   site is reported "not reading right" with the page's structure only, and
//   the run carries on with the next search.
// - It only goes to addresses and presses a posting's own "See more". It
//   never types, submits, applies or saves anything on a site.
// - 0.55.1: never more than ONE bot tab and ONE "Job Catcher bot" group: a
//   tab of its own left open (a worker Chrome restarted) is taken back, not
//   joined by a second one, and strays are closed (tabs.js). Every step has a
//   time limit: a page that never finishes loading is reported as a problem
//   and the run moves on. A Stop (here or in the app, which Job Catcher asks
//   about while it works) closes the tab at once.
// - 050: a check is saved (its tab, page and run) and the tab let go of
//   before the app hears, so nothing closes it meanwhile; "Open the tab" opens
//   the check's page again if its tab is gone. Every answer to "any work?"
//   (also the idle minute's) says which runs are going and each board's
//   health: a check whose run is over goes (its tab closes unless the user is
//   on it), one cleared in the app goes. Stop works from a check's card too.
import { checkWords } from "./checks.js";
import { onSite } from "./hosts.js";
import { countPosting, dailyLimit, dailyPageLimit, dayOf, pageLimit, roomToday, waitMs, waitsFor } from "./pace.js";
import { chooseTabs, groupIn, tabsToClose } from "./tabs.js";

export const BOT_ALARM = "je-bot-wake";
export const LABELS = { indeed: "Indeed", ziprecruiter: "ZipRecruiter", linkedin: "LinkedIn" };
export const GROUP_TITLE = "Job Catcher bot";
// Where "Open" goes for a check the app waits on but this browser has no tab
// or page for (an earlier run's, 082 D): the board itself.
export const HOMES = { indeed: "https://www.indeed.com/", ziprecruiter: "https://www.ziprecruiter.com/", linkedin: "https://www.linkedin.com/jobs/" };
const STATE_KEY = "je_bot_state";
const DAILY_KEY = "je_bot_daily"; // postings opened per site per day
const PAGES_KEY = "je_bot_daily_pages"; // results pages loaded per site per day
const LIVE_KEY = "je_bot_live"; // {tabId, stopRun, busyAt}: survives a worker restart
const BUSY_STALE_MS = 30_000; // a "working" mark older than this was a stopped worker's
const BEAT_MS = 5_000;
const POLL_ACTIVE_MS = 15_000; // while a run had work lately…
const ACTIVE_FOR_MS = 5 * 60_000; // …for this long
const LOAD_MS = 45_000; // a page still loading after this is given up on
const INJECT_MS = 20_000; // reading a page never takes longer than this
const WATCH_MS = 5_000; // while working: is the search still going (a Stop in the app)?
const SETTLE_MS = 1_500; // boards draw their lists after "load"
const EMPTY_AGAIN_MS = 4_000; // a page with results but no rows: look once more
const EXPAND_MS = 1_000;
const MAX_ORDERS = 30; // orders in one go
const NEEDS_YOU_MS = 24 * 3600_000;
const SERVER_FRESH_MS = 10 * 60_000; // the app's word on runs and boards counts this long
const SIGN_IN_FIRST = "Sign in to Job Catcher first.";

/**
 * @param {{
 *   api: (path: string, init?: RequestInit) => Promise<Response | null>,
 *   notify?: () => void,
 *   sleep?: (ms: number) => Promise<void>,
 *   now?: () => number,
 *   rand?: () => number,
 *   testPaceMs?: number | null,
 *   testLoadMs?: number | null,
 *   signedIn?: () => Promise<boolean>,
 * }} deps  `testPaceMs`: the browser tests' fixed wait; `testLoadMs`: their
 *          page time limit (the background only passes them when the app is
 *          on this computer); never set for users. `signedIn`: is anyone
 *          signed in to Job Catcher (Open on a check only the app knows of).
 */
export function createBotRunner({ api, notify = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), rand = Math.random, testPaceMs = null, testLoadMs = null, signedIn = async () => true }) {
  let busy = false;
  let tabId = null; // the bot's own tab
  let stopRun = null; // the run the user stopped
  let stopUnsent = false; // that Stop never reached the app: sent again when its run hands out work
  const opening = new Set(); // sites whose check tab is being opened (a double press opens one)
  let lastWork = 0;
  let timer = null;
  let handed = false; // the user took the bot's tab: no more work this time
  let beatAt = 0;
  let current = null; // the search being read (null once this side ended it)
  let endedOrder = null; // a search ended elsewhere (not a Stop: the run goes on)
  const fast = (ms) => (testPaceMs != null ? Math.min(ms, testPaceMs) : ms);
  const loadMs = testLoadMs != null ? testLoadMs : LOAD_MS;
  const injectMs = testLoadMs != null ? testLoadMs : INJECT_MS;
  const watchMs = testPaceMs != null ? 1_000 : WATCH_MS;
  /** `promise`, or "timeout" after `ms`. */
  const within = (promise, ms) => {
    let t;
    return Promise.race([promise, new Promise((resolve) => (t = setTimeout(() => resolve("timeout"), ms)))]).finally(() => clearTimeout(t));
  };
  // The lab pages on this computer count only in the browser tests' copy.
  const allowed = (site, url) => onSite(site, url, { local: testPaceMs != null });

  // ---- what must survive the worker ----------------------------------------------
  async function saveLive() {
    beatAt = now();
    await chrome.storage.session.set({ [LIVE_KEY]: { tabId, stopRun, stopUnsent, busyAt: busy ? now() : 0 } }).catch(() => {});
  }
  async function loadLive() {
    return (await chrome.storage.session.get(LIVE_KEY).catch(() => ({})))[LIVE_KEY] || {};
  }
  async function setTab(id) {
    tabId = id;
    await saveLive();
  }

  // ---- state the panel shows -------------------------------------------------
  async function getState() {
    const got = await chrome.storage.local.get(STATE_KEY);
    return { run: null, needsYou: {}, limited: {}, notReading: {}, server: null, hidden: {}, ...(got[STATE_KEY] || {}) };
  }
  async function setState(patch) {
    const next = { ...(await getState()), ...patch };
    await chrome.storage.local.set({ [STATE_KEY]: next });
    notify();
    return next;
  }
  async function setRun(run) {
    return setState({ run });
  }

  /** What the side panel's Bot card shows. */
  async function view() {
    const s = await getState();
    const today = dayOf(now());
    const list = (o, extra = () => ({})) =>
      Object.entries(o || {}).map(([site, v]) => ({ site, label: LABELS[site] || site, ...extra(v) }));
    const server = fresh(s.server);
    // The app's word on each board wins over what this side remembers: a
    // check cleared there (Continue, or a Stop that ended its run) is gone.
    const asking = Object.entries(s.needsYou || {}).filter(
      ([site, v]) => now() - (v?.at || 0) < NEEDS_YOU_MS && !(server && clearedThere(server, site, v)),
    );
    const waitingOn = new Set(asking.map(([site]) => site));
    // 082 D: a board the app still waits on (its health is needs_you, often
    // from an earlier run whose check this side let go of) shows too, until
    // Continue, unless the user dismissed it here.
    const appAsks = Object.entries(server?.sites || {})
      .filter(([site, st]) => st === "needs_you" && LABELS[site] && !waitingOn.has(site) && !s.hidden?.[site])
      .map(([site]) => ({ site, label: LABELS[site], message: checkWords(LABELS[site]), tabId: null, runId: null }));
    for (const a of appAsks) waitingOn.add(a.site);
    return {
      run: busy ? s.run : null,
      needsYou: [...list(Object.fromEntries(asking), (v) => ({ message: v.message, tabId: v.tabId ?? null, runId: v.run_id || null })), ...appAsks],
      limited: list(Object.fromEntries(Object.entries(s.limited || {}).filter(([, d]) => d === today))),
      notReading: list(Object.fromEntries(Object.entries(s.notReading || {}).filter(([, d]) => d === today))),
      // Boards a running run left out at its start (their saved health), and why.
      skipped: (server?.skipped || [])
        .filter((k) => LABELS[k.site] && !waitingOn.has(k.site))
        .map((k) => ({ site: k.site, label: LABELS[k.site], why: String(k.why || ""), retry: !!k.retry, runId: k.run_id || null })),
    };
  }

  // ---- in step with the app (050) ------------------------------------------------
  /** The app's last word (runs going, boards' health, boards left out), while recent. */
  function fresh(server) {
    return server && now() - (server.at || 0) < SERVER_FRESH_MS ? server : null;
  }
  /**
   * A remembered check the app says is over: its run ended (Stop, or done), or
   * its site is fine there (the user pressed Continue in the app). A check
   * not yet heard by the app is only ended by its run ending.
   */
  function runOver(server, v) {
    return !!v?.run_id && Array.isArray(server.runs) && !server.runs.includes(v.run_id);
  }
  function clearedThere(server, site, v) {
    if (runOver(server, v)) return true;
    const there = server.sites?.[site];
    return v?.reported !== false && !!there && there !== "needs_you";
  }

  /**
   * Keep the checks in step with the app's answer to "any work?" (every
   * minute when idle, before every search): a check whose run is over goes,
   * and its tab closes unless the user is looking at it; one cleared in the
   * app goes (its tab is left: the user did the check in it).
   */
  async function sync(answer) {
    if (!answer || !Array.isArray(answer.runs)) return; // an older app: nothing to go on
    const server = { runs: answer.runs, sites: answer.sites || {}, skipped: answer.skipped || [], at: now() };
    const s = await getState();
    const needsYou = { ...(s.needsYou || {}) };
    const close = [];
    for (const [site, v] of Object.entries(needsYou)) {
      if (!clearedThere(server, site, v)) continue;
      delete needsYou[site];
      if (runOver(server, v) && v?.tabId != null) close.push([v.tabId, site]);
    }
    // A dismissed board the app no longer waits on: a later check shows again.
    const hidden = Object.fromEntries(Object.entries(s.hidden || {}).filter(([site]) => server.sites[site] === "needs_you"));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const changed = !same(needsYou, s.needsYou || {}) || !same(hidden, s.hidden || {}) || !same({ ...server, at: 0 }, { ...(s.server || {}), at: 0 });
    if (changed) await setState({ needsYou, server, hidden });
    else await chrome.storage.local.set({ [STATE_KEY]: { ...s, server } }); // fresher, nothing to redraw
    await closeLeft(close);
  }

  /**
   * Close tabs left for the user at a check ([tabId, site] pairs), except one
   * they're looking at or have since taken somewhere else (no longer on the
   * board's own hosts): that tab is theirs.
   */
  async function closeLeft(pairs) {
    for (const [id, site] of pairs) {
      const tab = await tabAlive(id);
      if (!tab || tab.active) continue;
      const at = tab.pendingUrl || tab.url || "";
      if (allowed(site, at)) await shut([id]);
    }
  }

  /** Forget the checks of a run (stopped here): their tabs close unless the user is on one. */
  async function endChecks(runId) {
    const s = await getState();
    const needsYou = { ...(s.needsYou || {}) };
    const close = [];
    for (const [site, v] of Object.entries(needsYou)) {
      if (v?.run_id && v.run_id !== runId) continue;
      delete needsYou[site];
      if (v?.tabId != null) close.push([v.tabId, site]);
    }
    const server = s.server ? { ...s.server, skipped: (s.server.skipped || []).filter((k) => k.run_id !== runId), runs: (s.server.runs || []).filter((r) => r !== runId) } : null;
    await setState({ needsYou, server });
    await closeLeft(close);
  }

  // ---- talking to the app ------------------------------------------------------
  async function call(path, body) {
    let res;
    try {
      res = await api(path, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });
    } catch {
      return { ok: false, status: 0 };
    }
    if (!res) return { ok: false, status: 401 };
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }
  const report = (order, kind, body) => {
    // Ending it here: "is it still going?" answers from now on are about our own end.
    if ((kind === "done" || kind === "problem") && current === order.id) current = null;
    return call(`/v1/bots/work/${encodeURIComponent(order.id)}/${kind}`, body);
  };
  // 404/409: the search is over (stopped, or the run ended).
  const over = (r) => r.status === 404 || r.status === 409;

  // ---- the tab -------------------------------------------------------------------
  async function userWindow() {
    try {
      const w = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
      return w?.id != null ? w : null;
    } catch {
      return null;
    }
  }
  async function tabAlive(id) {
    if (id == null) return null;
    try {
      return await chrome.tabs.get(id);
    } catch {
      return null;
    }
  }

  /**
   * The bot's own groups ("Job Catcher bot"), every open tab, and the tabs
   * left for the user at a site check (never the bot's again: they are
   * remembered with the check, so this holds after a worker restart too).
   */
  async function ours() {
    const groups = (await chrome.tabGroups?.query({ title: GROUP_TITLE }).catch(() => null)) || [];
    const tabs = groups.length || tabId != null ? await chrome.tabs.query({}).catch(() => []) : [];
    const s = await getState().catch(() => ({ needsYou: {} }));
    const theirs = Object.values(s.needsYou || {})
      .map((v) => v?.tabId)
      .filter((id) => id != null);
    return { groups, tabs, theirs };
  }

  /**
   * The bot's tab: the one it remembers, else one of its own left open (a
   * worker Chrome restarted mid-run). Any other tab of its own is closed:
   * never two bot tabs or groups.
   */
  async function adopt() {
    const { groups, tabs, theirs } = await ours();
    const { keep, close } = chooseTabs(tabs, groups, tabId, theirs);
    if (close.length) await shut(close);
    if (keep != null) {
      if (keep !== tabId) await setTab(keep);
      return tabAlive(keep);
    }
    return tabAlive(tabId);
  }

  /** Close these tabs, out of the group first (no closed group is kept). */
  async function shut(ids) {
    if (!ids.length) return;
    await chrome.tabs.ungroup(ids).catch(() => {});
    await chrome.tabs.remove(ids).catch(() => {});
  }

  /**
   * Go to `url` in the bot's tab (opened first if needed), and wait for it to
   * load: "loaded", "partial" (still loading after the time limit, but the
   * page is there), "slow" (not even there yet) or "gone".
   */
  async function go(url) {
    let tab = await adopt();
    const loaded = new Promise((resolve) => {
      let id = tab?.id ?? null;
      const done = (value) => {
        chrome.tabs.onUpdated.removeListener(onUpdated);
        chrome.tabs.onRemoved.removeListener(onRemoved);
        clearTimeout(t);
        resolve(value);
      };
      const onUpdated = (changed, info) => {
        if (changed === (id ?? tabId) && info.status === "complete") done("loaded");
      };
      const onRemoved = (closed) => {
        if (closed === (id ?? tabId)) done("gone");
      };
      const t = setTimeout(() => done("slow"), loadMs);
      chrome.tabs.onUpdated.addListener(onUpdated);
      chrome.tabs.onRemoved.addListener(onRemoved);
    });
    try {
      if (tab) {
        await chrome.tabs.update(tab.id, { url });
      } else {
        const win = await userWindow();
        if (!win) return "gone";
        // In the user's window, beside their tabs, NOT active: they keep the tab they're on.
        tab = await chrome.tabs.create({ windowId: win.id, url, active: false });
        await setTab(tab.id);
        await labelGroup(tab);
      }
    } catch {
      return "gone";
    }
    const how = await loaded;
    if (how === "gone") return "gone";
    if (how === "slow") {
      // Still loading: read it only if the page itself is there (not the last
      // page with this one still on its way).
      const still = await tabAlive(tabId);
      if (!still) return "gone";
      return still.pendingUrl ? "slow" : "partial";
    }
    await sleep(fast(SETTLE_MS));
    await inject("label");
    return "loaded";
  }

  async function labelGroup(tab) {
    try {
      // The bot's group already in this window is reused: never a second one.
      const { groups } = await ours();
      const groupId = groupIn(groups, tab.windowId);
      if (groupId != null) {
        await chrome.tabs.group({ tabIds: [tab.id], groupId });
        return;
      }
      const made = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
      await chrome.tabGroups?.update(made, { title: GROUP_TITLE, color: "blue", collapsed: false });
    } catch {
      /* no tab groups here: the title label still says it */
    }
  }

  /**
   * Close the bot's tab and any other of its own: none is left behind. The
   * tab the user is on is never closed: it's let go of (out of the group).
   */
  async function closeTab() {
    const id = tabId;
    const { groups, tabs, theirs } = await ours();
    await setTab(null);
    const { close, letGo } = tabsToClose(tabs, groups, id, theirs);
    if (letGo.length) await chrome.tabs.ungroup(letGo).catch(() => {});
    await shut(close);
  }

  /** Run the page reader in the bot's tab (its own copy, injected on demand), within a time limit. */
  async function inject(what, site) {
    if (tabId == null) return { gone: true };
    const target = { tabId };
    const run = async () => {
      await chrome.scripting.executeScript({ target, files: ["dist/botpage.js"], injectImmediately: true });
      const [res] = await chrome.scripting.executeScript({
        target,
        injectImmediately: true,
        func: (s, w) => (w === "label" ? globalThis.__jobCatcherBot?.label() : globalThis.__jobCatcherBot?.read(s, w)),
        args: [site || "", what],
      });
      return res?.result ?? { error: "no_result" };
    };
    try {
      const out = await within(run(), injectMs);
      return out === "timeout" ? { error: "slow" } : out;
    } catch {
      return (await tabAlive(tabId)) ? { error: "unreadable" } : { gone: true };
    }
  }

  /**
   * The user went to the bot's tab: it's theirs now. The bot lets go of it
   * (out of its group, never closed) and stops for this time.
   */
  async function handIfUserOn() {
    const tab = await tabAlive(tabId);
    if (!tab?.active) return false;
    await chrome.tabs.ungroup(tab.id).catch(() => {});
    await setTab(null);
    handed = true;
    return true;
  }

  async function visit(order, url, what) {
    if (!allowed(order.site, url)) return { offSite: true };
    if (await handIfUserOn()) return { handed: true };
    const how = await go(url);
    if (how === "gone") return { gone: true };
    // Never loaded within the time limit: given up on (the run moves on).
    if (how === "slow") return { timeout: true };
    if (what === "posting" && how === "loaded") {
      const ex = await inject("expand", order.site);
      if (ex?.gone || ex?.check) return ex;
      if (ex?.pressed) await sleep(fast(EXPAND_MS));
    }
    const res = await inject(what, order.site);
    // Half loaded and nothing to read on it yet: given up on too.
    if (how === "partial" && !res?.check && !res?.gone && (res?.error || (what === "results" ? !res?.rows?.length : !res?.posting))) return { timeout: true };
    return res;
  }

  // ---- pace --------------------------------------------------------------------
  // Stopped: its run was (a Stop), or this one search ended elsewhere.
  const stopped = (order) => !!order && (stopRun === order.run_id || endedOrder === order.id);
  /**
   * Wait, looking for a Stop every half second. Each tick makes a Chrome call
   * (which keeps the worker alive through the wait) and now and then marks
   * the loop as working. False when stopped. `show(until)` tells the panel
   * when the wait ends (its countdown).
   */
  async function pause(range, order, show = async () => {}) {
    const until = now() + fast(waitMs(range, rand));
    await show(until);
    while (now() < until) {
      if (stopped(order)) return false;
      await chrome.runtime.getPlatformInfo().catch(() => {});
      if (now() - beatAt >= BEAT_MS) await saveLive();
      await sleep(Math.min(500, Math.max(1, until - now())));
    }
    return !stopped(order);
  }
  async function daily() {
    return (await chrome.storage.local.get(DAILY_KEY))[DAILY_KEY] || null;
  }
  async function countOne(site) {
    await chrome.storage.local.set({ [DAILY_KEY]: countPosting(await daily(), site, now()) });
  }
  async function dailyPages() {
    return (await chrome.storage.local.get(PAGES_KEY))[PAGES_KEY] || null;
  }
  async function countPage(site) {
    await chrome.storage.local.set({ [PAGES_KEY]: countPosting(await dailyPages(), site, now()) });
  }

  // ---- one order -----------------------------------------------------------------
  async function finish(order, counts) {
    await report(order, "done", { counts });
  }

  /**
   * A site check on `url`. The tab is the user's now: they do the check in it,
   * out of the bot's group (never closed with the bot's). The next search gets
   * a new tab. Saved and let go of BEFORE the app hears (050): while that
   * call is out, nothing (a Stop, the run's end, a search ended elsewhere) may
   * take or close it as the bot's. The page's address is kept so "Open the
   * tab" can open it again if the tab is gone.
   */
  async function onCheck(order, check, url) {
    const label = LABELS[order.site] || order.site;
    const left = tabId;
    const entry = { message: checkWords(label), tabId: left, url: allowed(order.site, url) ? url : null, run_id: order.run_id, at: now(), reported: false };
    const s = await getState();
    await setState({ needsYou: { ...s.needsYou, [order.site]: entry } });
    await setTab(null);
    if (left != null) {
      // Out of the bot's group; tried once more if Chrome was busy (a tab being dragged).
      const out = () => chrome.tabs.ungroup(left).then(() => true, () => false);
      if (!(await out())) {
        await sleep(fast(300));
        if (!(await out())) console.warn("JE bot: a check's tab stayed in the bot's group");
      }
    }
    const r = await report(order, "problem", { kind: "check", site: order.site, page_shape: { check: check.kind } });
    if (r.ok || over(r)) {
      const now2 = await getState();
      const v = now2.needsYou?.[order.site];
      if (v && v.at === entry.at) {
        // The app's last word on the site (from before the check) is stale
        // now: it waits for the user, so the fresh check stays shown.
        const server = now2.server ? { ...now2.server, sites: { ...(now2.server.sites || {}), [order.site]: "needs_you" } } : null;
        await setState({ needsYou: { ...now2.needsYou, [order.site]: { ...v, reported: true } }, server });
      }
    }
  }

  async function onNotReading(order, shape) {
    await report(order, "problem", { kind: "not_reading", site: order.site, page_shape: shape || {} });
    const s = await getState();
    await setState({ notReading: { ...s.notReading, [order.site]: dayOf(now()) } });
  }

  async function onGone(order) {
    // Closed by a Stop: nothing more to do.
    if (stopped(order)) return;
    // The user closed the bot's tab: that's a Stop.
    await stop(order.run_id);
  }

  /** Stopped (here, or in the app): the bot's tab closes at once. */
  async function halt(runId) {
    stopRun = runId;
    await saveLive();
    await closeTab();
  }

  let asking = false;
  /**
   * Is the search still going? Its run stopped in the app: halt the run now.
   * Only this search ended elsewhere (another computer finished it, a check
   * put it on hold): its tab closes and this search ends; the run goes on.
   */
  async function checkGoing(order) {
    if (asking || current !== order.id || stopped(order)) return;
    asking = true;
    try {
      const r = await call(`/v1/bots/work/${encodeURIComponent(order.id)}`);
      if (!r.ok || current !== order.id || stopped(order)) return;
      if (r.data?.run_going === false) await halt(order.run_id);
      else if (r.data?.going === false) {
        endedOrder = order.id;
        await closeTab();
      }
    } finally {
      asking = false;
    }
  }

  /** One search, start to end, with the app asked now and then whether it was stopped. */
  async function runOrder(order) {
    current = order.id;
    endedOrder = null; // handed out again (after a Continue): read it afresh
    const watch = setInterval(() => checkGoing(order).catch(() => {}), watchMs);
    try {
      await readOrder(order);
    } finally {
      clearInterval(watch);
      if (current === order.id) current = null;
    }
  }

  async function readOrder(order) {
    const site = order.site;
    const label = LABELS[site];
    if (!label) {
      await report(order, "problem", { kind: "error", site, page_shape: { reader: false } });
      return;
    }
    const s = await getState();
    const check = s.needsYou?.[site];
    // The app handed this run's search of that site back and says the site is
    // fine: the user pressed Continue there. Any other check (another run's,
    // or the app not saying so) stays until the app clears it (050).
    const fine = fresh(s.server)?.sites?.[site];
    if (check && (!check.run_id || check.run_id === order.run_id) && fine && fine !== "needs_you") {
      const needsYou = { ...s.needsYou };
      delete needsYou[site];
      await setState({ needsYou });
    }
    const waits = waitsFor(order);
    const pages = pageLimit(site, order);
    const limit = dailyLimit(site, order);
    const counts = { pages: 0, rows: 0, postings: 0, unread: 0 };
    let room = roomToday(await daily(), site, limit, now());
    const pagesToday = () => dailyPages().then((store) => roomToday(store, site, dailyPageLimit(site), now()));
    const markLimit = async () => {
      const st = await getState();
      await setState({ limited: { ...st.limited, [site]: dayOf(now()) } });
    };
    if (room <= 0 || (await pagesToday()) <= 0) {
      await markLimit();
      await finish(order, { ...counts, limit_reached: 1 });
      return;
    }
    // What the panel shows: the page, "Opening job n of m", and when a wait ends.
    let job = 0;
    let jobs = 0;
    const progress = (page, phase = "reading", until = null) =>
      setRun({ run_id: order.run_id, order_id: order.id, site, label, title: order.title || "", page, pages, rows: counts.rows, postings: counts.postings, job, jobs, phase, until });
    const waitShown = (page) => (until) => progress(page, "waiting", until);

    let url = order.search_url;
    if (!allowed(site, url)) {
      // Not this board's own https address: never loaded.
      await finish(order, { ...counts, off_site: 1 });
      return;
    }
    let page = 0;
    let limitHit = false;
    while (url && page < pages) {
      if ((await pagesToday()) <= 0) {
        limitHit = true;
        break;
      }
      // A wait before every page, the first of each search too.
      job = jobs = 0;
      if (!(await pause(waits.page, order, waitShown(page)))) return;
      page += 1;
      await progress(page);
      let res = await visit(order, url, "results");
      if (res.gone) return onGone(order);
      if (stopped(order)) return;
      if (res.handed) return finish(order, { ...counts, user_on_tab: 1 });
      if (res.offSite) break;
      await countPage(site);
      if (res.check) return onCheck(order, res.check, url);
      if (res.timeout || res.error) {
        // A page that never loaded (or couldn't be read): this search ends
        // with that reason and the run moves on to the next.
        const slow = res.timeout || res.error === "slow";
        await report(order, "problem", { kind: "error", site, page_shape: slow ? { page_timeout: true } : { page_error: true } });
        return;
      }
      if (!res.rows?.length && res.hasResults) {
        // Twice in a row on a page that plainly has results: not reading right.
        await sleep(fast(EMPTY_AGAIN_MS));
        res = await inject("results", site);
        if (res.gone) return onGone(order);
        if (res.check) return onCheck(order, res.check, url);
        if (!res.rows?.length) return onNotReading(order, res.shape);
      }
      if (!res.rows?.length) break; // no results: this search is done
      counts.pages += 1;
      counts.rows += res.rows.length;
      await progress(page);
      const answer = await report(order, "rows", { page_url: url, rows: res.rows, next_url: res.nextUrl || null, total: res.total ?? null });
      if (over(answer) || stopped(order)) return;
      if (!answer.ok) {
        await report(order, "problem", { kind: "error", site, page_shape: { rows_refused: answer.status } });
        return;
      }
      const toOpen = (answer.data?.open || []).filter((i) => res.rows[i]);
      jobs = Math.min(toOpen.length, room);
      for (const i of toOpen) {
        const r = res.rows[i];
        if (room <= 0) {
          limitHit = true;
          break;
        }
        if (!allowed(site, r.url)) {
          counts.off_site = (counts.off_site || 0) + 1;
          jobs = Math.max(job, jobs - 1);
          continue;
        }
        job += 1;
        if (!(await pause(waits.posting, order, waitShown(page)))) return;
        await progress(page);
        const got = await visit(order, r.url, "posting");
        if (got.gone) return onGone(order);
        if (stopped(order)) return;
        if (got.handed) return finish(order, { ...counts, user_on_tab: 1 });
        // Opened: it counts toward today's limit, read or not.
        room -= 1;
        await countOne(site);
        if (got.check) return onCheck(order, got.check, r.url);
        if (got.posting?.capture?.title) {
          const sent = await report(order, "posting", { url: r.url, capture: got.posting.capture });
          if (over(sent) || stopped(order)) return;
          counts.postings += 1;
        } else {
          counts.unread += 1;
        }
        await progress(page);
      }
      if (limitHit) break;
      url = res.nextUrl && allowed(site, res.nextUrl) ? res.nextUrl : null;
    }
    if (limitHit || room <= 0 || (await pagesToday()) <= 0) await markLimit();
    await finish(order, limitHit || room <= 0 ? { ...counts, limit_reached: 1 } : counts);
  }

  // ---- the loop ------------------------------------------------------------------
  /** The next search, if any; the answer also keeps the checks in step with the app. */
  async function nextOrder() {
    const r = await call("/v1/bots/work");
    if (!r.ok) return null;
    await sync(r.data).catch(() => {});
    return r.data?.order || null;
  }

  /** Ask for work and do it. One loop at a time. */
  async function poll() {
    if (busy) return;
    const live = await loadLive();
    // Another copy of this worker still marked working a moment ago: leave it.
    if (busy || (live.busyAt && now() - live.busyAt < BUSY_STALE_MS && live.busyAt > beatAt)) return;
    busy = true;
    handed = false;
    if (stopRun == null && live.stopRun) {
      stopRun = live.stopRun; // a Stop is never forgotten
      stopUnsent = !!live.stopUnsent;
    }
    try {
      await saveLive();
      // A tab a stopped worker left behind (still in the bot's group, the user
      // not on it) is taken back by the next search, or closed at the end.
      // Chrome open = a normal window to show the tab in. None: the work waits.
      if (!(await userWindow())) return;
      const done = new Set();
      for (let n = 0; n < MAX_ORDERS; n++) {
        const order = await nextOrder();
        // The same search handed back in one go (its reports were refused): wait for the next poll.
        if (!order || done.has(order.id)) break;
        done.add(order.id);
        if (stopRun && stopRun === order.run_id) {
          // A search of a run the user stopped: the app never heard that Stop
          // (it couldn't be reached). Say it again; never read the search.
          if (stopUnsent) await sendStop(order.run_id);
          break;
        }
        if (stopRun && stopRun !== order.run_id) {
          stopRun = null;
          stopUnsent = false;
        }
        lastWork = now();
        await runOrder(order);
        // A Stop ends this go; a search ended elsewhere doesn't: the next one is read.
        if (stopRun === order.run_id || handed) break;
      }
    } catch (e) {
      console.warn("JE bot: a search stopped early", e?.name || "error");
    } finally {
      busy = false;
      await closeTab();
      await setRun(null).catch(() => {});
      // The user took the tab: wait for the next alarm, not the quick re-poll.
      if (!handed) later();
    }
  }

  function later() {
    clearTimeout(timer);
    timer = null;
    if (now() - lastWork < ACTIVE_FOR_MS) timer = setTimeout(() => poll().catch(() => {}), fast(POLL_ACTIVE_MS));
  }

  /** Make sure the idle alarm is there (every minute; Chrome wakes the worker). */
  async function keepAwake() {
    if (!(await chrome.alarms?.get(BOT_ALARM).catch(() => null))) {
      chrome.alarms?.create(BOT_ALARM, { delayInMinutes: 1, periodInMinutes: 1 });
    }
  }

  // ---- the user's buttons ------------------------------------------------------
  /**
   * Stop: the app ends the run (all its searches); the bot's tab closes, and
   * the run's site checks go (their tabs close unless the user is on one).
   * Works while a check waits too, with no search going.
   */
  async function stop(runId) {
    const s = await getState();
    const id = runId || s.run?.run_id || Object.values(s.needsYou || {}).find((v) => v?.run_id)?.run_id;
    if (!id) return { ok: false, error: "No bot run is going" };
    // The tab closes at once while the app hears; the search sees the Stop.
    stopUnsent = true;
    const [sent] = await Promise.all([sendStop(id), halt(id)]);
    await endChecks(id);
    return sent ? { ok: true } : { ok: false, error: "Couldn't reach Job Enhancer to stop the run. It stopped here, and I'll tell it again." };
  }

  /** Tell the app the run is stopped. True once it has heard (or the run was already over). */
  async function sendStop(id) {
    const r = await call(`/v1/bots/runs/${encodeURIComponent(id)}/stop`, {});
    const heard = r.ok || over(r);
    if (heard && stopRun === id) stopUnsent = false;
    await saveLive();
    return heard;
  }

  /**
   * Continue (or "Try it again" on a site a run left out): the user did the
   * site's check; the app hands its searches back.
   */
  async function resume(site) {
    if (!LABELS[site]) return { ok: false, error: "Unknown site" };
    const r = await call(`/v1/bots/health/${encodeURIComponent(site)}/continue`, {});
    if (r.status === 401) return { ok: false, error: SIGN_IN_FIRST };
    if (!r.ok) return { ok: false, error: "Couldn't reach Job Enhancer. Try again in a moment." };
    const s = await getState();
    const needsYou = { ...s.needsYou };
    delete needsYou[site];
    const server = s.server ? { ...s.server, skipped: (s.server.skipped || []).filter((k) => k.site !== site), sites: { ...(s.server.sites || {}), [site]: "ok" } } : null;
    const { [site]: _done, ...hidden } = s.hidden || {};
    await setState({ needsYou, server, hidden });
    lastWork = now();
    setTimeout(() => poll().catch(() => {}), 0);
    return { ok: true };
  }

  /** Dismiss: stop showing a check here. Its tab and the app's word on the site stay. */
  async function dismiss(site) {
    if (!LABELS[site]) return { ok: true };
    const s = await getState();
    const needsYou = { ...s.needsYou };
    delete needsYou[site];
    // Kept hidden while the app still waits on the site (a new check shows).
    await setState({ needsYou, hidden: { ...(s.hidden || {}), [site]: true } });
    return { ok: true };
  }

  /**
   * Show the tab a check is on. Gone (closed by the user or Chrome): the
   * check's page opens again, as a normal tab of the user's in front (never in
   * the bot's group), and is remembered as the check's tab.
   */
  async function openTab(site) {
    // A second press while the first is still opening the tab: one tab only.
    if (opening.has(site)) return { ok: true };
    opening.add(site);
    try {
      return await showCheckTab(site);
    } finally {
      opening.delete(site);
    }
  }

  async function showCheckTab(site) {
    const s = await getState();
    const check = s.needsYou?.[site];
    if (!check) {
      // The app waits on the site but this side has no check page: the board itself (082 D).
      if (fresh(s.server)?.sites?.[site] !== "needs_you" || !HOMES[site]) return { ok: false, error: "Nothing is waiting on that site now." };
      if (!(await signedIn().catch(() => false))) return { ok: false, error: SIGN_IN_FIRST };
      try {
        // A tab already on the board is shown, not a new one each press.
        const open = (await chrome.tabs.query({}).catch(() => [])).find((t) => onSite(site, t.url || t.pendingUrl || ""));
        let tab;
        if (open) tab = await chrome.tabs.update(open.id, { active: true });
        else {
          const win = await userWindow();
          tab = await chrome.tabs.create({ ...(win ? { windowId: win.id } : {}), url: HOMES[site], active: true });
        }
        if (tab?.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      } catch {
        return { ok: false, error: `Couldn't open the tab. Open ${LABELS[site]} yourself, then press Continue.` };
      }
      return { ok: true };
    }
    let tab = await tabAlive(check.tabId);
    if (tab) {
      // Still in the bot's group (letting go failed earlier): out of it first.
      const { groups } = await ours();
      if (groups.some((g) => g.id === tab.groupId)) await chrome.tabs.ungroup(tab.id).catch(() => {});
      await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    } else {
      if (!check.url || !allowed(site, check.url)) return { ok: false, error: "That tab was closed. Open the site yourself, then press Continue." };
      const win = await userWindow();
      try {
        tab = await chrome.tabs.create({ ...(win ? { windowId: win.id } : {}), url: check.url, active: true });
      } catch {
        return { ok: false, error: "Couldn't open the tab. Open the site yourself, then press Continue." };
      }
      const st = await getState();
      if (st.needsYou?.[site]) await setState({ needsYou: { ...st.needsYou, [site]: { ...st.needsYou[site], tabId: tab.id } } });
    }
    if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    return { ok: true };
  }

  /** Signed out here: every check and the app's last word go with the account. */
  async function forget() {
    await chrome.storage.local.remove(STATE_KEY);
    notify();
  }

  return { poll, keepAwake, view, stop, resume, dismiss, openTab, forget, get busy() { return busy; } };
}
