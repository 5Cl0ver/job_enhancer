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
import { checkWords } from "./checks.js";
import { onSite } from "./hosts.js";
import { countPosting, dailyLimit, dailyPageLimit, dayOf, pageLimit, roomToday, waitMs, waitsFor } from "./pace.js";

export const BOT_ALARM = "je-bot-wake";
export const LABELS = { indeed: "Indeed", ziprecruiter: "ZipRecruiter", linkedin: "LinkedIn" };
export const GROUP_TITLE = "Job Catcher bot";
const STATE_KEY = "je_bot_state";
const DAILY_KEY = "je_bot_daily"; // postings opened per site per day
const PAGES_KEY = "je_bot_daily_pages"; // results pages loaded per site per day
const LIVE_KEY = "je_bot_live"; // {tabId, stopRun, busyAt}: survives a worker restart
const BUSY_STALE_MS = 30_000; // a "working" mark older than this was a stopped worker's
const BEAT_MS = 5_000;
const POLL_ACTIVE_MS = 15_000; // while a run had work lately…
const ACTIVE_FOR_MS = 5 * 60_000; // …for this long
const LOAD_MS = 45_000; // a page that never finishes loading is read as it is
const SETTLE_MS = 1_500; // boards draw their lists after "load"
const EMPTY_AGAIN_MS = 4_000; // a page with results but no rows: look once more
const EXPAND_MS = 1_000;
const MAX_ORDERS = 30; // orders in one go
const NEEDS_YOU_MS = 24 * 3600_000;

/**
 * @param {{
 *   api: (path: string, init?: RequestInit) => Promise<Response | null>,
 *   notify?: () => void,
 *   sleep?: (ms: number) => Promise<void>,
 *   now?: () => number,
 *   rand?: () => number,
 *   testPaceMs?: number | null,
 * }} deps  `testPaceMs`: the browser tests' fixed wait (the background only
 *          passes it when the app is on this computer); never set for users.
 */
export function createBotRunner({ api, notify = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), rand = Math.random, testPaceMs = null }) {
  let busy = false;
  let tabId = null; // the bot's own tab
  let stopRun = null; // the run the user stopped
  let lastWork = 0;
  let timer = null;
  let handed = false; // the user took the bot's tab: no more work this time
  let beatAt = 0;
  const fast = (ms) => (testPaceMs != null ? Math.min(ms, testPaceMs) : ms);
  // The lab pages on this computer count only in the browser tests' copy.
  const allowed = (site, url) => onSite(site, url, { local: testPaceMs != null });

  // ---- what must survive the worker ----------------------------------------------
  async function saveLive() {
    beatAt = now();
    await chrome.storage.session.set({ [LIVE_KEY]: { tabId, stopRun, busyAt: busy ? now() : 0 } }).catch(() => {});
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
    return { run: null, needsYou: {}, limited: {}, notReading: {}, ...(got[STATE_KEY] || {}) };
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
    return {
      run: busy ? s.run : null,
      // A check the user cleared in the app after its run ended never comes
      // back here: it stops asking after a day.
      needsYou: list(
        Object.fromEntries(Object.entries(s.needsYou || {}).filter(([, v]) => now() - (v?.at || 0) < NEEDS_YOU_MS)),
        (v) => ({ message: v.message, tabId: v.tabId ?? null }),
      ),
      limited: list(Object.fromEntries(Object.entries(s.limited || {}).filter(([, d]) => d === today))),
      notReading: list(Object.fromEntries(Object.entries(s.notReading || {}).filter(([, d]) => d === today))),
    };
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
  const report = (order, kind, body) => call(`/v1/bots/work/${encodeURIComponent(order.id)}/${kind}`, body);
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

  /** Go to `url` in the bot's tab (opened first if needed), and wait for it to load. */
  async function go(url) {
    let tab = await tabAlive(tabId);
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
      const t = setTimeout(() => done("slow"), LOAD_MS);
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
    await sleep(fast(SETTLE_MS));
    await inject("label");
    return "loaded";
  }

  async function labelGroup(tab) {
    try {
      const groupId = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
      await chrome.tabGroups?.update(groupId, { title: GROUP_TITLE, color: "blue", collapsed: false });
    } catch {
      /* no tab groups here: the title label still says it */
    }
  }

  async function closeTab() {
    const id = tabId;
    await setTab(null);
    if (id != null) await chrome.tabs.remove(id).catch(() => {});
  }

  /** Is this the bot's tab, still in its labeled group, and not in front? */
  async function leftBehind(id) {
    const tab = await tabAlive(id);
    if (!tab || tab.active || tab.groupId == null || tab.groupId < 0) return null;
    const group = await chrome.tabGroups?.get(tab.groupId).catch(() => null);
    return group?.title === GROUP_TITLE ? tab : null;
  }

  /** Run the page reader in the bot's tab (its own copy, injected on demand). */
  async function inject(what, site) {
    if (tabId == null) return { gone: true };
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/botpage.js"] });
      const [res] = await chrome.scripting.executeScript({
        target: { tabId },
        func: (s, w) => (w === "label" ? globalThis.__jobCatcherBot?.label() : globalThis.__jobCatcherBot?.read(s, w)),
        args: [site || "", what],
      });
      return res?.result ?? { error: "no_result" };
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
    if ((await go(url)) === "gone") return { gone: true };
    if (what === "posting") {
      const ex = await inject("expand", order.site);
      if (ex?.gone || ex?.check) return ex;
      if (ex?.pressed) await sleep(fast(EXPAND_MS));
    }
    return inject(what, order.site);
  }

  // ---- pace --------------------------------------------------------------------
  const stopped = (order) => !!order && stopRun === order.run_id;
  /**
   * Wait, looking for a Stop every half second. Each tick makes a Chrome call
   * (which keeps the worker alive through the wait) and now and then marks
   * the loop as working. False when stopped.
   */
  async function pause(range, order) {
    const until = now() + fast(waitMs(range, rand));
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

  async function onCheck(order, check) {
    const label = LABELS[order.site] || order.site;
    await report(order, "problem", { kind: "check", site: order.site, page_shape: { check: check.kind } });
    const s = await getState();
    // The tab is the user's now: they do the check in it. The next search gets a new tab.
    const left = tabId;
    await setTab(null);
    await setState({ needsYou: { ...s.needsYou, [order.site]: { message: checkWords(label), tabId: left, at: now() } } });
  }

  async function onNotReading(order, shape) {
    await report(order, "problem", { kind: "not_reading", site: order.site, page_shape: shape || {} });
    const s = await getState();
    await setState({ notReading: { ...s.notReading, [order.site]: dayOf(now()) } });
  }

  async function onGone(order) {
    // The user closed the bot's tab: that's a Stop.
    await stop(order.run_id);
  }

  async function runOrder(order) {
    const site = order.site;
    const label = LABELS[site];
    if (!label) {
      await report(order, "problem", { kind: "error", site, page_shape: { reader: false } });
      return;
    }
    const s = await getState();
    if (s.needsYou?.[site]) {
      // The app handed this site's search back: the user pressed Continue there.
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
    const progress = (page, phase = "reading") =>
      setRun({ run_id: order.run_id, order_id: order.id, site, label, title: order.title || "", page, pages, rows: counts.rows, postings: counts.postings, phase });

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
      await progress(page, "waiting");
      if (!(await pause(waits.page, order))) return;
      page += 1;
      await progress(page);
      let res = await visit(order, url, "results");
      if (res.gone) return onGone(order);
      if (stopped(order)) return;
      if (res.handed) return finish(order, { ...counts, user_on_tab: 1 });
      if (res.offSite) break;
      await countPage(site);
      if (res.check) return onCheck(order, res.check);
      if (res.error) {
        await report(order, "problem", { kind: "error", site, page_shape: { page_error: true } });
        return;
      }
      if (!res.rows?.length && res.hasResults) {
        // Twice in a row on a page that plainly has results: not reading right.
        await sleep(fast(EMPTY_AGAIN_MS));
        res = await inject("results", site);
        if (res.gone) return onGone(order);
        if (res.check) return onCheck(order, res.check);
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
      for (const i of answer.data?.open || []) {
        const r = res.rows[i];
        if (!r) continue;
        if (room <= 0) {
          limitHit = true;
          break;
        }
        if (!allowed(site, r.url)) {
          counts.off_site = (counts.off_site || 0) + 1;
          continue;
        }
        await progress(page, "waiting");
        if (!(await pause(waits.posting, order))) return;
        await progress(page);
        const got = await visit(order, r.url, "posting");
        if (got.gone) return onGone(order);
        if (stopped(order)) return;
        if (got.handed) return finish(order, { ...counts, user_on_tab: 1 });
        // Opened: it counts toward today's limit, read or not.
        room -= 1;
        await countOne(site);
        if (got.check) return onCheck(order, got.check);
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
  async function nextOrder() {
    const r = await call("/v1/bots/work");
    return r.ok ? r.data?.order || null : null;
  }

  /** Ask for work and do it. One loop at a time. */
  async function poll() {
    if (busy) return;
    const live = await loadLive();
    // Another copy of this worker still marked working a moment ago: leave it.
    if (busy || (live.busyAt && now() - live.busyAt < BUSY_STALE_MS && live.busyAt > beatAt)) return;
    busy = true;
    handed = false;
    if (stopRun == null && live.stopRun) stopRun = live.stopRun; // a Stop is never forgotten
    try {
      await saveLive();
      // A tab a stopped worker left behind: closed, only if it's still the
      // bot's (in its group) and the user isn't on it.
      if (tabId == null && live.tabId != null) {
        const left = await leftBehind(live.tabId);
        if (left) await chrome.tabs.remove(left.id).catch(() => {});
        await setTab(null);
      }
      // Chrome open = a normal window to show the tab in. None: the work waits.
      if (!(await userWindow())) return;
      const done = new Set();
      for (let n = 0; n < MAX_ORDERS; n++) {
        const order = await nextOrder();
        // The same search handed back in one go (its reports were refused): wait for the next poll.
        if (!order || done.has(order.id)) break;
        done.add(order.id);
        if (stopRun && stopRun !== order.run_id) stopRun = null;
        lastWork = now();
        await runOrder(order);
        if (stopped(order) || handed) break;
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
  /** Stop: the app ends the run (all its searches); this tab closes. */
  async function stop(runId) {
    const s = await getState();
    const id = runId || s.run?.run_id;
    if (!id) return { ok: false, error: "No bot run is going" };
    stopRun = id;
    await saveLive();
    const r = await call(`/v1/bots/runs/${encodeURIComponent(id)}/stop`, {});
    if (!busy) await closeTab();
    return r.ok || over(r) ? { ok: true } : { ok: false, error: "Couldn't reach Job Enhancer to stop the run. It stopped here." };
  }

  /** Continue: the user did the site's check; the app hands its searches back. */
  async function resume(site) {
    if (!LABELS[site]) return { ok: false, error: "Unknown site" };
    const r = await call(`/v1/bots/health/${encodeURIComponent(site)}/continue`, {});
    if (!r.ok) return { ok: false, error: "Couldn't reach Job Enhancer. Try again in a moment." };
    const s = await getState();
    const needsYou = { ...s.needsYou };
    delete needsYou[site];
    await setState({ needsYou });
    lastWork = now();
    setTimeout(() => poll().catch(() => {}), 0);
    return { ok: true };
  }

  /** Show the tab a check is on. */
  async function openTab(site) {
    const s = await getState();
    const tab = await tabAlive(s.needsYou?.[site]?.tabId);
    if (!tab) return { ok: false, error: "That tab was closed. Open the site yourself, then press Continue." };
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    return { ok: true };
  }

  return { poll, keepAwake, view, stop, resume, openTab, get busy() { return busy; } };
}
