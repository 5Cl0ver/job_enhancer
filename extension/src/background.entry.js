// Background service worker — the ONLY place that talks to Supabase Auth and the
// Job Enhancer API. The side panel and the on-page Save buttons send it messages;
// it handles login, token refresh, saving, and passive detail backfill.
// Centralizing here avoids CORS and keeps one source of truth.
//
// NO SCRAPING: we never fetch pages the user isn't on (sites block that — that
// was the old enrichIfThin 401 problem). All job data comes from CAPTURE — the
// content script reading pages the user actually has open.
//
// Bundled by esbuild. config.js is loaded at runtime from the extension root.
import { friendlyApiError } from "./errors.js";
import { guardFetch, guardStorage, purgeStorage } from "./background/ssnNet.js";
import { parseSummary } from "./savedSync.js";
import { reinjectOpenTabs } from "./background/reinject.js";
import { createAutofillCopy } from "./background/autofillCopy.js";
import { RESOLVE_MS, createProfileMatcher } from "./background/profileMatcher.js";
import { createProfileSaves } from "./background/profileSaves.js";
import { dayOf, pendingPicked, profileSplit, savesFor, shownFields } from "./autofill/profile/save.js";
import { RULES_ALARM, RULES_EVERY_MIN, createFillRules } from "./background/fillRules.js";
import { createFillKnowHow } from "./background/fillKnowHow.js";
import { SHARE_OFF_KEY, VOTES_KEY, createVoteQueue } from "./background/voteQueue.js";
// The rule map shipped inside Job Catcher (072 D1): used until the app's is fetched.
import SHIPPED_RULES from "../../backend/app/services/fill_rules/rules.json";
import { createFillPresence } from "./background/fillPresence.js";
import { createTrusted } from "./background/trusted.js";
import { QUEUE_KEY as FILL_RECORDS_KEY, createFillRecords } from "./background/fillRecords.js";
import { createSuggester } from "./background/suggest.js";
import { SEEN_PREFIX, createFillAssist, seenKey } from "./background/fillAssist.js";
import { createEssayDraft } from "./background/essayDraft.js";
import { createAiAnswer } from "./background/aiAnswer.js";
import { withAiDeadline } from "./background/aiDeadline.js";
import { createReviewLog, serverVerdict } from "./background/reviewLog.js";
import { createLearnQueue } from "./background/learnQueue.js";
import { createAnswerOnce } from "./background/answerOnce.js";
import { createFillMap } from "./background/fillMap.js";
import { hintsFor } from "./autofill/classify/suggestHint.js";
import { createConnect } from "./background/connect.js";
import { APPLY_ALARM, createApplyRun } from "./background/applyRun.js";
import { BOT_ALARM, createBotRunner } from "./bot/runner.js";
import { createTabJobs } from "./background/tabJobs.js";
import { createWorkChoice, workStep } from "./background/workChoice.js";
import { createAiJob } from "./background/aiJob.js";
import { createCaughtReporter, fillFailure, isSaveFailure, ownerReport, placeOf, userReport } from "./background/bugReports.js";
import { RECENT_PAGES_KEY, addRecentPage, isRecentPlace } from "./background/recentPages.js";
import { capture } from "./background/pagePhoto.js";
import { fromStore } from "./background/installType.js";
import { createRecorder } from "./background/recordPage.js";
import { createLaterMarks } from "./background/markLater.js";
import { createSaveFolder, withFolder } from "./background/saveFolder.js";
import { freshWriteOptions } from "./background/writeOptions.js";
import { accountAnswer, accountsDiffer, accountTag, isTag } from "./background/account.js";
import { sameBox } from "./autofill/fingerprint.js";
import { answerKey } from "./autofill/classify/answers.js";
import { keptOptions } from "./autofill/classify/optionMatch.js";
import { refusedStatus, saveInChunks } from "./background/answerSaves.js";
import { PROFILE_PREFIX, QUEUE_ALARM, createAnswerQueue, keepTimer, mergeQueued, ownerFrom, ownerlessCount, ownerlessList, signedOutCopy } from "./background/answerQueue.js";
import { secretAnswer, secretValue, withoutSecrets } from "./autofill/classify/secrets.js";
import { PRIVATE_SAY, answerRefusal } from "./autofill/shownValue.js";
import { applicantHost, applyFrameHost, pageId, postingKey, siteKey } from "./autofill/hosts.js";
import { addressNamesJob, answerLasts, bestJobMatch, carriedJob, confirmKeys, confirmedJob, memoLasts } from "../panel/src/lib/context.ts";
import { onJobBoard, pageOf, postingLevelId, sameApplication as samePosting } from "./tabJob.js";
import { LEARNABLE_PROFILE, profileValue } from "./autofill/session.js";
import { foundOn } from "./autofill/classify/precedence.js";
import { valueForms } from "./autofill/classify/profileKeys.js";
import { detectAts } from "./autofill/track.js";
import { SUBMIT_FRESH_MS, namesJob } from "./autofill/applied.js";
import { promotions } from "./autofill/promote.js";
import { applicationOf, followApplication, sameApplication, siteOf } from "./autofill/application.js";
import { createKeepGoing } from "./background/keepGoing.js";
import { chosenStepMode, migrateStepMode, readStepMode } from "./autofill/stepMode.js";

importScripts("/config.js");
const cfg = self.JOB_ENHANCER_CONFIG;

// Spec 092, always on: nothing shaped like a Social Security number leaves
// for the app, whichever call sends it; and none stays in Job Catcher's own
// storage (read once each time Job Catcher starts, is installed or updated;
// only a count is ever noted).
guardFetch(self, cfg.API_BASE);
// ...and on every write to Job Catcher's own storage (spec 093), so nothing
// waits for the next start.
guardStorage(chrome.storage.local);
guardStorage(chrome.storage.session);
const purgeSsn = () =>
  Promise.all([purgeStorage(chrome.storage.local), purgeStorage(chrome.storage.session)])
    .then(([a, b]) => a + b)
    .catch(() => 0);
purgeSsn();
chrome.runtime.onInstalled.addListener(() => void purgeSsn());
chrome.runtime.onStartup?.addListener(() => void purgeSsn());

// Clicking the toolbar icon opens the side panel (no popup).
chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  // Installed or updated: put the current scripts into the tabs already open,
  // so nothing needs a refresh (spec 015). Not on a Chrome update: the same
  // version is already running in those tabs.
  if (reason === "install" || reason === "update") reinjectOpenTabs().catch(() => {});
  // A new version says hello again right away (the update note goes away),
  // and checks for a newer one every 3 hours from now on (spec 034).
  chrome.storage.local
    .remove("je_hello_at")
    .then(() => keepChecking())
    .then(() => checkVersion())
    .catch(() => {});
});
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

function bytesToB64(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function storeSession(d, email) {
  const patch = {
    je_token: d.access_token,
    je_expires: d.expires_at,
    je_refresh: d.refresh_token,
  };
  if (email) patch.je_email = email;
  await chrome.storage.local.set(patch);
}

// A single in-flight refresh, shared by ALL callers. Supabase rotates refresh
// tokens, so if many requests each refresh at once, only the first succeeds and
// the rest get "refresh token already used" — which wedges the session. This
// mutex makes concurrent callers await the SAME refresh instead of racing.
let _refreshInFlight = null;

async function refreshToken(je_refresh) {
  let res;
  try {
    res = await fetchWithTimeout(`${cfg.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey: cfg.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: je_refresh }),
    });
  } catch {
    return null; // network/timeout — treat as "couldn't refresh" instead of hanging
  }
  if (res.status === 400 || res.status === 401) {
    // The refresh token is dead (revoked, already used, signed out elsewhere):
    // forget the session so we stop retrying and the panel shows Sign in.
    await chrome.storage.local.remove(["je_token", "je_expires", "je_refresh"]);
    return null;
  }
  if (!res.ok) return null; // 5xx, 429: try again later
  const d = await res.json();
  await storeSession(d);
  return d.access_token;
}

async function getValidToken() {
  const { je_token, je_expires, je_refresh } = await chrome.storage.local.get([
    "je_token",
    "je_expires",
    "je_refresh",
  ]);
  if (je_token && je_expires && je_expires * 1000 > Date.now() + 30_000) {
    return je_token;
  }
  if (!je_refresh) return null;
  if (!_refreshInFlight) {
    _refreshInFlight = refreshToken(je_refresh).finally(() => {
      _refreshInFlight = null;
    });
  }
  return _refreshInFlight;
}

async function login(email, password) {
  const res = await fetch(`${cfg.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: cfg.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error_description || d.msg || "Sign-in failed");
  await storeSession(d, email);
}

// ---- One-press Connect + hello (spec 019) ---------------------------------
// A connected Job Catcher holds its own pass ("jcx_…"), not a Supabase
// session: it never expires on its own schedule (the server stops it after 90
// days unused or a year), so it's stored with a far-off je_expires and no
// refresh token. Every 401 below signs the panel out as usual.

const TEN_YEARS = 10 * 365 * 24 * 3600;

async function storePass(token, email) {
  // What's typed on the open application is kept first, as given signed out (074 C).
  return signInKeeping(() => storePassNow(token, email));
}

async function storePassNow(token, email) {
  const { je_email: before } = await chrome.storage.local.get("je_email");
  // Another account's copy must never fill this one's forms: cleared FIRST,
  // so a wipe that fails never leaves the new pass stored (Connect then says
  // it failed).
  if ((before || "").toLowerCase() !== (email || "").toLowerCase()) {
    await autofill.wipe();
    // Another account was on this browser (071 C-2): its waiting answers go with it.
    if (before) await dropQueuedFor(String(before).toLowerCase());
    await dropCareerPending();
  }
  // Owner or not is the app's to say again (the hello below), per account.
  await chrome.storage.local.remove(["je_refresh", "je_is_owner"]);
  await chrome.storage.local.set({
    je_token: token,
    je_expires: Math.floor(Date.now() / 1000) + TEN_YEARS,
    je_email: email,
  });
  autofill.refresh();
  hello(true).catch(() => {});
  // This account's own waiting answers go; any given signed out wait for the panel's "Add them?".
  flushQueue().catch(() => {});
  chrome.runtime.sendMessage({ type: "authChanged" }).catch(() => {});
}

// Connect (spec 041): wake the server with a GET that may be retried, then
// each Connect call once, under Chrome's 30 s fetch limit.
const connect = createConnect({
  cfg,
  onConnected: storePass,
  fetchFn: (url, opts) => fetchWithTimeout(url, opts, 25_000),
  wake: () => wakeFetch(`${cfg.API_BASE}/health`, {}, 25_000),
});

/** A message from the app's own address (APP_URL), like the Connect proof's check. */
function fromApp(sender) {
  try {
    return !!sender?.origin && sender.origin === new URL(cfg.APP_URL).origin;
  } catch {
    return false;
  }
}

// Only the app's /connect page may ask (externally_connectable lists only the
// app's address), and only gets the proof for the code we're waiting on.
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  // The app asks which Job Catcher is in this browser (spec 040): only the
  // app's own address can ask (externally_connectable), and it's told only
  // the version and the browser's name.
  // Its install id too (spec 041), not a secret: it tells this browser's own
  // connection from an old copy's, so the app never asks to disconnect it.
  // Checked here as well: only the app's own address gets an answer.
  if (msg?.type === "version") {
    if (!fromApp(sender)) {
      sendResponse({});
      return false;
    }
    // From the Chrome Web Store or not (spec 057): the app then says
    // updates come by themselves instead of the zip steps.
    const version = chrome.runtime.getManifest().version;
    // The app's account (069 C), as a tag: kept, and answered with "same",
    // "other" or "none" so both sides can say when they differ.
    const account = isTag(msg.account) ? noteAppAccount(msg.account).catch(() => undefined) : Promise.resolve(undefined);
    Promise.all([installId().catch(() => undefined), fromStore(), account]).then(
      ([install_id, store, acct]) => sendResponse({ version, browser: browserName(), ...(install_id ? { install_id } : {}), store, ...(acct ? { account: acct } : {}) }),
      () => sendResponse({ version, browser: browserName() }),
    );
    return true;
  }
  // "Switch it to this one" in the app (069 C): the usual Connect, started
  // here. Only the app's own address; nothing is approved without the user's
  // own press in the app.
  if (msg?.type === "switchAccount") {
    if (!fromApp(sender)) {
      sendResponse({});
      return false;
    }
    switchAccount().then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  connect.proofFor(msg, sender).then(sendResponse, () => sendResponse({}));
  return true;
});

// ---- Same account as the app (069 C) ----------------------------------------

/** The app in this browser said which account it's on: kept; the panel told when that changes "same"/"other". */
async function noteAppAccount(tag) {
  const { je_app_account: before, je_email } = await chrome.storage.local.get(["je_app_account", "je_email"]);
  await chrome.storage.local.set({ je_app_account: { tag, at: Date.now() } });
  if (before?.tag !== tag) chrome.runtime.sendMessage({ type: "authChanged" }).catch(() => {});
  return accountAnswer(await accountTag(je_email), tag);
}

/** Job Catcher is on another account than the app in this browser last said. */
async function otherAccount(email) {
  const { je_app_account } = await chrome.storage.local.get("je_app_account");
  return accountsDiffer(await accountTag(email), je_app_account?.tag);
}

/**
 * The career profile's changed answers waiting on every tab's "Update your
 * profile?" (084 D49): the account's, so they go with it (sign-out, another
 * account).
 */
async function dropCareerPending() {
  const all = await chrome.storage.session.get(null).catch(() => ({}));
  for (const [key, held] of Object.entries(all || {})) {
    if (!key.startsWith("je_pending:") || !held?.fields || !Object.keys(held.fields).length) continue;
    const tabId = Number(key.slice("je_pending:".length));
    if (Number.isInteger(tabId)) {
      await updatePending(tabId, (p) => {
        p.fields = {};
      }).catch(() => {});
    }
  }
}

/** Sign out here (the pass revoked, every copy of the account's data wiped). */
async function signOutHere() {
  // The account's waiting answers, and any given signed out, go with it (071 C-2).
  await dropQueuedFor(await queueOwner());
  await dropCareerPending();
  await revokePass();
  await chrome.storage.local.remove(["je_token", "je_expires", "je_refresh", "je_email", "je_is_owner", "je_staged_resume", "je_typing_on", SAVED_CACHE, VOTES_KEY]);
  await autofill.wipe();
  await saveFolder.forget().catch(() => {});
  // The bot's checks and the app's word on the boards were the account's (082 D).
  await bot.forget().catch(() => {});
}

/** Switch to the app's account: sign out, then the usual Connect (it opens the app to press Connect). */
async function switchAccount() {
  await signOutHere();
  chrome.runtime.sendMessage({ type: "authChanged" }).catch(() => {});
  const res = await connect.start();
  chrome.runtime.sendMessage({ type: "connectChanged" }).catch(() => {});
  return res?.ok ? { ok: true } : { ok: false, error: res?.error || "" };
}

chrome.alarms?.onAlarm.addListener((alarm) => {
  // The worker slept while waiting for approval: carry on the same loop.
  if (alarm.name === connect.alarm) connect.status().catch(() => {});
  if (alarm.name === REVOKE_ALARM) retryRevoke().catch(() => {});
  if (alarm.name === VERSION_ALARM) checkVersion().catch(() => {});
  // A run is open: carry on its requests even with no page ticking (spec 040).
  if (alarm.name === APPLY_ALARM) applyRun.wake().catch(() => {});
  // Job bots (spec 046): any board searches to read in this browser?
  if (alarm.name === BOT_ALARM) bot.poll().catch(() => {});
  // Answers waiting on this browser (071 C-2): try again.
  if (alarm.name === QUEUE_ALARM) flushQueue().catch(() => {});
  // The shared rule map (072 D1): asked again every 6 hours.
  if (alarm.name === RULES_ALARM) fillRules.refresh().catch(() => {});
  // Shared know-how (085-D): asked with the map.
  if (alarm.name === RULES_ALARM) fillKnowHow.refresh().catch(() => {});
});
// Back online, or the browser started: answers waiting on this browser go (071 C-2).
self.addEventListener?.("online", () => flushQueue().catch(() => {}));
chrome.runtime.onStartup?.addListener(() => flushQueue().catch(() => {}));

function browserName() {
  const brands = navigator.userAgentData?.brands || [];
  const b =
    brands.find((x) => /edge|brave|opera/i.test(x.brand)) ||
    brands.find((x) => /chrome/i.test(x.brand) && !/chromium/i.test(x.brand)) ||
    brands.find((x) => !/not.?a.?brand|chromium/i.test(x.brand));
  // The computer's system too ("Chrome 142 (Windows)"): the app names which
  // computer's Job Catcher is out of date (spec 034).
  const platform = String(navigator.userAgentData?.platform || "").replace(/[^\w .-]/g, "").slice(0, 20);
  const name = b ? `${b.brand.replace(/^Microsoft /, "").replace(/^Google /, "")} ${b.version}` : "Chrome";
  return `${name}${platform ? ` (${platform})` : ""}`.slice(0, 64);
}

async function installId() {
  const { je_install_id } = await chrome.storage.local.get("je_install_id");
  if (je_install_id) return je_install_id;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ je_install_id: id });
  return id;
}

/**
 * Tell Job Enhancer which version this is: on sign-in, when Chrome starts and
 * every 3 hours (spec 034, 052), and when the panel opens (at most hourly). The
 * answer says which version is the newest: an older Job Catcher shows "NEW"
 * on its toolbar icon and an update card in the panel.
 */
async function hello(force = false) {
  const { je_hello_at } = await chrome.storage.local.get("je_hello_at");
  if (!force && je_hello_at && Date.now() - je_hello_at < 3600_000) return;
  const token = await getValidToken();
  if (!token) return;
  await chrome.storage.local.set({ je_hello_at: Date.now() });
  // A sleeping server wakes up (a cold start must not lose the check).
  const res = await wakeFetch(`${cfg.API_BASE}/v1/extension/hello`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      install_id: await installId(),
      version: chrome.runtime.getManifest().version,
      browser: browserName(),
    }),
  }).catch(() => null);
  if (res?.ok) {
    const d = await res.json().catch(() => ({}));
    await storeOwner(d.is_owner === true);
    await storeMinFill(d.min_fill_version);
    await storeLatest(typeof d.latest === "string" ? d.latest : null);
    // The server answers: fill records that waited (offline, asleep) go now (spec 060).
    fillRecords.flush().catch(() => {});
  }
}

/**
 * The oldest version the app still lets fill (spec 060), as it last said:
 * kept, so an out-of-date Job Catcher refuses to fill offline too. null =
 * no block.
 */
async function storeMinFill(min) {
  const next = typeof min === "string" && /^\d+(\.\d+){1,3}$/.test(min) ? min : null;
  const { je_min_fill: before } = await chrome.storage.local.get("je_min_fill");
  if ((before ?? null) === next) return;
  await chrome.storage.local.set({ je_min_fill: next });
  chrome.runtime.sendMessage({ type: "authChanged" }).catch(() => {});
}

/** The panel's actions that write into the page (never Undo, Show or a setting). */
const WRITE_ACTIONS = new Set(["fix", "use", "useText", "useProfile", "useWanted"]);

/** Is this Job Catcher too old to fill (spec 060)? Then nothing is filled: "Update Job Catcher to fill". */
async function fillBlocked() {
  const { je_min_fill } = await chrome.storage.local.get("je_min_fill");
  return isOlder(chrome.runtime.getManifest().version, je_min_fill);
}

/** The app's owner sees "Report a problem here" (spec 032); the server checks again on every report. */
async function storeOwner(isOwner) {
  const { je_is_owner: before } = await chrome.storage.local.get("je_is_owner");
  await chrome.storage.local.set({ je_is_owner: isOwner });
  if (isOwner !== !!before) chrome.runtime.sendMessage({ type: "authChanged" }).catch(() => {});
}

/** The newest version, as the app said: kept, and shown when this one is older. */
async function storeLatest(latest) {
  const { je_latest: before } = await chrome.storage.local.get("je_latest");
  await chrome.storage.local.set({ je_latest: latest });
  // A newer version just became known: the panel shows the update card.
  if (latest !== (before ?? null)) chrome.runtime.sendMessage({ type: "authChanged" }).catch(() => {});
  await showUpdateBadge(latest !== (before ?? null));
}

// ---- Never out of date (spec 034) -------------------------------------------
// A zip install can't be updated by Chrome itself:
// it checks for a newer version when Chrome starts and every 3 hours (and when the panel opens: spec 052), and an
// older one says so on its toolbar icon ("NEW"), in the panel and in the app.

const VERSION_ALARM = "je-version";
const VERSION_EVERY_MIN = 180;
const NEW_BADGE = { text: "NEW", color: "#dc2626" };

/** "NEW" when a newer Job Catcher is out; nothing otherwise (offline: as last known).
 * Never on a Chrome Web Store copy (spec 057): Chrome updates it by itself. */
async function updateBadge() {
  if (await fromStore()) return { text: "" };
  const { je_latest } = await chrome.storage.local.get("je_latest");
  return isOlder(chrome.runtime.getManifest().version, je_latest) ? NEW_BADGE : { text: "" };
}

/** The toolbar icon on every tab says it (`allTabs`: each tab's own badge too). */
async function showUpdateBadge(allTabs = false) {
  const b = await updateBadge();
  try {
    await chrome.action.setBadgeText({ text: b.text });
    if (b.text) await chrome.action.setBadgeBackgroundColor({ color: b.color });
  } catch {
    /* no toolbar icon (tests) */
  }
  if (!allTabs) return;
  for (const t of await chrome.tabs.query({}).catch(() => [])) if (t.id != null) await presence.badge(t.id);
}

/** Ask which version is the newest: signed in, with a hello; else the public answer. */
async function checkVersion() {
  if (await getValidToken()) {
    await hello(true);
    return;
  }
  await askLatest();
}

/** The public answer (the server caches GitHub's for 30 minutes): cheap, no sign-in. */
async function askLatest() {
  const res = await wakeFetch(`${cfg.API_BASE}/v1/extension/latest`, {}).catch(() => null);
  if (!res?.ok) return; // offline: try again at the next check
  const d = await res.json().catch(() => ({}));
  if ("min_fill_version" in d) await storeMinFill(d.min_fill_version);
  if (typeof d.version === "string") await storeLatest(d.version);
}

/**
 * The panel is open (spec 052): it asks when it opens and every few hours it
 * stays open, so an update shows without reloading anything. At most every 15
 * minutes, however often the panel asks.
 */
const PANEL_CHECK_MS = 15 * 60_000;
async function checkVersionFromPanel() {
  const { je_version_at } = await chrome.storage.local.get("je_version_at");
  if (je_version_at && Date.now() - je_version_at < PANEL_CHECK_MS && je_version_at <= Date.now()) return;
  await chrome.storage.local.set({ je_version_at: Date.now() });
  await askLatest();
}

async function keepChecking() {
  const alarm = await chrome.alarms?.get(VERSION_ALARM).catch(() => null);
  // An alarm from an older Job Catcher (every 6 hours) is set again at the new pace.
  if (!alarm || alarm.periodInMinutes !== VERSION_EVERY_MIN) {
    chrome.alarms?.create(VERSION_ALARM, { delayInMinutes: VERSION_EVERY_MIN, periodInMinutes: VERSION_EVERY_MIN });
  }
}

chrome.runtime.onStartup.addListener(() => {
  keepChecking().catch(() => {});
  checkVersion().catch(() => {});
});
// The worker woke up (a new version, a browser restart): the icon as last known.
showUpdateBadge().catch(() => {});
keepChecking().catch(() => {});

function isOlder(have, latest) {
  const parse = (v) => (typeof v === "string" && /^\d+(\.\d+){1,3}$/.test(v) ? v.split(".").map(Number) : null);
  const a = parse(have);
  const b = parse(latest);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d < 0;
  }
  return false;
}

/** Sign out: a pass is revoked on the server first, so it's dead everywhere.
 *  If the server can't be reached, the revoke is kept and retried later. */
const REVOKE_ALARM = "je-revoke";

async function sendRevoke(token) {
  try {
    const res = await wakeFetch(`${cfg.API_BASE}/v1/extension/tokens/current`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    // 204 revoked; 401 already dead. Either way it's done.
    return res.status === 204 || res.status === 401;
  } catch {
    return false;
  }
}

async function revokePass() {
  const { je_token } = await chrome.storage.local.get("je_token");
  if (typeof je_token !== "string" || !je_token.startsWith("jcx_")) return;
  if (!(await sendRevoke(je_token))) {
    await chrome.storage.local.set({ je_pending_revoke: je_token });
    chrome.alarms?.create(REVOKE_ALARM, { periodInMinutes: 30 });
  }
}

async function retryRevoke() {
  const { je_pending_revoke } = await chrome.storage.local.get("je_pending_revoke");
  if (typeof je_pending_revoke !== "string") {
    chrome.alarms?.clear(REVOKE_ALARM);
    return;
  }
  if (await sendRevoke(je_pending_revoke)) {
    await chrome.storage.local.remove("je_pending_revoke");
    chrome.alarms?.clear(REVOKE_ALARM);
  }
}
// A sign-out that couldn't reach the server: try again whenever we start.
retryRevoke().catch(() => {});

// "Save to: <folder>" (spec 060 D): the user's folders, and the one chosen last.
const saveFolder = createSaveFolder({ getToken: () => getValidToken(), fetch: (...a) => wakeFetch(...a), apiBase: cfg.API_BASE });

/** `folder`: the save card's choice ("" = no folder); none given = the folder chosen last. */
async function saveJob(job, folder) {
  const token = await getValidToken();
  if (!token) throw new Error("NOT_SIGNED_IN");
  const into = typeof folder === "string" ? folder : await saveFolder.chosen().catch(() => "");
  const post = (to) =>
    fetch(`${cfg.API_BASE}/v1/saved-jobs/manual`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      // origin: the app labels the job "Job Catcher" in My Jobs.
      body: JSON.stringify(withFolder(job, to)),
    });
  let res = await post(into);
  // The folder is gone (deleted in the app): saved as before folders, and forgotten.
  if (res.status === 404 && into) {
    await saveFolder.forget().catch(() => {});
    res = await post("");
  }
  if (res.status === 401) {
    await chrome.storage.local.remove(["je_token", "je_expires", "je_refresh"]);
    throw new Error("NOT_SIGNED_IN");
  }
  if (res.status === 409) {
    // Already saved — but if THIS capture is richer than what we stored (user
    // re-clicked Save on the real job page), quietly upgrade the listing.
    await backfillJob(job).catch(() => {});
    throw new Error("Already in your tracker");
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    // Full detail in the worker console for debugging; short + human in the UI.
    console.warn("JE save failed", res.status, text, job);
    throw new Error(friendlyApiError(res.status, text) || "Save failed");
  }
  return res.json();
}

// Passive backfill: send full details captured from a job page for a job the
// user already saved thin (e.g. from a feed). Server only ever upgrades.
async function backfillJob(job) {
  const token = await getValidToken();
  if (!token) return { updated: false };
  const res = await fetch(`${cfg.API_BASE}/v1/saved-jobs/backfill`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(job),
  });
  if (res.status === 401) {
    await chrome.storage.local.remove(["je_token", "je_expires", "je_refresh"]);
    return { updated: false };
  }
  if (!res.ok) return { updated: false };
  return res.json();
}

// A detail the panel's saved card fixes in one tap (spec 044): this user's
// saved job only (title, company, place), never the shared listing.
async function fixSavedJob(id, patch) {
  const token = await getValidToken();
  if (!token) return { ok: false, error: "NOT_SIGNED_IN" };
  const body = {};
  for (const k of ["title", "company", "location"]) {
    const v = typeof patch?.[k] === "string" ? patch[k].trim() : "";
    if (v) body[k] = v;
  }
  if (!id || !Object.keys(body).length) return { ok: false, error: "Nothing to change" };
  const res = await wakeFetch(`${cfg.API_BASE}/v1/saved-jobs/${encodeURIComponent(id)}/listing`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!res?.ok) return { ok: false, error: "Couldn't save that. Try again." };
  return { ok: true, job: await res.json().catch(() => null) };
}

// Is this job already in the user's tracker? Lets the on-page button show an
// "already saved" state before the user clicks. Returns { saved } or, if not
// signed in, { saved:false, signedIn:false } (a non-error — the page still loads).
async function checkSaved(job) {
  const token = await getValidToken();
  if (!token) return { saved: false, signedIn: false };
  const res = await fetch(`${cfg.API_BASE}/v1/saved-jobs/check`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: job.title || "",
      company: job.company || "",
      location: job.location || "",
      url: job.url || "",
    }),
  });
  if (!res.ok) return { saved: false, signedIn: true };
  const d = await res.json();
  return { saved: !!d.saved, needs_details: !!d.needs_details, signedIn: true };
}

// Claude Scout: is a run open in the app? Asked only from job pages with a full
// posting showing, and cached (60s when open, 15s when not) so normal browsing
// costs at most a tiny request every few seconds of reading jobs.
// `anySite`: a Google Jobs or Local companies run Claude has started, the only
// time pages beyond the three job boards are copied.
let _scoutRun = { at: 0, id: null, anySite: false };

async function scoutRunState(token) {
  // Open and copying anywhere: 60s. Open but not yet started (it may start any
  // moment), or none: re-ask sooner.
  const ttl = _scoutRun.anySite ? 60_000 : _scoutRun.id ? 10_000 : 15_000;
  if (Date.now() - _scoutRun.at < ttl) return _scoutRun;
  let id = null;
  let anySite = false;
  try {
    const res = await fetchWithTimeout(`${cfg.API_BASE}/v1/scout/runs/active`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const d = await res.json();
      id = d.run_id || null;
      anySite = !!d.any_site;
    }
  } catch {
    id = null; // unreachable: try again after the short wait
  }
  _scoutRun = { at: Date.now(), id, anySite };
  return _scoutRun;
}

async function scoutRunOpen(token) {
  return (await scoutRunState(token)).id;
}

// Should a page on some other site look for a job to copy? Only while a run
// that looks beyond the job boards is going.
async function scoutAnySite() {
  const token = await getValidToken();
  if (!token) return { anySite: false };
  return { anySite: (await scoutRunState(token)).anySite };
}

// Send the open posting, word for word, for the Scout run Claude is doing.
// Returns {active:false} when no run is open, else {active:true, stored} (plus
// failed:true when the app errored, so the page sends it again).
async function scoutCapture(job) {
  const token = await getValidToken();
  if (!token) return { active: false };
  if (!(await scoutRunOpen(token))) return { active: false };
  const res = await fetchWithTimeout(`${cfg.API_BASE}/v1/scout/captures`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(job),
  }).catch(() => null);
  if (!res) return { active: false }; // network: let the page try again
  if (!res.ok) return { active: true, stored: false, failed: true }; // e.g. a cold start: try again
  const d = await res.json().catch(() => ({}));
  if (!d.stored) _scoutRun.at = 0; // the run may have just ended: re-ask next time
  return { active: true, stored: !!d.stored };
}

// Everything autofill needs, held by the extension (spec 015): a press never
// waits on the server. See background/autofillCopy.js.
// The shared rule map (072 D1, background/fillRules.js): which box on which
// applicant system asks for which profile answer. Public, no sign-in.
const fillRules = createFillRules({
  api: cfg.API_BASE,
  fetch: (url, opts) => fetch(url, opts),
  storage: chrome.storage.local,
  defaults: SHIPPED_RULES,
});
/** Ask for the map every 6 hours (an alarm kept at that pace). */
async function keepRulesFresh() {
  const alarm = await chrome.alarms?.get(RULES_ALARM).catch(() => null);
  if (!alarm || alarm.periodInMinutes !== RULES_EVERY_MIN) chrome.alarms?.create(RULES_ALARM, { delayInMinutes: 1, periodInMinutes: RULES_EVERY_MIN });
}
keepRulesFresh().catch(() => {});
chrome.runtime.onStartup?.addListener(() => fillRules.refresh().catch(() => {}));
// Shared know-how (085-D, background/fillKnowHow.js): on which system a kind
// of box holds only when typed. Public, no sign-in; asked with the map, and
// never inside it (an installed Job Catcher refuses a map with new keys).
const fillKnowHow = createFillKnowHow({ api: cfg.API_BASE, fetch: (url, opts) => fetch(url, opts), storage: chrome.storage.local });
chrome.runtime.onStartup?.addListener(() => fillKnowHow.refresh().catch(() => {}));

// Shared meaning votes (072 D4, background/voteQueue.js): hashes only, sent
// while signed in, never while the user turned sharing off in Settings.
const voteQueue = createVoteQueue({
  storage: chrome.storage.local,
  post: async (votes) => {
    const t = await getValidToken();
    if (!t) return { status: 401 };
    const res = await wakeFetch(`${cfg.API_BASE}/v1/fill-rules/votes`, {
      method: "POST",
      headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
      body: JSON.stringify({ votes }),
    });
    return { status: res.status };
  },
});
async function flushVotes() {
  // Only with the account the votes were made with (its email, as answerQueue).
  return voteQueue.flush((await getValidToken()) ? await queueOwner() : null);
}

// The answer matcher's part (084, background/profileMatcher.js): the match
// index and the server's matches, only while the bundle says the user's
// mode is `shadow` or `on`, and shadow mode's reports. Never a value in
// either key it keeps or in a report.
const profileMatcher = createProfileMatcher({
  api: cfg.API_BASE,
  token: () => getValidToken(),
  // A fill waits on these: never the long waking retries (a resolve call has its own 8 s limit).
  fetch: (url, opts) => (opts?.signal ? fetch(url, opts) : fetchWithTimeout(url, opts, RESOLVE_MS)),
  storage: chrome.storage.local,
  matcher: async () => (await chrome.storage.local.get("je_autofill")).je_autofill?.matcher || null,
});

const autofill = createAutofillCopy({
  api: cfg.API_BASE,
  token: () => getValidToken(),
  wakeFetch: (url, opts) => wakeFetch(url, opts),
  toB64: bytesToB64,
  onFresh: (copy) => promoteOnce(copy),
  // The bundle says the map's ETag (and whether it is on) every time.
  onRules: (part) => fillRules.onBundle(part),
  rules: () => fillRules.current(),
  knowHow: () => fillKnowHow.current(),
  // Signed out, or another account: the match index and the resolve cache go too (084).
  onWipe: async () => {
    await profileMatcher.wipe();
    await chrome.storage.local.remove(LINKS_KEY);
  },
});

// Every answer the user gives is learned (071 C-2): one the app can't take now
// (signed out, offline, asleep) waits on this browser (background/answerQueue.js),
// fills the next box that asks it straight away, and is sent once it can be.
const answerQueue = createAnswerQueue({
  storage: chrome.storage.local,
  save: (answers) => saveCustomAnswers(answers),
  // Profile answers given signed out (074 C) go to the profile on "Add":
  // only into its empty fields; a different value waits for its own tap.
  saveProfile: (fields) => adoptProfile(fields),
  // The career profile's saves (084): a field's answer, a wording's link, new questions.
  // A saved answer lifts answer once's "no past questions" pause (090 FR-106).
  profileSaves: createProfileSaves({ api: cfg.API_BASE, token: () => getValidToken(), fetch: (url, opts) => wakeFetch(url, opts), onSaved: () => answerOnce.forget() }),
});

/** The tab the panel's "Add" was pressed for (074 C): where "Update your profile?" shows. */
let adoptTab = null;

/**
 * Profile answers added to the account (074 C review): like autoSaveProfile,
 * the profile's empty fields are filled; a value that differs (or any, while
 * the account's profile isn't held yet) waits for the user's one tap in the
 * panel ("Update your profile?"), never replaces what the profile says.
 */
async function adoptProfile(fields) {
  const owner = await queueOwner();
  const { je_autofill: held } = await chrome.storage.local.get("je_autofill");
  const profile = owner && held && String(held.email || "").toLowerCase() === owner ? held.profile || {} : null;
  const fresh = {};
  const changed = {};
  for (const [k, v] of Object.entries(fields || {})) {
    if (profile && sameProfileValue(profile[k], v)) continue;
    if (profile && (profile[k] == null || profile[k] === "")) fresh[k] = v;
    else changed[k] = v;
  }
  if (Object.keys(changed).length) {
    const tabId = adoptTab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []))[0]?.id ?? null;
    if (tabId == null) return { error: "no tab" }; // stays waiting: never lost, never written
    await updatePending(tabId, (p) => {
      p.profile = { ...p.profile, ...changed };
    });
  }
  if (Object.keys(fresh).length) {
    const out = await saveProfileFields(fresh);
    if (!out.ok) return out;
    autofill.refresh();
  }
  return { ok: true };
}

/** The same profile answer (case and spaces aside). */
const sameProfileValue = (a, b) => a != null && a !== "" && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// A sign-in under way (074 C review): what the open pages send meanwhile is
// given signed out, and so is anything noticed before the account took over
// (`at` earlier than the sign-in) that lands after it.
let signingIn = 0;
const SIGNED_IN_AT = "je_signed_in_at";

/** Whose an answer the page noticed is: read once, when its message arrives. */
async function ownerOfNotice(msg) {
  if (signingIn) return null;
  const { [SIGNED_IN_AT]: since = 0 } = await chrome.storage.local.get(SIGNED_IN_AT);
  if (Number(msg?.at) > 0 && Number(msg.at) < Number(since)) return null;
  return queueOwner();
}

/** Sign in (`run`) with what's typed on the open pages kept first, as given signed out. */
async function signInKeeping(run) {
  signingIn++;
  try {
    await keepTypedBeforeSignIn().catch(() => {});
    const out = await run();
    await chrome.storage.local.set({ [SIGNED_IN_AT]: Date.now() });
    return out;
  } finally {
    signingIn--;
  }
}

/**
 * Before an account takes over this browser (a sign-in, a Connect), what the
 * user typed on an open application is kept as given signed out (074 C): the
 * open pages are asked to learn now, and their answers reach the queue while
 * no one is signed in yet. Only when signed out; never waits long.
 */
async function keepTypedBeforeSignIn() {
  if (await queueOwner()) return; // only from signed out
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const asks = tabs
    .filter((t) => t.id != null && /^https?:/i.test(t.url || ""))
    .map((t) =>
      chrome.scripting
        .executeScript({ target: { tabId: t.id, allFrames: true }, func: () => globalThis.__jecAutofill?.noticeNow?.() ?? null })
        .catch(() => null),
    );
  await Promise.race([Promise.all(asks), new Promise((r) => setTimeout(r, 3000))]);
}

/**
 * Whose answers these are: the account on this browser (its email, lower
 * case) — also while it's only offline or its sign-in expired, so an
 * account's answers never become "given signed out" — or null signed out.
 */
async function queueOwner() {
  // Only while the account's session is still here (a token, or a refresh to
  // come back with): a session a 401 or a revoke removed owns nothing.
  return ownerFrom(await chrome.storage.local.get(["je_email", "je_token", "je_refresh"]));
}

/** An account leaves this browser (sign-out, another account): its waiting answers and the ones given signed out are dropped. */
async function dropQueuedFor(owner) {
  if (owner) await answerQueue.drop(owner);
  await answerQueue.drop(null);
  // Meaning votes made with that account (072 D4) go too: never sent with another's sign-in.
  await voteQueue.drop();
  chrome.runtime.sendMessage({ type: "queueChanged" }).catch(() => {});
}

/**
 * Send the account's waiting answers (sign-in, back online, the timer, the
 * panel opening). Never the ones given signed out: the panel asks first.
 */
async function flushQueue() {
  const owner = (await getValidToken()) ? await queueOwner() : null;
  // The app's answers this browser holds (for this account): a waiting one older than the app's is never sent over it.
  const { je_autofill: copy } = await chrome.storage.local.get("je_autofill");
  const held = owner && String(copy?.email || "").toLowerCase() === owner ? copy.answers || [] : [];
  const out = owner ? await answerQueue.flush(owner, { held }) : { sent: 0, left: (await answerQueue.read()).length, dropped: 0 };
  // Meaning votes waiting on this browser go at the same moments (072 D4).
  flushVotes().catch(() => {});
  if (out.sent) autofill.refresh();
  await keepTimer(chrome.alarms, out.left).catch(() => {});
  return out;
}

/** Keep answers until the app has them (071 C-2), with the retry timer on. */
async function queueAnswers(answers, owner) {
  const n = await answerQueue.add(answers, { owner: owner === undefined ? await queueOwner() : owner });
  if (n) await keepTimer(chrome.alarms, n).catch(() => {});
  return n;
}

/**
 * Save the user's answers — or, when the app can't take them now, keep them
 * on this browser until it can (071 C-2). Never fails for being signed out
 * or offline: `queued` says how many wait. (A kept answer only seen again,
 * `confirmed`, is never queued.)
 */
async function keepCustomAnswers(answers) {
  const out = await saveCustomAnswers(answers);
  if (!out.error) return out;
  // Only what didn't go through for now (never an answer the app refused).
  const failed = new Set(out.failed || (answers || []).map((a) => a.question_key));
  const queued = await queueAnswers((answers || []).filter((a) => failed.has(a.question_key) && !a.confirmed));
  return queued ? { saved: out.saved || 0, queued } : out;
}

/** The answers a fill would use now: the held copy's, with the waiting ones on top. */
async function keptAnswersNow() {
  const { je_autofill: copy } = await chrome.storage.local.get("je_autofill");
  return (await answerQueue.merged(copy || { answers: [] }, await queueOwner()))?.answers || [];
}

/** The copy a fill gets, with the answers waiting on this browser (071 C-2): signed out, those alone fill. */
async function withQueued(got) {
  const entries = await answerQueue.read();
  if (!entries.length) return got;
  if (got?.signedIn && got.copy) return { ...got, copy: mergeQueued(got.copy, entries, String(got.copy.email || "").toLowerCase() || null) };
  if (got && !got.signedIn) {
    // Signed out: the answers given signed out; a sign-in that only expired: that account's own.
    const copy = signedOutCopy(entries, await queueOwner());
    return copy ? { ...got, copy, resume: null, coverLetter: null } : got;
  }
  return got;
}

// Spec 020: answers taught on one site before 0.36 become answers for every
// site, once per ACCOUNT (src/autofill/promote.js): recorded on the account,
// so another computer never repeats it and an answer deleted in the app stays
// deleted. Retried until it saves.
async function promoteOnce(copy) {
  if (!copy?.email || copy.promoted) return;
  const items = promotions(copy.taught || [], copy.answers || []);
  if (items.length) {
    const out = await saveCustomAnswers(items);
    if (out.error) return; // the next refresh tries again
    const { je_autofill: held } = await chrome.storage.local.get("je_autofill");
    if (held?.email === copy.email) {
      const keys = new Set(items.map((x) => x.question_key));
      held.answers = [...(held.answers || []).filter((a) => !keys.has(a.question_key)), ...items];
      await chrome.storage.local.set({ je_autofill: held });
    }
  }
  const token = await getValidToken();
  if (!token) return;
  const res = await wakeFetch(`${cfg.API_BASE}/v1/autofill/promoted`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  if (!res?.ok) return;
  const { je_autofill: held } = await chrome.storage.local.get("je_autofill");
  if (held?.email === copy.email) await chrome.storage.local.set({ je_autofill: { ...held, promoted: true } });
}

// Per-tab fill sessions (what each frame filled), for the side panel's review.
// Kept in storage.session: they survive the worker sleeping, and go with the
// browser session.
const fillKey = (tabId) => `je_fill:${tabId}`;

// One write at a time: frames reporting together must not overwrite each
// other's read-modify-write.
let fillWrites = Promise.resolve();
function storeFillSession(tabId, frameId, session) {
  fillWrites = fillWrites.catch(() => {}).then(async () => {
    const key = fillKey(tabId);
    const { [key]: held = { frames: {} } } = await chrome.storage.session.get(key);
    // `fillAt`: when this frame last reported a FILL (a panel action's report,
    // or the page changing after a fill, keeps it: spec 041).
    const prev = held.frames[frameId];
    held.frames[frameId] = { ...session, at: Date.now(), fillAt: session.action || session.refresh ? prev?.fillAt : Date.now() };
    await chrome.storage.session.set({ [key]: held });
    chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {});
  });
  return fillWrites;
}

/** A frame moved to another step in place (spec 053): its last step's review goes. */
function dropFrameSession(tabId, frameId) {
  fillWrites = fillWrites.catch(() => {}).then(async () => {
    const key = fillKey(tabId);
    const { [key]: held } = await chrome.storage.session.get(key);
    if (!held?.frames?.[frameId]) return;
    delete held.frames[frameId];
    await chrome.storage.session.set({ [key]: held });
    chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {});
  });
  return fillWrites;
}

// Does each tab have a form, and what is Autofill doing there (spec 016).
// The last fill on a tab left its files for the user's pick (spec 053: no
// saved job is this page): the press's result says so on the icon.
const heldKey = (tabId) => `je_held:${tabId}`;
// Fill records (spec 060): what happened to every box on a Fill press — ids
// and counts, never a value — kept until its step is left, then sent once;
// waiting in storage when the app can't be reached.
const fillStepKey = (tabId) => `je_fill_step:${tabId}`;
/** tab → the saved job its last fill was for: {saved_job_id, job_confidence}. */
const fillJobs = new Map();
// Quick-card suggestions (spec 060 B): only while the user's Smart boost is
// on, only questions that aren't personal, once a step; any failure is
// silence. Only the wording of questions is sent; the app answers with which
// earlier question of the user's asks the same, and the hint is built here
// from their own copy of their answers (classify/suggestHint.js).
const suggester = createSuggester({
  isOn: async () => (await chrome.storage.local.get("je_autofill")).je_autofill?.smart_boost === true,
  post: async (body) => {
    const token = await getValidToken();
    if (!token) return null;
    const res = await fetch(`${cfg.API_BASE}/v1/answers/suggest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok ? await res.json().catch(() => null) : null;
  },
});
chrome.tabs.onRemoved.addListener((tabId) => suggester.forget(tabId));
// One sealed AI pass per page (071 C, background/fillAssist.js): only while
// Smart boost is on; only the packet leaves (questions, their choices, which
// résumé and saved job); what the AI saw is kept for the tab's panel.
const fillAssist = createFillAssist({
  isOn: async () => (await chrome.storage.local.get("je_autofill")).je_autofill?.smart_boost === true,
  post: async (packet, signal) => {
    const token = await getValidToken();
    if (!token) return null;
    const res = await fetch(`${cfg.API_BASE}/v1/answers/fill-assist`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(packet),
      signal,
    });
    return res.ok ? await res.json().catch(() => null) : null;
  },
  store: {
    set: (key, value) => chrome.storage.session.set({ [key]: value }),
    remove: (key) => chrome.storage.session.remove(key),
    get: async (key) => (await chrome.storage.session.get(key))[key] || null,
    // Every tab's "What the AI saw" (signed out, or another account).
    clear: async () => {
      const all = await chrome.storage.session.get(null).catch(() => ({}));
      const keys = Object.keys(all).filter((k) => k.startsWith(SEEN_PREFIX));
      if (keys.length) await chrome.storage.session.remove(keys);
    },
  },
});
chrome.tabs.onRemoved.addListener((tabId) => fillAssist.forget(tabId));
// "Use AI" on any question and the résumé help (spec 087 US8/US9,
// background/aiAnswer.js): suggestions only, put in by the user's tap.
const aiAnswer = createAiAnswer({ post: (path, body, signal) => postApp(path, body, signal) });
// "Write it for me" (spec 086 B, background/essayDraft.js): an essay box's
// draft from the job this tab's fill was for; never put in a box by itself.
const essayDraft = createEssayDraft({
  post: async (path, body, signal) => {
    const token = await getValidToken();
    if (!token) return null;
    const res = await fetch(`${cfg.API_BASE}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    return res.ok ? await res.json().catch(() => null) : null;
  },
  get: async (path) => {
    const token = await getValidToken();
    if (!token) return null;
    const res = await fetch(`${cfg.API_BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    return res.ok ? await res.json().catch(() => null) : null;
  },
});
// Answer once (spec 086 A, background/answerOnce.js): a page's open boxes →
// the user's own past answers by meaning; and what a pair means.
async function postApp(path, body, signal) {
  const token = await getValidToken();
  if (!token) return null;
  const res = await fetch(`${cfg.API_BASE}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  return res.ok ? await res.json().catch(() => null) : null;
}
// Two calls a page (087 FR-18): the rules fast, then the AI's cards later.
const answerOnce = createAnswerOnce({
  post: (body, signal) => postApp("/v1/answers/answer-once", body, signal),
  postAi: (body, signal) => postApp("/v1/answers/answer-once/ai", body, signal),
});
// AI page mapping (087 PR 6): cards for boxes no rule read; fills only from
// the user's own confirmed map or the owner's promotion.
const fillMap = createFillMap({ post: (path, body, signal) => postApp(path, body, signal) });
/** One pair's verdict (086 A): never a value. 087 PR 4: whether the card
 * was the AI's, its likeness and the past wording it showed. */
function sendOnceVerdict(v, site) {
  if (!v?.question || !v.field_key || !["same", "different"].includes(v.verdict) || !["ai", "you"].includes(v.by)) return Promise.resolve(null);
  const score = Number(v.score);
  const mine = v.by === "you";
  const body = {
    question: String(v.question).slice(0, 500),
    field_key: String(v.field_key).slice(0, 80),
    verdict: v.verdict,
    by: v.by,
    ...(site ? { site: String(site).split("/")[0].slice(0, 255) } : {}),
    ...(mine && v.from_ai === true ? { from_ai: true } : {}),
    ...(mine && v.score != null && Number.isFinite(score) && score >= 0 && score <= 1 ? { score } : {}),
    ...(mine && typeof v.past_wording === "string" && v.past_wording.trim() ? { past_wording: v.past_wording.slice(0, 500) } : {}),
  };
  return postApp("/v1/answers/answer-once/verdict", body).catch(() => null);
}
/** A GET / DELETE on the app, signed in: the reply, or null. */
async function callApp(method, path) {
  const token = await getValidToken();
  if (!token) return null;
  const res = await fetch(`${cfg.API_BASE}${path}`, { method, headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  return res?.ok ? await res.json().catch(() => null) : null;
}
/** The site of the page on a tab, as a verdict names it (its host). */
async function tabSite(tabId) {
  if (tabId == null) return "";
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  try {
    return new URL(tab?.url || "").hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
// What the page read back and the review's taps (087 PR 4): kept in session
// storage until the app took them, so an orphaned content script loses
// nothing it handed over; flushed now (a restarted worker) and on each push.
const learnQueue = createLearnQueue({
  storage: chrome.storage.session,
  // A learned answer lifts answer once's "no past questions" pause (090 FR-106).
  post: (path, body) =>
    postApp(path, body)
      .then((r) => {
        if (r) answerOnce.forget();
        return r;
      })
      .catch(() => null),
});
learnQueue.flush().catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  // Signed out, or another account: nothing asked before is kept, nor what the AI saw.
  if (area === "local" && "je_autofill" in changes && changes.je_autofill.newValue?.email !== changes.je_autofill.oldValue?.email) {
    suggester.forget(null);
    fillAssist.forget(null);
    // Nor the application's review (086 C), nor whether it's on for this account.
    reviewLog.clearAll().catch(() => {});
    chrome.storage.session.remove(REVIEW_SWITCH_KEY).catch(() => {});
    answerOnce.forget();
    fillMap.forget();
  }
});

// The application's review (spec 086 C, background/reviewLog.js): every box
// filled on every page of one application and where its answer came from,
// kept in this browser's session storage only, for the panel's "Review this
// application". Behind the app's `review_sources` switch (asked once, kept
// for 30 minutes). Nothing here presses anything.
const reviewLog = createReviewLog({ storage: chrome.storage.session });
const REVIEW_SWITCH_KEY = "je_review_switch";
const REVIEW_SWITCH_MS = 30 * 60_000;
chrome.tabs.onRemoved.addListener((tabId) => reviewLog.forget(tabId).catch(() => {}));
async function reviewOn() {
  const email = String((await chrome.storage.local.get("je_email")).je_email || "").toLowerCase();
  const { [REVIEW_SWITCH_KEY]: held } = await chrome.storage.session.get(REVIEW_SWITCH_KEY).catch(() => ({}));
  if (held && held.email === email && Date.now() - held.at < REVIEW_SWITCH_MS) return held.on === true;
  const token = await getValidToken();
  if (!token) return false;
  const res = await fetchWithTimeout(`${cfg.API_BASE}/v1/review/switch`, { headers: { Authorization: `Bearer ${token}` } }, 10_000).catch(() => null);
  if (!res) return held?.email === email && held.on === true; // the app asleep: what it last said
  const on = res.ok && (await res.json().catch(() => null))?.on === true;
  await chrome.storage.session.set({ [REVIEW_SWITCH_KEY]: { on, email, at: Date.now() } }).catch(() => {});
  return on;
}

const fillRecords = createFillRecords({
  store: {
    get: async () => (await chrome.storage.local.get(FILL_RECORDS_KEY))[FILL_RECORDS_KEY] || [],
    set: (list) => chrome.storage.local.set({ [FILL_RECORDS_KEY]: list }),
  },
  install: async () => ({ install_id: await installId(), version: chrome.runtime.getManifest().version }),
  jobFor: async (tabId) => fillJobs.get(tabId) || null,
  // Which step of its application a tab is on: kept for the browser
  // session, so the count survives the worker sleeping.
  steps: {
    get: async (tabId) => (await chrome.storage.session.get(fillStepKey(tabId)))[fillStepKey(tabId)] || null,
    set: (tabId, v) => chrome.storage.session.set({ [fillStepKey(tabId)]: v }),
    remove: (tabId) => chrome.storage.session.remove(fillStepKey(tabId)),
  },
  // A record is only ever sent under the account that made it.
  owner: async () => String((await chrome.storage.local.get("je_email")).je_email || "").toLowerCase(),
  // Settings, "Help others fill faster" (the switch shared meaning votes
  // obey): each record says whether it may feed shared know-how (085-D).
  sharing: async () => (await chrome.storage.local.get(SHARE_OFF_KEY))[SHARE_OFF_KEY] !== true,
  post: async (body) => {
    const token = await getValidToken();
    if (!token) return "later";
    const res = await fetchWithTimeout(
      `${cfg.API_BASE}/v1/extension/fill-records`,
      { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) },
      15_000,
    ).catch(() => null);
    if (!res) return "later";
    if (res.ok) return "sent";
    // Signed out or told to slow down: later. Any other 4xx: the app will
    // never take this one (an older app, a newer Job Catcher) — dropped,
    // not retried forever. A server error: later.
    if (res.status === 401 || res.status === 403 || res.status === 408 || res.status === 429) return "later";
    return res.status >= 400 && res.status < 500 ? "refused" : "later";
  },
});
// The worker woke up: anything that waited goes now.
fillRecords.flush().catch(() => {});

const presence = createFillPresence({
  notify: (tabId) => chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {}),
  heldFiles: async (tabId) => {
    const { [heldKey(tabId)]: held } = await chrome.storage.session.get(heldKey(tabId)).catch(() => ({}));
    const tab = held ? await chrome.tabs.get(tabId).catch(() => null) : null;
    return !!held && !!tab?.url && held.page === pageOf(tab.url) && Date.now() - held.at < 5 * 60_000;
  },
  // An out-of-date Job Catcher's "NEW" shows on every tab (spec 034).
  idleBadge: () => updateBadge(),
});

// Keep going (spec 085 B2): the tab's run of Next presses, only when the
// user chose "the whole application" (085: je_step_mode, stepMode.js); never
// on an Apply for me / Apply with Claude run. One page at a time (the
// default) uses its `page` / `loaded` ops and the panel's `nextPage` below.
const keepGoing = createKeepGoing({
  storage: chrome.storage.session,
  setting: async () => chosenStepMode(await readStepMode(chrome.storage.sync)) === "whole",
  inRun: () => applyRun.inRun(),
  keepFilling: async (tab) => {
    const { [keepKey(tab.id)]: keep } = await chrome.storage.session.get(keepKey(tab.id));
    return !!keep?.on && (keep.until || 0) > Date.now() && sameApplication(keep, await applicationIn(tab));
  },
  application: (tab) => applicationIn(tab),
  sameApplication,
  pressing: (tabId) => presence.pressingNow(tabId),
  frames: async (tabId) => (await chrome.storage.session.get(fillKey(tabId)))[fillKey(tabId)]?.frames || {},
});
// The old Keep going switch becomes the new choice (085): on → the whole
// application; anything else → not chosen yet (the panel asks once).
migrateStepMode(chrome.storage.sync).catch(() => {});

// Job Catcher's own failures, for the owner's Bugs & ideas (spec 032): the
// kind, the page's site and path, Job Catcher's own words and its version;
// one per kind and page every 10 minutes, never retried, never throwing.
const caught = createCaughtReporter({
  version: chrome.runtime.getManifest().version,
  storage: chrome.storage.session,
  send: async (body) => {
    const token = await getValidToken();
    if (!token) return;
    await fetchWithTimeout(
      `${cfg.API_BASE}/v1/bugs/caught`,
      { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) },
      15_000,
    );
  },
});

// "Save this page for testing" (spec 053): every frame's page, personal
// details taken out here, sent only on the user's press.
const recorder = createRecorder({
  version: chrome.runtime.getManifest().version,
  collect: async (tabId) => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const results = await Promise.race([
      chrome.scripting.executeScript({ target: { tabId, allFrames: true }, injectImmediately: true, func: () => globalThis.__jecAutofill?.snapshot?.() ?? null }),
      new Promise((r) => setTimeout(() => r([]), 8000)), // a frame that never loads
    ]).catch(() => []);
    return { url: tab?.url || "", frames: results.filter((r) => r.result).map((r) => ({ frameId: r.frameId, ...r.result })) };
  },
  readCopy: async () => {
    if (!(await getValidToken())) return null;
    const got = await chrome.storage.local.get(["je_autofill", "je_resume_bytes", "je_chosen_resume"]);
    const held = got.je_autofill;
    if (!held) return null;
    const chosen = got.je_chosen_resume;
    const both = (k) => [...(held.history?.[k] || []), ...(chosen?.history?.[k] || [])];
    return {
      profile: held.profile,
      email: held.email,
      answers: withoutSecrets(held.answers),
      // Boxes taught with "Teach a box": their answers are the user's too.
      taught: held.taught || [],
      history: { work: both("work"), education: both("education") },
      resumeText: [got.je_resume_bytes?.text, chosen?.text].filter(Boolean).join("\n"),
    };
  },
  post: async (bytes) => {
    const token = await getValidToken();
    if (!token) return { ok: false, error: "Job Catcher is signed out. Sign in again, then send." };
    await wakeFetch(`${cfg.API_BASE}/health`, {}).catch(() => null);
    const res = await fetchWithTimeout(
      `${cfg.API_BASE}/v1/recordings`,
      { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/gzip" }, body: bytes },
      60_000,
    );
    if (res.status === 401) return { ok: false, error: "Job Catcher is signed out. Sign in again, then send." };
    if (!res.ok) return { ok: false, error: friendlyApiError(res.status, await res.text().catch(() => "")) };
    return { ok: true };
  },
});

// ---- Rung 3: Chrome's own keys and clicks (071 B) ---------------------------
// Only after the user said yes in the panel ("Allow typing" or Settings;
// "debugger" is a required permission since 0.78.1), never when they turned it off in Settings, and only
// while a fill press (or "Allow typing"'s retry) runs on that tab: detached
// as soon as it ends (background/trusted.js).
const TYPING_OFF_KEY = "je_typing_off";
const TYPING_ON_KEY = "je_typing_on";
const TYPING_NOT_NOW_KEY = "je_typing_not_now";
let trustedInst = null;
/** The debugger driver, once the permission is there (chrome.debugger exists only then). */
function trustedApi() {
  if (trustedInst) return trustedInst;
  if (!chrome.debugger?.attach) return null;
  trustedInst = createTrusted({
    dbg: chrome.debugger,
    mac: async () => (await chrome.runtime.getPlatformInfo()).os === "mac",
  });
  return trustedInst;
}
/** "granted" | "ask" (not allowed yet) | "off" (turned off in Settings).
 * The permission itself is a required one (Chrome drops "debugger" when it's
 * listed as optional): the user's yes is kept here, given from the panel. */
async function typingState() {
  const { [TYPING_OFF_KEY]: off, [TYPING_ON_KEY]: on } = await chrome.storage.local.get([TYPING_OFF_KEY, TYPING_ON_KEY]);
  if (off) return "off";
  return on ? "granted" : "ask";
}
/** Tabs where "Allow typing"'s retry is running. */
const typingRetry = new Set();
/** Is a press the user made filling this tab right now? */
/** Tabs where a press the USER made is running (never Apply for me or Claude's fill_page). */
const userPresses = new Set();
const pressRunning = (tabId) => userPresses.has(tabId) || typingRetry.has(tabId);
function endTyping(tabId) {
  return trustedInst?.end(tabId).catch(() => {});
}
// A worker that stopped mid-press left nothing attached: detach any session of ours.
if (chrome.debugger?.getTargets) {
  chrome.debugger
    .getTargets()
    .then((targets) => {
      for (const t of targets) if (t.attached && t.extensionId === chrome.runtime.id && t.tabId != null) chrome.debugger.detach({ tabId: t.tabId }).catch(() => {});
    })
    .catch(() => {});
}

/** How many boxes on a tab wait for "Allow typing" (every frame's report). */
async function typingNeed(tabId) {
  const key = fillKey(tabId);
  const { [key]: held } = await chrome.storage.session.get(key);
  const frames = Object.entries(held?.frames || {}).filter(([, f]) => (f?.typing || 0) > 0);
  return { need: frames.reduce((n, [, f]) => n + f.typing, 0), frames: frames.map(([id]) => Number(id)) };
}

/**
 * Press Autofill on a tab (panel, toolbar, shortcut, Claude) and keep a real
 * failure: a press that took too long, or got no answer from a page whose
 * reader was there (it had reported a form). Never pages Job Catcher can't
 * run on (the Web Store, a PDF), signed out or the app asleep.
 */
async function pressTab(tabId, { nonce = null, trusted = true } = {}) {
  // Too old to fill (spec 060): nothing is filled, from the panel, the
  // toolbar or the shortcut — the panel says "Update Job Catcher to fill".
  if (await fillBlocked()) {
    await presence.frameStatus(tabId, { phase: "problem", problem: "update" });
    return { ok: false, problem: "update", filled: 0, need: 0 };
  }
  const hadForm = await presence.get(tabId).then(
    (p) => !!p?.form,
    () => false,
  );
  // `nonce`: the panel's choice of files for this one press (spec 040).
  // `trusted`: Chrome's own typing may be used (071 B) — only in a press the
  // user made, never a run they aren't watching (Apply for me, Claude's fill_page).
  let out;
  if (trusted) userPresses.add(tabId);
  try {
    out = await presence.press(tabId, { nonce, trusted });
  } finally {
    if (trusted) userPresses.delete(tabId);
    // Chrome's own typing ends with the press (071 B): its bar goes.
    await endTyping(tabId);
  }
  if (out?.problem) {
    chrome.tabs
      .get(tabId)
      .then((t) => {
        const said = fillFailure({ problem: out.problem, url: t?.url, hadForm });
        if (said) caught.report("fill_failed", t?.url, said);
      })
      .catch(() => {});
  }
  return out;
}

// Apply with Claude (spec 022): photos, fill on request, the Submit block.
// The API with this browser's session or pass; null when signed out.
async function signedApi(path, init = {}) {
  const token = await getValidToken();
  if (!token) return null;
  const json = typeof init.body === "string";
  return fetchWithTimeout(`${cfg.API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(json ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
}

const applyRun = createApplyRun({
  api: signedApi,
  // A run the user isn't watching: never Chrome's own typing (071 B).
  press: (tabId) => pressTab(tabId, { trusted: false }),
  fillSession: (tabId) => getFillSession(tabId),
  // A press filling the tab (panel, toolbar): no photos then (spec 037).
  filling: (tabId) => presence.pressingNow(tabId),
  // A fill for another run than the one this tab's file tries were for: they
  // don't count any more (spec 037).
  onRunFill: async (tabId, runId) => {
    const k = filesKey(tabId);
    const { [k]: held } = await chrome.storage.session.get(k);
    if (held && (held.run || "") !== runId) await chrome.storage.session.remove(k);
  },
  // Apply for me (spec 045): the saved job a page links to decides whose
  // application it is; the run's tab keeps filling each step by itself.
  jobOf: async (tab) => (await linkedJob(tab).catch(() => null))?.id || null,
  // Where the run's job's application is: its apply link, the company's own.
  jobLinks: async (jobId) => {
    const job = await savedJobById(jobId);
    return [job?.url, job?.company_url].filter(Boolean);
  },
  keepOn: (tabId) => chrome.tabs.sendMessage(tabId, { type: "fillAction", action: "keep", value: true }).catch(() => null),
  // The run stopped or ended: its tab's next steps never fill by themselves
  // (the keep filling its first press turned on ends too).
  keepOff: async (tabId) => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab) await chrome.storage.session.set({ [keepKey(tabId)]: { on: false, ...(await applicationIn(tab)) } });
    await chrome.tabs.sendMessage(tabId, { type: "fillAction", action: "keep", value: false }).catch(() => null);
    chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {});
  },
});
// The worker just started (a reload, an update, Chrome stopped it): an open
// run's requests are carried on at once, not at the next page tick (spec 040).
applyRun.wake().catch(() => {});

// Job bots (spec 046 C): Job Catcher reads the boards' searches a bot run asks
// for, in one labeled tab of this browser, at a steady pace. The browser tests
// (an app on this computer) may shorten the waits; users' copies never do.
const localApp = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(cfg.API_BASE || "");
const bot = createBotRunner({
  api: signedApi,
  notify: () => chrome.runtime.sendMessage({ type: "botChanged" }).catch(() => {}),
  testPaceMs: localApp && Number.isFinite(cfg.BOT_TEST_PACE_MS) ? cfg.BOT_TEST_PACE_MS : null,
  testLoadMs: localApp && Number.isFinite(cfg.BOT_TEST_LOAD_MS) ? cfg.BOT_TEST_LOAD_MS : null,
  signedIn: async () => !!(await getValidToken()),
});
bot.keepAwake().catch(() => {});
chrome.runtime.onStartup?.addListener(() => bot.poll().catch(() => {}));

/** Super autofill runs here now: on, in time, for the application on screen (getKeepFilling's rule), or an Apply for me run's tab. */
async function keepRunning(tabId, keep) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return false;
  if (keep?.on && (keep.until || 0) > Date.now() && sameApplication(keep, await applicationIn(tab))) return true;
  return !!(await applyRun.keepFor(tab).catch(() => false));
}

async function getFillSession(tabId) {
  const key = fillKey(tabId);
  const pk = pendingKey(tabId);
  const kk = keepKey(tabId);
  const ik = pickKey(tabId);
  const sk = savedKey(tabId);
  const tk = trackedKey(tabId);
  const xk = submitStateKey(tabId);
  const fk = focusKey(tabId);
  const { [key]: held, [pk]: pending, [kk]: keep, [ik]: pick, [sk]: saved, [tk]: tracked, [xk]: submitState, [fk]: focus } = await chrome.storage.session.get([key, pk, kk, ik, sk, tk, xk, fk]);
  return {
    ...(held || { frames: {} }),
    // What the profile was missing, typed on a page: one tap to keep (answers are kept by themselves, 071 C-2).
    pending: { profile: pending?.profile || {}, fields: shownFields(pending?.fields) },
    // Super autofill is running for the application on screen (081 A: the
    // panel says whether it waits for a first press): on, in time, same job.
    keep: await keepRunning(tabId, keep),
    presence: await presence.get(tabId),
    pick: pick || null,
    // The box the user is in (spec 057 J3).
    focus: focus || null,
    // Answers saved on this tab, for "Saved N answers" (one kept as it already was isn't new: not listed).
    saved: (saved || []).filter((x) => !x.same),
    // A Submit just tracked on this tab (spec 034): the panel says so.
    tracked: tracked && Date.now() - tracked.at < 15 * 60_000 ? tracked : null,
    // What the site said after a Submit (spec 052): an error, or a
    // confirmation for a job Job Catcher couldn't tell.
    submitState: submitState && Date.now() - submitState.at < 15 * 60_000 ? submitState : null,
  };
}

/** The career profile's changed answers waiting for the tap (084 D49), as the panel shows them: label and answer. */


// What was saved automatically on this tab (spec 018), for the panel's
// "Saved N answers" with Edit / Undo. Values are the user's own, shown only
// in their panel; kept with the browser session.
const savedKey = (tabId) => `je_saved:${tabId}`;
let savedWrites = Promise.resolve();
function updateSaved(tabId, change) {
  savedWrites = savedWrites
    .catch(() => {})
    .then(async () => {
      const key = savedKey(tabId);
      const { [key]: list = [] } = await chrome.storage.session.get(key);
      await chrome.storage.session.set({ [key]: change(list).slice(-30) });
      chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {});
    });
  return savedWrites;
}

/**
 * Save answers the user gave, now. A company-specific question's answer is
 * kept for this site only ("site|question"); an essay as a saved answer
 * offered with "Use saved answer" ("essay|question"), never filled by itself.
 */
async function autoSaveAnswers(tabId, answers, site, companyKnown = true, owner = undefined) {
  // Whose these are, read when the page's message came (074 C review): given
  // signed out (null), they're only kept on this browser, never saved.
  if (owner === undefined) owner = await queueOwner();
  // Signed out (079 A): what waits on this browser now, to tell a mark the page still holds from one whose answer is gone.
  const waiting = owner ? [] : await answerQueue.pending(null);
  const { je_autofill: copy } = await chrome.storage.local.get("je_autofill");
  // What each question held before, the waiting answers included (071 C-2): Undo puts it back.
  const before = new Map((await keptAnswersNow()).map((a) => [a.question_key, a.answer]));
  // A profile fact typed into a box Job Catcher didn't know (spec 057 J3):
  // that box is the fact's on this site (taught), never a copy of the value.
  for (const a of answers) {
    if (!owner || !a?.fact || !a.fingerprint || !site) continue;
    const have = (copy?.taught || []).some((t) => t.site === site && t.profile_key === a.fact && sameBox(t.fingerprint, a.fingerprint));
    if (!have) await saveTaught({ site, fingerprint: a.fingerprint, profile_key: a.fact }, { owner });
  }
  // Where the answer was given (spec 060): the page's host, shown in My answers.
  const host = String(site || "").split("/")[0].slice(0, 255);
  const choices = (a) => ({
    ...(Array.isArray(a.options) && a.options.length ? { options: keptOptions(a.options) } : {}),
    ...(a.widget ? { widget: String(a.widget).slice(0, 20) } : {}),
    ...(host ? { host } : {}),
  });
  const items = [];
  // A kept answer Job Catcher filled that the user left as it is (spec 060):
  // seen again. Never a new answer, never a change to it or to whose it is —
  // and only one that is still kept.
  const confirmed = [];
  for (const a of answers) {
    const kept = a?.confirm ? (copy?.answers || []).find((k) => k.question_key === a.confirm) : null;
    if (!kept || secretAnswer(kept)) continue;
    confirmed.push({ question_key: kept.question_key, question_text: kept.question_text || String(a.question_text || "").slice(0, 500), answer: kept.answer, confirmed: true });
  }
  for (const a of answers) {
    if (!a?.question_key || !a.answer || secretAnswer(a)) continue;
    // Already kept as given signed out, and still on the page as it was (079
    // A): it waits for the sign-in card's Add — never saved by a later moment
    // on the page, nor after "Don't add"; and never kept again over a newer
    // answer given since on another page (a sign-in asks every open page).
    // Signed out, only while it still waits here (emptied or taken back since: kept again).
    const markScope = a.essay ? "essay" : a.company ? "site" : "all";
    if (a.signedOut === true && (owner || stillWaiting(waiting, queuedKeyOf(answerKey(markScope, site, a.question_key))))) continue;
    // One company's answer where the company can't be told apart (Indeed's
    // apply pages, LinkedIn): never saved, so it never reaches another company.
    if (a.company && !a.essay && (!site || !companyKnown)) continue;
    const scope = a.essay ? "essay" : a.company ? "site" : "all";
    const key = answerKey(scope, site, a.question_key);
    items.push({
      raw: `${scope}|${a.question_key}`,
      question_key: key,
      question_text: String(a.question_text || "").slice(0, 500),
      answer: String(a.answer).slice(0, scope === "essay" ? 4000 : 2000),
      scope,
      site,
      // What it was before: Undo puts it back (never deletes an older answer).
      previous: before.get(key) ?? null,
      // The list it was chosen from, the kind of box, where (spec 060).
      more: choices(a),
    });
  }
  if (!items.length && !confirmed.length) return [];
  const out = !owner ? { error: "NOT_SIGNED_IN" } : await saveCustomAnswers([...items.map(({ question_key, question_text, answer, more }) => ({ question_key, question_text, answer, ...more })), ...confirmed], { owner });
  if (!items.length) return [];
  // Which of the page's answers were kept as given signed out (079 A: the page marks only those).
  let kept = [];
  if (out.error) {
    // Not saved now (signed out, offline, the app asleep): kept on this
    // browser until it can be (071 C-2) — and used for the next fill at once.
    // Only the piece that failed, when the rest went through.
    const unsaved = out.failed ? items.filter((x) => out.failed.includes(x.question_key)) : items;
    // Signed out (079 A): a link the profile keeps (a LinkedIn changed by
    // hand in a box Fill put it in) waits as the profile's, so "Add" puts it
    // in the profile, never in My answers.
    const n = await queueAnswers(
      unsaved.map(({ question_key, question_text, answer, more }) => {
        const k = queuedKeyOf(question_key, owner);
        return k !== question_key ? { question_key: k, question_text, answer, value: answer } : { question_key, question_text, answer, ...more };
      }),
      owner,
    );
    if (!owner && n) kept = unsaved.map((x) => x.raw);
  }
  autofill.refresh();
  // Only what reached the account (or waits for it) says "Saved" in the
  // panel: answers given signed out wait for the sign-in card (079 A).
  if (!owner) return kept;
  await updateSaved(tabId, (list) => [
    ...list.filter((y) => !items.some((x) => x.question_key === y.question_key)),
    ...items.filter((x) => x.previous !== x.answer).map(({ raw, ...x }) => ({ ...x, at: Date.now() })),
  ]);
  return [];
}

/** The profile's links: kept as the profile's when given signed out (079 A). */
const PROFILE_LINKS = new Set(["linkedin_url", "github_url", "portfolio_url"]);

/**
 * The key an answer waits under on this browser: signed out, a link the
 * profile keeps ("@linkedin_url") waits as the profile's ("profile:linkedin_url"),
 * so "Add" puts it in the profile (079 A). `owner` null: signed out.
 */
function queuedKeyOf(key, owner = null) {
  return !owner && key.startsWith("@") && PROFILE_LINKS.has(key.slice(1)) ? `${PROFILE_PREFIX}${key.slice(1)}` : key;
}
/**
 * Does something given signed out still wait under this key? This answer,
 * or a newer one given since on another page (that one stays: an old page's
 * mark never brings its older answer back). Nothing waiting (emptied, taken
 * back): a marked answer is kept again.
 */
const stillWaiting = (waiting, key) => waiting.some((e) => e.question_key === key);

// The wordings the new path linked today (084 D33: each at most once a day):
// cleaned wordings and field keys, never an answer. Gone with the account.
const LINKS_KEY = "je_wording_links";

/**
 * What the answer matcher's boxes taught on a page (084 contracts 3.3,
 * autofill/profile/save.js): kept fills and picks link their wording, a
 * first answer for an empty field and new questions are saved (through the
 * answer queue, so offline they wait), and a changed answer waits for the
 * panel's "Update your profile?" tap (D49). With no account on this
 * browser nothing is kept: the new path only runs for a signed-in account.
 */
async function autoSaveCareer(tabId, msg, owner) {
  if (!owner) return;
  const { je_autofill: held, [LINKS_KEY]: links, je_match_index: idx } = await chrome.storage.local.get(["je_autofill", LINKS_KEY, "je_match_index"]);
  // The account's profile not held yet: every typed answer waits for a tap.
  const copy = held && String(held.email || "").toLowerCase() === owner ? held : null;
  const out = savesFor(msg, { copy, index: idx?.index || null, links: links || null, today: dayOf(Date.now()), owner });
  await chrome.storage.local.set({ [LINKS_KEY]: out.links });
  if (out.entries.length && (await queueAnswers(out.entries, owner))) flushQueue().catch(() => {});
  if (Object.keys(out.pending).length) {
    await updatePending(tabId, (p) => {
      p.fields = { ...(p.fields || {}), ...out.pending };
    });
  }
}

/** Profile answers typed on a page: the profile's empty fields are filled; changes wait for a tap. */
async function autoSaveProfile(tabId, fields, asked = {}, owner = undefined, givenSignedOut = []) {
  if (owner === undefined) owner = await queueOwner();
  // Already kept as given signed out and unchanged since (079 A): only the
  // sign-in card's Add puts it in the account, and it's never kept again
  // over a newer answer given on another page.
  // (Signed out, only while it still waits here: emptied or taken back since, it's kept again.)
  const waiting = owner ? [] : await answerQueue.pending(null);
  fields = Object.fromEntries(
    Object.entries(fields || {}).filter(([k]) => !givenSignedOut.includes(k) || (!owner && !stillWaiting(waiting, `${PROFILE_PREFIX}${k}`))),
  );
  // Signed out (074 C): kept on this browser like any answer — it fills the
  // next application's box, and goes to the profile only on the sign-in
  // card's "Add". (`asked`: the page's question, for the card.)
  if (!owner) {
    const items = Object.entries(fields)
      .filter(([, v]) => v != null && String(v).trim())
      .map(([k, v]) => ({ question_key: `${PROFILE_PREFIX}${k}`, question_text: String(asked?.[k] || k.replace(/_/g, " ")).slice(0, 500), answer: String(v), value: v }));
    // The keys kept as given signed out (079 A: the page marks only those).
    return items.length && (await queueAnswers(items, null)) ? Object.keys(fields).filter((k) => fields[k] != null && String(fields[k]).trim()) : [];
  }
  const { je_autofill: held } = await chrome.storage.local.get("je_autofill");
  // The account's profile not held yet (just signed in, the copy still on
  // its way): nothing is saved by itself; every field waits for a tap (074 C review).
  const mine = !!held && String(held.email || "").toLowerCase() === owner;
  const profile = held?.profile || {};
  // The same as the profile already says: nothing new. What it was missing is
  // saved; a different value, or a legal fact or the age (085-E), waits for the tap.
  const split = profileSplit(fields, profile, mine, sameProfileValue);
  const fresh = split.fresh;
  let changed = split.changed;
  if (Object.keys(fresh).length) {
    const out = await saveProfileFields(fresh, { owner });
    if (out.error === "OWNER_CHANGED") {
      // Another account signed in meanwhile: kept for the one it was given with, never shown to this one.
      await queueAnswers(Object.entries({ ...fresh, ...changed }).map(([k, v]) => ({ question_key: `${PROFILE_PREFIX}${k}`, question_text: String(asked?.[k] || k.replace(/_/g, " ")).slice(0, 500), answer: String(v), value: v })), owner);
      return;
    }
    if (out.ok) {
      autofill.refresh();
      await updateSaved(tabId, (list) => [
        ...list,
        ...Object.entries(fresh).map(([k, v]) => ({ question_key: `profile:${k}`, question_text: k.replace(/_/g, " "), answer: String(v), scope: "profile", at: Date.now() })),
      ]);
    } else {
      changed = { ...changed, ...fresh };
    }
  }
  if (Object.keys(changed).length) {
    await updatePending(tabId, (p) => {
      p.profile = { ...p.profile, ...changed };
    });
  }
}

// The résumé picked for an application (spec 020), kept per saved job (or per
// page when the page isn't a saved job) — never per tab, so going to another
// job in the same tab never takes the last job's résumé along.
const choiceKeyFor = (job, url) => (job ? `je_resume_choice:job:${job.id}` : `je_resume_choice:page:${pageId(url || "")}`);

// The saved jobs, held here so the background can tell which job a page is
// even with the panel closed (the panel's own matching, shared).
const SAVED_CACHE = "je_saved_cache";
const SAVED_CACHE_MS = 2 * 60_000;

async function linkedJob(tab) {
  if (!tab?.url) return null;
  let { [SAVED_CACHE]: cache } = await chrome.storage.local.get(SAVED_CACHE);
  // A list kept before jobs carried their pay (spec 052) and ids (spec 053)
  // is read again whole, once.
  const shaped = !!cache?.jobs?.every((j) => "pay" in j && "refs" in j);
  if (!cache || !shaped || Date.now() - (cache.at || 0) > SAVED_CACHE_MS) {
    await listSaved(shaped ? cache?.version || null : null).catch(() => {});
    ({ [SAVED_CACHE]: cache } = await chrome.storage.local.get(SAVED_CACHE));
  }
  return matchJob(tab, cache?.jobs || []);
}

async function matchJob(tab, jobs, { carry = true } = {}) {
  if (!jobs.length) return null;
  const { je_not_this: notThis = {}, je_page_job: pinned = {} } = await chrome.storage.local.get(["je_not_this", "je_page_job"]);
  const pid = pageId(tab.url);
  const facts = await factsFor(tab);
  const direct = bestJobMatch({ url: tab.url, title: tab.title || "" }, jobs, notThis[pid] || [], pinned[pid], { facts, confirmed: await confirmedFor(tab) });
  if (direct || tab.id == null || !carry) return direct || null;
  // After a sign-in on the same site, the job the panel knew for this tab a
  // moment ago (spec 054; the panel keeps it, context.ts carriedJob).
  const key = `je_tab_job:${tab.id}`;
  const { [key]: memo } = await chrome.storage.session.get(key).catch(() => ({}));
  return carriedJob(memo, tab.url, jobs, notThis[pid] || []);
}

/** End the tab's remembered job (spec 054) on a page it can't be carried to. */
async function dropTabJob(tabId, tab) {
  const key = `je_tab_job:${tabId}`;
  const { [key]: memo } = await chrome.storage.session.get(key).catch(() => ({}));
  if (!memo) return;
  if (!memoLasts(memo, tab.url, await ownJob(tab))) await chrome.storage.session.remove(key);
}

// What each tab's page says about its job (spec 053, src/pageFacts.js), as
// its top frame last read it: only for the address it was read on.
const factsKey = (tabId) => `je_facts:${tabId}`;
async function factsFor(tab) {
  if (tab?.id == null) return null;
  const { [factsKey(tab.id)]: held } = await chrome.storage.session.get(factsKey(tab.id)).catch(() => ({}));
  return held && pageOf(held.url) === pageOf(tab.url) ? held.facts : null;
}

/** A page's facts as the panel and matcher may hold them: short strings only. */
function cleanFacts(f) {
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
  const list = (v, n, len) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x).slice(0, n).map((x) => x.slice(0, len)) : []);
  return { titles: list(f?.titles, 4, 200), company: str(f?.company, 200), location: str(f?.location, 200), refs: list(f?.refs, 10, 40) };
}

/**
 * Ask which saved job an application is before using any résumé (spec 053):
 * an application page (an applicant system, or an address that says apply),
 * for someone with saved jobs to pick from.
 */
async function asksForJob(tab) {
  if (!tab?.url) return false;
  let path = "";
  try {
    path = new URL(tab.url).pathname;
  } catch {
    return false;
  }
  if (!applicantHost(tab.url) && !detectAts(tab.url) && !/\b(apply|application)/i.test(path)) return false;
  const { [SAVED_CACHE]: cache } = await chrome.storage.local.get(SAVED_CACHE);
  return !!cache?.jobs?.length;
}

/**
 * A job saved from a board, known here by the posting's own id (its
 * requisition id, spec 053): this application becomes the job's company
 * link, so the app's Apply opens it and the next visit is known at once.
 * Once per page; the server keeps only a link that names one posting.
 */
const learnedHere = new Set();
async function learnFromRef(tab, job) {
  const page = pageOf(tab.url);
  if (learnedHere.has(page) || job.company_url || !onJobBoard(job.url) || onJobBoard(tab.url) || !postingLevelId(tab.url)) return;
  // Only the page's ADDRESS naming the job's posting id: words on a page
  // (another job's id in a list) never teach a link by themselves.
  if (!addressNamesJob(tab.url, job)) return;
  learnedHere.add(page);
  await learnCompanyLink(job.id, tab.url);
}

// The saved job the user said a page is (spec 053). Kept by the page (its
// #/route too) only when its address names one posting; any other page (a
// careers home, a step with no id) keeps it for this tab's visit only.
const PAGE_CONFIRM = "je_page_confirm";
const CONFIRM_KEEP = 300;
const confirmTabKey = (tabId) => `je_confirm_tab:${tabId}`;

/** The job the user said this tab's page is, else undefined. */
async function confirmedFor(tab) {
  if (tab?.id == null || !tab.url) return undefined;
  const page = pageOf(tab.url);
  const { [PAGE_CONFIRM]: held = {} } = await chrome.storage.local.get(PAGE_CONFIRM);
  // 090 FR-505: kept under the posting when the address names one.
  const kept = confirmedJob(held, tab.url);
  if (kept) return kept;
  const { [confirmTabKey(tab.id)]: visit } = await chrome.storage.session.get(confirmTabKey(tab.id)).catch(() => ({}));
  return visit?.page === page ? visit.jobId : undefined;
}

async function confirmPageJob(tab, jobId) {
  const page = pageOf(tab.url);
  const pid = pageId(tab.url);
  const { [PAGE_CONFIRM]: held = {}, je_not_this: notThis = {} } = await chrome.storage.local.get([PAGE_CONFIRM, "je_not_this"]);
  // 090 FR-505: under the posting (confirmKeys), so a step whose query
  // changes still knows it; every older key for this page goes.
  const keys = confirmKeys(tab.url);
  const rest = Object.fromEntries(Object.entries(held).filter(([k]) => !keys.includes(k)));
  const kept = Object.entries(rest).slice(-(CONFIRM_KEEP - 1));
  const lasting = jobId && answerLasts(tab.url);
  const next = { ...Object.fromEntries(kept), ...(lasting ? { [keys[0]]: jobId } : {}) };
  const unhidden = jobId && notThis[pid] ? { ...notThis, [pid]: notThis[pid].filter((x) => x !== jobId) } : notThis;
  await chrome.storage.local.set({ [PAGE_CONFIRM]: next, je_not_this: unhidden });
  if (jobId && !lasting) await chrome.storage.session.set({ [confirmTabKey(tab.id)]: { page, jobId } });
  else await chrome.storage.session.remove(confirmTabKey(tab.id));
}

/**
 * "Not this job?" on a page the user (or its posting id) linked to `jobId`
 * (spec 053): the answer goes, and a link the job learned from this very
 * page goes from the account too. False when the app couldn't be reached.
 */
async function forgetPageJob(tab, jobId) {
  const keys = confirmKeys(tab.url);
  const { [PAGE_CONFIRM]: held = {} } = await chrome.storage.local.get(PAGE_CONFIRM);
  if (keys.some((k) => held[k] === jobId)) {
    const rest = Object.fromEntries(Object.entries(held).filter(([k, v]) => !(keys.includes(k) && v === jobId)));
    await chrome.storage.local.set({ [PAGE_CONFIRM]: rest });
  }
  const { [confirmTabKey(tab.id)]: visit } = await chrome.storage.session.get(confirmTabKey(tab.id)).catch(() => ({}));
  if (visit?.jobId === jobId) await chrome.storage.session.remove(confirmTabKey(tab.id));
  learnedHere.delete(pageOf(tab.url));
  const job = await savedJobById(jobId);
  const hereKey = postingKey(tab.url)?.key;
  if (!job?.company_url || !(samePosting(job.company_url, tab.url) || (!!hereKey && postingKey(job.company_url)?.key === hereKey))) return true;
  const token = await getValidToken();
  if (!token) return false;
  const res = await wakeFetch(`${cfg.API_BASE}/v1/saved-jobs/${encodeURIComponent(jobId)}/company-link/forget`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url: String(tab.url).slice(0, 2000) }),
  }).catch(() => null);
  if (!res?.ok) return false;
  if ((await res.json().catch(() => null))?.forgot) await listSaved(null).catch(() => {});
  return true;
}

/** A message from the extension's own pages (the panel), never a web page. */
function fromExtension(sender) {
  return String(sender?.url || "").startsWith(chrome.runtime.getURL(""));
}

/** A saved job from the list held here, by id. */
async function savedJobById(id) {
  const { [SAVED_CACHE]: cache } = await chrome.storage.local.get(SAVED_CACHE);
  return (cache?.jobs || []).find((j) => j.id === id) || null;
}

/** The saved job a page is by itself: a direct match only (never one carried
 * over a sign-in, spec 054), never a fetch. */
async function ownJob(tab) {
  if (!tab?.url) return null;
  const { [SAVED_CACHE]: cache } = await chrome.storage.local.get(SAVED_CACHE);
  return matchJob(tab, cache?.jobs || [], { carry: false });
}

/** Save the job's company link (the user's Yes, spec 040). False when the app couldn't be reached or refused. */
async function learnCompanyLink(jobId, url) {
  const token = await getValidToken();
  if (!token) return false;
  // A sleeping server wakes for it (Render's cold start).
  const res = await wakeFetch(`${cfg.API_BASE}/v1/saved-jobs/${encodeURIComponent(jobId)}/company-link`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url: String(url).slice(0, 2000) }),
  }).catch(() => null);
  if (!res?.ok) return false;
  // Learned: the list carries it from now on.
  if ((await res.json().catch(() => null))?.saved) await listSaved(null).catch(() => {});
  return true;
}

// A press's nonce → the saved job its fill used ("Use <job>'s…", spec 041).
const filledWith = new Map();
// A tailored résumé is the job's own now (spec 041): the old one kept for
// "the next Autofill" (any job's) is never used, and goes.
chrome.storage.local.remove(["je_staged_resume", "je_staged_bytes"]).catch(() => {});

const tabJobs = createTabJobs({
  ownMatch: ownJob,
  learnLink: learnCompanyLink,
  // A suggested job's files are held for the user's pick only when it has some.
  hasFiles: async (id) => {
    const job = await savedJobById(id);
    return !!(job?.resume_id || job?.cover_letter_id);
  },
  run: { opened: (tab, opener) => applyRun.tabOpened(tab, opener), landed: (tab, openerId) => applyRun.tabLanded(tab, openerId) },
});

// Which job's résumé fills this application (spec 085 part C), only while
// the work_experience switch is on: one tap in the panel, per application.
const workChoice = createWorkChoice({ fetchCopy: () => autofill.refresh() });

// The job Use AI, Write a draft and the résumé help write for (090 FR-208):
// the last fill's (kept in the session: a worker restart keeps it), the
// page's own, or the user's pick for this page. Never a suggestion.
const aiJob = createAiJob({
  session: {
    get: (k) => chrome.storage.session.get(k),
    set: (o) => chrome.storage.session.set(o),
    remove: (k) => chrome.storage.session.remove(k),
  },
  linked: (tab) => linkedJob(tab),
  confirmed: async (tab) => (await workChoice.held(tab).catch(() => null))?.jobId || (await confirmedFor(tab).catch(() => undefined)) || null,
  // The tab's job lasts as the tab job does (spec 054): never onto another company's page.
  lasts: async (memo, tab) => !!tab?.url && (memo.url === tab.url || memoLasts({ url: memo.url, jobId: memo.saved_job_id, at: memo.at || 0 }, tab.url, await ownJob(tab))),
});

/** The job a panel's AI press on this tab writes for, or null (the panel asks). */
async function aiJobFor(tabId) {
  if (typeof tabId !== "number") return null;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return aiJob.jobFor(tab || { id: tabId });
}

/** The saved job this page is tied to (085 C): the page's own, else the one an Apply press suggests here. */
async function workTie(tab, own) {
  if (own) return own.id;
  return (await tabJobs.suggestion(tab).catch(() => null))?.jobId || null;
}

/** What a fill on this tab does about work experience (085 C); null: the switch is off, today's path. */
async function workFor(tab, own) {
  if (!(await workChoice.isOn())) return null;
  return workStep({ on: true, tieId: await workTie(tab, own), held: await workChoice.held(tab) });
}

/**
 * The panel's card (085 C): `getWorkChoice` says the tied job and whether
 * this application is confirmed; `confirmWorkChoice` is the user's one tap
 * (the tied job, or `jobId` null: the usual résumé); `clearWorkChoice` is
 * "Change". Never on an Apply with Claude run's tab (its own résumé).
 */
async function workChoiceMessage(msg) {
  const tab = typeof msg.tabId === "number" ? await chrome.tabs.get(msg.tabId).catch(() => null) : null;
  if (!tab || !(await workChoice.isOn()) || (await applyRun.runFor(tab).catch(() => null))) return { ok: msg.type === "getWorkChoice", on: false };
  if (msg.type === "clearWorkChoice") {
    await workChoice.clear(tab.id);
    changed(tab.id);
    return { ok: true, on: true };
  }
  const own = await linkedJob(tab).catch(() => null);
  const tieId = await workTie(tab, own);
  if (msg.type === "confirmWorkChoice") {
    const jobId = typeof msg.jobId === "string" ? msg.jobId : null;
    // A tie only an Apply press suggested gives way to the user's own pick
    // (090 FR-504); a page that IS a job takes that job or the usual résumé.
    const suggested = !!tieId && !own;
    // The job picked must be one of the user's saved jobs.
    const mine = !jobId || jobId === tieId || !!(await savedJobById(jobId));
    const ok = mine && (await workChoice.confirm(tab, tieId, jobId, { suggested }));
    // Use AI and the drafts write for it from now on (090 FR-208).
    if (ok && jobId) await aiJob.remember(tab.id, { saved_job_id: jobId, job_confidence: "asked" }, tab.url);
    changed(tab.id);
    return { ok, on: true };
  }
  const held = await workChoice.held(tab);
  const step = workStep({ on: true, tieId, held });
  const brief = (j) => (j ? { jobId: j.id, title: j.title || "", company: j.company || "", hasResume: !!j.resume_id, hasLetter: !!j.cover_letter_id } : null);
  const tie = brief(tieId ? await savedJobById(tieId) : null);
  const done = step.step === "job" || step.step === "usual";
  return { ok: true, on: true, tie, asking: step.step === "ask", confirmed: done ? { jobId: held.jobId || null, title: held.jobId ? (await savedJobById(held.jobId))?.title || "" : "" } : null };
}

/** A past job's follow-up answered on its card (085 C): kept for that job in the account. */
async function saveWorkFollowUp(msg) {
  const kinds = new Set(["reason_leaving", "supervisor", "supervisor_phone", "may_contact"]);
  const key = typeof msg.key === "string" ? msg.key.slice(0, 255) : "";
  const answer = typeof msg.answer === "string" ? msg.answer.slice(0, 200) : "";
  if (!key || !kinds.has(msg.kind) || !answer || !(await workChoice.isOn())) return { ok: false };
  const token = await getValidToken();
  if (!token) return { ok: false };
  const res = await wakeFetch(`${cfg.API_BASE}/v1/autofill/work-follow-ups`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ job_key: key, job_label: String(msg.label || "").slice(0, 300), answers: { [msg.kind]: answer } }),
  }).catch(() => null);
  if (!res?.ok) return { ok: false };
  await autofill.keepFollowUp(key, msg.kind, answer).catch(() => {});
  return { ok: true };
}

/**
 * This application's résumé: a linked job's own (set in the panel or the app
 * — the job is the one source of truth), else one chosen for this page.
 */
async function resumeFor(tab) {
  const job = await linkedJob(tab);
  const key = choiceKeyFor(job, tab?.url);
  const { [key]: held } = await chrome.storage.session.get(key);
  if (job) {
    const resumeId = job.resume_id || null;
    // A failure note only counts for the résumé it was about.
    const failed = !!resumeId && held?.failedFor === resumeId;
    return { key, choice: failed ? { resumeId, filename: held.filename || "", failed: true } : null, resumeId, job };
  }
  return { key, choice: held || null, resumeId: held ? held.resumeId || null : null, job: null };
}

// Your name, email and phone are learned only from an explicit "Always use
// this", never from pointing alone (spec 020 review).
const IDENTITY_LEARN = new Set(["@first_name", "@last_name", "@full_name", "@email", "@email_confirm", "@phone"]);

async function listResumes() {
  const token = await getValidToken();
  if (!token) return { ok: false, error: "NOT_SIGNED_IN" };
  const res = await wakeFetch(`${cfg.API_BASE}/v1/ai/resumes`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  if (!res?.ok) return { ok: false, error: "Couldn't load your résumés" };
  const rows = await res.json().catch(() => []);
  return { ok: true, resumes: (Array.isArray(rows) ? rows : []).map((r) => ({ id: r.id, filename: r.filename, active: !!r.is_active })) };
}

async function setJobResume(jobId, resumeId, usual = false) {
  const token = await getValidToken();
  if (!token) return { ok: false };
  const res = await wakeFetch(`${cfg.API_BASE}/v1/saved-jobs/${encodeURIComponent(jobId)}/resume`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ resume_id: resumeId, usual }),
  }).catch(() => null);
  return { ok: !!res?.ok };
}

/**
 * Remember an answer for a question on every site (spec 020): saved under its
 * learn key, and in the local copy at once so the next fill uses it.
 * Returns the answer it replaced, for Undo.
 */

async function learnAnswer(learn, answer) {
  const { je_autofill: held } = await chrome.storage.local.get("je_autofill");
  const previous = (held?.answers || []).find((a) => a.question_key === learn.key)?.answer ?? null;
  const item = { question_key: learn.key, question_text: String(learn.question_text || learn.key).slice(0, 500), answer: String(answer).slice(0, 2000) };
  // Refused as a secret (spec 093): nothing is kept on this browser either.
  const refused = answerRefusal(item);
  if (refused) return { ok: false, error: refused };
  const out = await saveCustomAnswers([item]);
  if (out.error) return { ok: false, error: out.error };
  if (out.secrets) return { ok: false, error: PRIVATE_SAY };
  if (held) {
    held.answers = [...(held.answers || []).filter((a) => a.question_key !== item.question_key), item];
    await chrome.storage.local.set({ je_autofill: held });
  }
  autofill.refresh();
  return { ok: true, previous };
}

async function forgetCustomAnswer(questionKey) {
  const token = await getValidToken();
  if (!token) return { ok: false, error: "NOT_SIGNED_IN" };
  const res = await fetch(`${cfg.API_BASE}/v1/users/me/custom-answers/${encodeURIComponent(questionKey)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => null);
  return res?.ok ? { ok: true } : { ok: false, error: "Couldn't undo it" };
}

// The panel holds a port while pointing: closing the panel stops it.
try {
  chrome.runtime.onConnect.addListener((port) => {
    const m = /^pick:(\d+)$/.exec(port.name || "");
    if (!m) return;
    port.onDisconnect.addListener(() => {
      const tabId = Number(m[1]);
      chrome.storage.session.get(pickKey(tabId)).then((held) => held[pickKey(tabId)] && stopPick(tabId));
    });
  });
} catch {
  /* runtime unavailable */
}

// "Point at a box" (spec 017): pointing in every frame of the tab, the box the
// user clicked (its question + fingerprint, never a value), and the answer
// they chose — filled in that frame, then remembered in their account.
const pickKey = (tabId) => `je_pick:${tabId}`;
// The box the user is in on the page (spec 057 J3): what the panel's "This box" card shows.
const focusKey = (tabId) => `je_focus:${tabId}`;
/** The "This box" card goes when its box's frame moved on, or the box left the page (074). `fieldId` null: any box of that frame. */
async function forgetFocus(tabId, frameId, fieldId = null) {
  const { [focusKey(tabId)]: focus } = await chrome.storage.session.get(focusKey(tabId));
  if (!focus || (focus.frameId ?? 0) !== (frameId ?? 0)) return;
  if (fieldId != null && focus.field?.id !== fieldId) return;
  await chrome.storage.session.remove(focusKey(tabId));
  changed(tabId);
}
const changed = (tabId) => chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {});
// A panel press that reaches into one frame of the page (071 P): a site that
// hangs, or a reader that never answers, gets this long, then the panel
// hears "didn't answer" instead of waiting with a spinning button.
const PAGE_ACTION_MS = 60_000;
const PAGE_SLOW = { ok: false, reason: "slow", error: "The page didn't answer in time. Check it on the page, then try again." };
function toFrame(tabId, message, opts, ms = PAGE_ACTION_MS) {
  let timer;
  return Promise.race([
    chrome.tabs.sendMessage(tabId, message, opts).catch(() => null),
    new Promise((r) => (timer = setTimeout(() => r(PAGE_SLOW), ms))),
  ]).finally(() => clearTimeout(timer));
}

async function startPick(tabId) {
  await chrome.storage.session.set({ [pickKey(tabId)]: { state: "pointing", at: Date.now() } });
  chrome.tabs.sendMessage(tabId, { type: "startPick" }).catch(() => {});
  changed(tabId);
}

async function stopPick(tabId) {
  chrome.tabs.sendMessage(tabId, { type: "stopPick" }).catch(() => {});
  await chrome.storage.session.remove(pickKey(tabId));
  changed(tabId);
}

/** Remember a taught box in the account (it rides in the autofill bundle). */
async function saveTaught({ site, fingerprint, profile_key, answer }, { owner } = {}) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  if (owner !== undefined && (await queueOwner()) !== owner) return { error: "OWNER_CHANGED" };
  // A Social Security number is never a taught answer (spec 092), and a box
  // whose label, placeholder, name or id asks for a secret is never taught
  // at all (spec 093).
  if (secretAnswer({ fingerprint, question_text: fingerprint?.label, answer: profile_key ? "" : answer })) return { error: "Private. Job Catcher never keeps it." };
  const res = await fetch(`${cfg.API_BASE}/v1/autofill/taught`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(profile_key ? { site, fingerprint, profile_key } : { site, fingerprint, answer }),
  }).catch(() => null);
  if (!res?.ok) return { error: "Couldn't remember it this time" };
  const body = await res.clone().json().catch(() => ({}));
  // In the copy right away (the next page fills it even before the copy is
  // fetched again), then the account's version.
  const { id } = await res.json().catch(() => ({}));
  const { je_autofill: held } = await chrome.storage.local.get("je_autofill");
  if (held) {
    held.taught = [
      ...(held.taught || []).filter((t) => !(t.site === site && sameBox(t.fingerprint, fingerprint))),
      { id, site, fingerprint, profile_key: profile_key || null, answer: profile_key ? null : answer },
    ];
    await chrome.storage.local.set({ je_autofill: held });
  }
  autofill.refresh();
  chrome.runtime.sendMessage({ type: "taughtChanged" }).catch(() => {});
  return { ok: true, id: body.id };
}

async function taughtApi(method, path = "") {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  const res = await fetch(`${cfg.API_BASE}/v1/autofill/taught${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => null);
  if (!res?.ok) return { error: "Couldn't reach Job Enhancer" };
  if (method === "DELETE") {
    autofill.refresh();
    chrome.runtime.sendMessage({ type: "taughtChanged" }).catch(() => {});
  }
  return { ok: true, items: method === "GET" ? await res.json() : undefined };
}

// What the user typed that the app could remember (answers and profile
// answers), noticed when they moved on — kept per tab until saved or dismissed.
// Never saved without the user's press in the side panel.
const pendingKey = (tabId) => `je_pending:${tabId}`;
const keepKey = (tabId) => `je_keep:${tabId}`;
const filesKey = (tabId) => `je_files:${tabId}`; // file boxes tried (spec 037)

const KEEP_MS = 2 * 60 * 60 * 1000; // keep filling lasts an application, not forever

/** The application a tab is on (spec 044): its saved job, and its address's job part. */
async function applicationIn(tab, url = tab?.url) {
  const job = tab?.url ? await linkedJob(tab).catch(() => null) : null;
  return { job: job?.id || null, app: applicationOf(url || "") };
}

let pendingWrites = Promise.resolve();
function updatePending(tabId, change) {
  pendingWrites = pendingWrites
    .catch(() => {})
    .then(async () => {
      const key = pendingKey(tabId);
      const { [key]: held = { profile: {} } } = await chrome.storage.session.get(key);
      change(held);
      await chrome.storage.session.set({ [key]: held });
      chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {});
    });
  return pendingWrites;
}

/** The account signed in now (its email), "" when none: an Undo is refused for another one (074). */
async function accountNow() {
  if (!(await getValidToken())) return "";
  return String((await chrome.storage.local.get("je_email")).je_email || "").toLowerCase();
}
// Signed out then and now (answers kept on this browser) is the same one.
const sameAccount = async (account) => String(account ?? "").toLowerCase() === (await accountNow());

/** A profile field as the app holds it now: read fresh, else this browser's copy. */
async function profileFieldNow(key) {
  const token = await getValidToken();
  if (token) {
    const res = await fetch(`${cfg.API_BASE}/v1/users/me/application-profile`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
    if (res?.ok) {
      const body = await res.json().catch(() => null);
      if (body && typeof body === "object") return { value: body[key] ?? null };
    }
  }
  const copy = (await chrome.storage.local.get("je_autofill")).je_autofill?.profile;
  return copy ? { value: copy[key] ?? null } : null;
}
const sameValue = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

/** Merge profile fields onto the saved profile (never wiping other fields). */
async function saveProfileFields(fields, { owner } = {}) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  if (owner !== undefined && (await queueOwner()) !== owner) return { error: "OWNER_CHANGED" };
  // Never a Social Security number, in any profile field (spec 092).
  fields = Object.fromEntries(Object.entries(fields || {}).filter(([k, v]) => !secretValue(v, k)));
  // Only the chosen fields: the profile save merges, so nothing else changes.
  const res = await fetch(`${cfg.API_BASE}/v1/users/me/application-profile`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(fields),
  });
  if (res.ok) return { ok: true };
  return { error: res.status === 422 ? "One of those values isn't valid. Uncheck it and try again." : "Couldn't save your profile" };
}

async function clearFillSession(tabId) {
  await chrome.storage.session.remove(fillKey(tabId)).catch(() => {});
  chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {});
}

try {
  // Which job each tab is applying for (spec 040).
  chrome.tabs.onCreated.addListener((tab) => {
    tabJobs.opened(tab).catch(() => {});
  });
  chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
    if (info.status === "complete") tabJobs.loaded(tab).catch(() => {});
    // The one-tap résumé choice ends where its application ends (085 C).
    if (info.status === "complete") workChoice.loaded(tab).catch(() => {});
    // Pages seen lately, for "Report a problem" (spec 054), and a one-page
    // app's moves that load no page (spec 056 D3).
    if (info.status === "complete" || info.title || info.url) noteRecentPage(tab).catch(() => {});
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    chrome.tabs.get(tabId).then(noteRecentPage, () => {});
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    tabJobs.closed(tabId).catch(() => {});
    workChoice.closed(tabId).catch(() => {});
    // Its fill records are done: sent as they last were (spec 060).
    fillJobs.delete(tabId);
    aiJob.forget(tabId).catch(() => {});
    fillRecords.tabDone(tabId).catch(() => {});
    clearFillSession(tabId);
    presence.clear(tabId);
    chrome.storage.session.remove([pendingKey(tabId), keepKey(tabId), pickKey(tabId), focusKey(tabId), savedKey(tabId), trackedKey(tabId), submitKey(tabId), submitStateKey(tabId), `je_edits:${tabId}`, filesKey(tabId), factsKey(tabId), confirmTabKey(tabId), heldKey(tabId), `je_tab_job:${tabId}`]).catch(() => {});
  });
  // A new page in the tab: last page's review no longer applies.
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (!info.url) return;
    // Any change of address, the #part too: a choice of files was for that page.
    tabJobs.moved(tabId).catch(() => {});
    // The one-tap résumé choice ends on another posting with no page load too (085 C).
    workChoice.loaded({ ...tab, id: tabId, url: info.url }).catch(() => {});
    // The job this tab knew ends on a page the carry refuses (spec 054), with the panel closed too.
    dropTabJob(tabId, { ...tab, id: tabId, url: info.url }).catch(() => {});
    clearFillSession(tabId);
    // What the AI saw was for the last page (074): never shown on this one.
    fillAssist.forget(tabId);
    // The box the user was in was on the last page (spec 057 J3).
    chrome.storage.session.remove(focusKey(tabId)).catch(() => {});
    // Pointing ends with the page (an in-page step change keeps the old copy).
    chrome.storage.session.get(pickKey(tabId)).then((held) => {
      if (!held[pickKey(tabId)]) return;
      chrome.tabs.sendMessage(tabId, { type: "stopPick" }).catch(() => {});
      chrome.storage.session.remove(pickKey(tabId)).then(() => changed(tabId));
    });
    // The new page reports its own form; ask again once it has settled, in
    // case a frame reported before this cleared it (an in-page address change).
    presence.clear(tabId).then(() => setTimeout(() => presence.probe(tabId), 1000));
  });
} catch {
  /* tabs API unavailable */
}

// The keyboard shortcut (chrome://extensions/shortcuts): fill the active tab.
try {
  chrome.commands.onCommand.addListener(async (command) => {
    if (command !== "autofill") return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) pressTab(tab.id); // the badge shows how it went
  });
} catch {
  /* commands API unavailable */
}

// The résumé parsed into structured work history — the extension fills Workday
// "Work Experience" sections from it. Returns { entries: [...] } (never throws).
async function getWorkHistory(resumeId) {
  const token = await getValidToken();
  if (!token) return { entries: [] };
  const qs = resumeId ? `?resume_id=${encodeURIComponent(resumeId)}` : "";
  const res = await fetch(`${cfg.API_BASE}/v1/ai/work-history${qs}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: "{}",
  });
  if (!res.ok) return { entries: [] };
  return res.json().catch(() => ({ entries: [] }));
}

// The user's Claude Project link — one source of truth on the account, shared
// with the web app (edit in either, both update).
async function getClaudeProjectUrl() {
  const token = await getValidToken();
  if (!token) return { ok: false, url: "" };
  const res = await fetch(`${cfg.API_BASE}/v1/users/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { ok: false, url: "" };
  const me = await res.json().catch(() => ({}));
  return { ok: true, url: me.claude_project_url || "" };
}

async function saveClaudeProjectUrl(url) {
  const token = await getValidToken();
  if (!token) return { ok: false };
  const res = await fetch(`${cfg.API_BASE}/v1/users/me/claude-project`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ claude_project_url: url || "" }),
  });
  return { ok: res.ok };
}

// Save answers the user just taught us (learn-as-you-go). Returns { saved }.
const SAVE_ANSWERS_MS = 25_000;
async function saveCustomAnswers(answers, { owner } = {}) {
  // Never a code the site sent, a password, a PIN… (spec 055): the one
  // way answers reach the app, so nothing else can send one.
  const kept = withoutSecrets(answers);
  if (!kept.length) return { saved: 0, secrets: (answers || []).length };
  answers = kept;
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  // Given by another account than the one signed in now (074 C review): never sent with this one's token.
  if (owner !== undefined && (await queueOwner()) !== owner) return { error: "OWNER_CHANGED" };
  // When this save started: a waiting answer given before it is older than what this sends (071 C-2).
  const started = Date.now();
  // In pieces (spec 060): the app refuses a save of more than 200 answers
  // whole; a long application's answers go 100 at a time, in order, and a
  // piece that fails is the only one not saved (`failed`).
  let kept_now = 0; // how many answers the app holds after the last piece
  const { failed, refused } = await saveInChunks(answers, async (chunk) => {
    // Never longer than a box write is given (071 P): a stuck save is a failed
    // piece, said as one, never a Fix left waiting behind it. 25 s: under
    // Chrome's 30 s stop for a worker's fetch.
    const res = await fetchWithTimeout(
      `${cfg.API_BASE}/v1/users/me/custom-answers`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ answers: chunk }),
      },
      SAVE_ANSWERS_MS,
    );
    // A bad answer in the piece (071 C-2): split until it's alone, the rest go through.
    if (!res.ok) return refusedStatus(res.status) ? "refused" : false;
    const saved = await res.json().catch(() => []);
    kept_now = Array.isArray(saved) ? saved.length : 0;
    return true;
  });
  // The app has these now: an older answer to the same question still
  // waiting on this browser never fills again nor overwrites them (071 C-2).
  // (A kept answer only seen again, `confirmed`, says nothing new.)
  const out = new Set([...failed, ...refused]);
  const took = answers.filter((a) => !out.has(a) && !a.confirmed).map((a) => a.question_key);
  if (took.length) await answerQueue.settle(took, await queueOwner(), started).catch(() => {});
  const refusedKeys = refused.map((a) => a.question_key);
  if (refused.length) console.warn("JE answers refused by the app", refused.length);
  if (failed.length) return { error: "Couldn't save answers", failed: failed.map((a) => a.question_key), ...(refused.length ? { refused: refusedKeys } : {}), ...(failed.length < answers.length ? { partly: true } : {}) };
  // Every answer refused: said as an error, never queued to be refused again.
  if (refused.length && refused.length === answers.length) return { error: "The app didn't take this answer", failed: [], refused: refusedKeys };
  // Answer once asks again next time (090 FR-106: no 5-minute "no past" pause).
  answerOnce.forget();
  return { saved: kept_now, ...(refused.length ? { refused: refusedKeys } : {}) };
}

// Bump usage insights for remembered answers autofill just reused. Best-effort —
// never blocks or errors the fill flow (returns { ok } quietly).
async function markAnswersUsed(questionKeys) {
  const keys = Array.isArray(questionKeys) ? questionKeys : [];
  if (!keys.length) return { ok: true };
  const token = await getValidToken();
  if (!token) return { ok: false };
  const res = await fetch(`${cfg.API_BASE}/v1/users/me/custom-answers/used`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ question_keys: keys }),
  }).catch(() => null);
  return { ok: !!res?.ok };
}

// AI document for the job being applied to, written from the active resume +
// the job's stored description. docType is "cover_letter" or "resume".
// Returns { content, docId } or { error }.
async function generateDocument(jobListingId, docType) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  const resumesRes = await fetch(`${cfg.API_BASE}/v1/ai/resumes`, { headers });
  if (resumesRes.status === 401) return { error: "NOT_SIGNED_IN" };
  const resumes = resumesRes.ok ? await resumesRes.json() : [];
  const active = resumes.find((r) => r.is_active);
  if (!active) return { error: "NO_RESUME" };

  const res = await fetch(`${cfg.API_BASE}/v1/ai/generate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      resume_id: active.id,
      document_type: docType === "resume" ? "resume" : "cover_letter",
      job_listing_id: jobListingId,
    }),
  });
  if (res.status === 429) return { error: "AI rate limit — try again in a minute" };
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.warn("JE doc generation failed", res.status, text);
    return { error: friendlyApiError(res.status, text) || "Generation failed" };
  }
  const doc = await res.json();
  return {
    content: doc.edited_content || doc.content || "",
    docId: doc.id,
    resumeFilename: active.filename || "",
  };
}

// The "use my own Claude" bridge: build a ready-to-paste prompt (job + resume +
// instructions) on the server so it matches exactly what NVIDIA is asked. The
// user pastes it into their OWN Claude — no key, no ToS risk. Returns
// { prompt, job_title, company } or { error }.
async function buildPrompt(jobListingId, docType) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  const resumesRes = await fetch(`${cfg.API_BASE}/v1/ai/resumes`, { headers });
  if (resumesRes.status === 401) return { error: "NOT_SIGNED_IN" };
  const resumes = resumesRes.ok ? await resumesRes.json() : [];
  const active = resumes.find((r) => r.is_active);
  if (!active) return { error: "NO_RESUME" };

  const res = await fetch(`${cfg.API_BASE}/v1/ai/prompt`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      resume_id: active.id,
      document_type: docType === "resume" ? "resume" : "cover_letter",
      job_listing_id: jobListingId,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return { error: friendlyApiError(res.status, text) || "Couldn't build the prompt" };
  }
  const d = await res.json();
  return {
    prompt: d.prompt,
    jobTitle: d.job_title,
    company: d.company,
    resumeId: active.id,
    resumeFilename: active.filename || "",
  };
}

// Save text the user generated in their own Claude (the bridge) so it lands in
// the same document + PDF pipeline as AI-generated docs. Returns { docId } or { error }.
async function saveManualDocument(jobListingId, docType, content, resumeId) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  const res = await fetch(`${cfg.API_BASE}/v1/ai/documents/manual`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      resume_id: resumeId || null,
      document_type: docType === "resume" ? "resume" : "cover_letter",
      job_listing_id: jobListingId,
      content,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return { error: friendlyApiError(res.status, text) || "Couldn't save" };
  }
  const doc = await res.json();
  return { docId: doc.id };
}

// The user's own cover letter for a saved job (spec 041: typed in the Write
// tab, or what their own Claude wrote): it becomes the job's letter, so the
// job's application gets it. No AI. Returns { docId } or { error }.
async function writeOwnLetter(savedJobId, text) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  const res = await wakeFetch(`${cfg.API_BASE}/v1/saved-jobs/${encodeURIComponent(savedJobId)}/cover-letter/write`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text: String(text || "") }),
  }).catch(() => null);
  if (!res) return { error: UNREACHABLE };
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return { error: res.status === 422 ? "That letter is empty or too long." : friendlyApiError(res.status, body) || "Couldn't save it. Try again." };
  }
  const doc = await res.json().catch(() => null);
  // The job's letter changed: the list carries it from now on.
  await listSaved(null).catch(() => {});
  return { docId: doc?.id || null };
}

// A résumé tailored in the Write tab (its document) becomes the job's own
// résumé (spec 041): uploaded on this job's application, and only there.
async function useResumeForJob(savedJobId, docId) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  const res = await wakeFetch(`${cfg.API_BASE}/v1/saved-jobs/${encodeURIComponent(savedJobId)}/resume/document`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ document_id: String(docId || "") }),
  }).catch(() => null);
  if (!res) return { error: UNREACHABLE };
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return { error: friendlyApiError(res.status, body) || "Couldn't use it for this job. Try again." };
  }
  const out = await res.json().catch(() => null);
  if (!out?.resume_id) return { error: "Couldn't use it for this job. Try again." };
  // The job's résumé changed: the list carries it from now on.
  await listSaved(null).catch(() => {});
  return { resumeId: out.resume_id };
}

// A saved job's cover letter, to show and change in the Write tab (spec 041).
async function getJobLetter(letterId) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  const res = await wakeFetch(`${cfg.API_BASE}/v1/autofill/cover-letters/${encodeURIComponent(letterId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => null);
  if (!res?.ok) return { error: "Couldn't load this job's letter." };
  const body = await res.json().catch(() => null);
  return typeof body?.text === "string" ? { text: body.text } : { error: "Couldn't load this job's letter." };
}

// A generated document's PDF, base64-encoded so the panel can trigger a
// download (the /pdf endpoint needs the auth header — window.open can't).
async function getDocumentPdf(docId) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  const res = await fetch(`${cfg.API_BASE}/v1/ai/documents/${docId}/pdf`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { error: "Couldn't build the PDF" };
  const bytes = new Uint8Array(await res.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { b64: btoa(binary) };
}

// My Jobs' Mark applied, sent after its Undo time (spec 050): the panel hears
// how it went (markAppliedDone) and the list is read again.
const laterMarks = createLaterMarks({
  run: async (job) => {
    let ok = false;
    try {
      ok = !!(await markApplied(job))?.matched;
    } catch {
      ok = false;
    }
    await listSaved(null).catch(() => {});
    chrome.runtime.sendMessage({ type: "jobSaved" }).catch(() => {});
    chrome.runtime.sendMessage({ type: "markAppliedDone", id: job.id, ok }).catch(() => {});
  },
});

// A submit tracked on a tab: "Saved and marked applied" in the panel (spec 034).
const trackedKey = (tabId) => `je_tracked:${tabId}`;
const recentSubmits = new Map(); // tab + posting → when (one Submit, one save)
const markedOnTab = new Map(); // tab → when its Submit was last tracked (a confirmation after it adds nothing)

// Auto-track: the user submitted an application on an ATS page (`tab`: the
// page's own tab), or pressed Mark applied in the panel (`job.id`).
async function markApplied(job, tab = null) {
  const token = await getValidToken();
  if (!token) return { matched: false };
  let id = job.id || null;
  if (tab?.id != null) {
    // The page fires twice (a double click): once is enough.
    const once = `${tab.id}|${job.create?.url || job.title}`;
    if (Date.now() - (recentSubmits.get(once) || 0) < 30_000) return { matched: true, repeat: true };
    recentSubmits.set(once, Date.now());
    markedOnTab.set(tab.id, Date.now());
    // On an applicant system's application (Workday, Greenhouse, Lever: its
    // page only reports its final Submit), the saved job this page is — the
    // same posting — no guessing by name. Anywhere else (a search box on a
    // saved job's page) never: the old exact title + company match only.
    if (!id && detectAts(tab.url || "")) id = (await linkedJob(tab).catch(() => null))?.id || null;
  }
  const out = await postMarkApplied(token, job, id).catch(() => ({ matched: false }));
  if (tab?.id != null && !out.matched) {
    // Nothing was marked (spec 053): the site's own confirmation after it
    // still counts, and the job an Apply suggested here is still the one.
    markedOnTab.delete(tab.id);
    recentSubmits.delete(`${tab.id}|${job.create?.url || job.title}`);
  }
  if (out.matched && tab?.id != null) {
    // The application was sent: the job an Apply suggested here is done (spec 040).
    tabJobs.submitted(tab.id).catch(() => {});
    workChoice.submitted(tab.id).catch(() => {});
    // Its saved name when it's a saved job (the page's own can differ).
    const title = (id && (await savedJobById(id))?.title) || job.title || "";
    await chrome.storage.session.set({ [trackedKey(tab.id)]: { created: !!out.created, title, at: Date.now() } });
    await chrome.storage.session.remove([submitKey(tab.id), submitStateKey(tab.id)]).catch(() => {});
    await listSaved(null).catch(() => {});
    chrome.runtime.sendMessage({ type: "jobSaved" }).catch(() => {});
    chrome.runtime.sendMessage({ type: "sessionChanged", tabId: tab.id }).catch(() => {});
  }
  return out;
}

async function postMarkApplied(token, job, id) {
  const res = await fetch(`${cfg.API_BASE}/v1/saved-jobs/mark-applied`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    // The saved job's own id when it's known: that job, no guessing. A
    // Workday application for a job never saved carries what to save it as.
    body: JSON.stringify({
      title: job.title || "",
      company: job.company || "",
      ...(id ? { saved_job_id: id } : {}),
      ...(!id && job.create ? { create: job.create } : {}),
    }),
  });
  if (!res.ok) return { matched: false };
  return res.json();
}

// Applied tracking on any site (spec 052). The user's own final Submit press
// in a tab (`submitKey`: when, and the job the page was then), then what the
// site said (`submitStateKey`): an error ("Unable to authenticate request":
// never marked), or its confirmation for a job Job Catcher can't tell (the
// panel's Mark applied takes it from there).
const submitKey = (tabId) => `je_submit:${tabId}`;
const submitStateKey = (tabId) => `je_submit_state:${tabId}`;
const TRACKED_MS = 15 * 60_000;

// The page after a Submit is read only when it's the very next one, on the
// same site, this soon.
const NEXT_PAGE_MS = 2 * 60_000;

/** "jobs.example.co.uk" → "example.co.uk" (enough to tell a page's own frames from an ad's). */
function regDomain(url) {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
  const parts = host.split(".");
  const two = parts.slice(-2).join(".");
  return parts.length > 2 && /^(co|com|org|net|gov|ac|edu)\.[a-z]{2}$/.test(two) ? parts.slice(-3).join(".") : two;
}

/** A message from the page itself, a frame of its own site, or an applicant system's frame (iCIMS) — never an ad's. */
function fromPageFrame(sender) {
  if (sender?.tab?.id == null) return false;
  if (sender.frameId === 0 || sender.frameId == null) return true;
  // A frame the page wrote itself (about:blank, about:srcdoc) has no address
  // of its own: its origin is the page's (spec 053, LinkedIn's Easy Apply).
  const where = /^https?:/i.test(sender.url || "") ? sender.url : sender.origin || "";
  return regDomain(where) === regDomain(sender.tab.url || "") || applyFrameHost(where);
}

/**
 * The saved job a tab's application surely is: the page's own when it's an
 * applicant system's (as markApplied) or names the saved job's own posting;
 * else the job an Apply press suggested there. Never a title-and-company
 * guess on any other site.
 */
async function applyingJob(tab) {
  const own = await linkedJob(tab).catch(() => null);
  if (own) {
    const here = postingKey(tab.url || "");
    const same = (u) => !!here && !!u && postingKey(u)?.key === here.key;
    if (applicantHost(tab.url || "") || same(own.url) || same(own.company_url)) return { id: own.id, via: "page" };
  }
  const offered = await tabJobs.suggestion(tab).catch(() => null);
  return offered?.jobId ? { id: offered.jobId, via: "suggested" } : null;
}

async function noteSubmitPressed(tab, application) {
  if (tab?.id == null) return;
  const job = await applyingJob(tab);
  // An application, surely: the button or its form says so (a résumé box),
  // an applicant system's page, an Apply press led here, or Job Catcher filled it.
  const { [fillKey(tab.id)]: held } = await chrome.storage.session.get(fillKey(tab.id));
  const filled = Object.keys(held?.frames || {}).length > 0;
  const isApp = !!application || !!applicantHost(tab.url || "") || !!detectAts(tab.url || "") || job?.via === "suggested" || filled;
  await chrome.storage.session.set({
    [submitKey(tab.id)]: { at: Date.now(), url: tab.url || "", application: isApp, ...(job ? { jobId: job.id, via: job.via } : {}) },
  });
  await chrome.storage.session.remove(submitStateKey(tab.id)).catch(() => {});
  chrome.runtime.sendMessage({ type: "sessionChanged", tabId: tab.id }).catch(() => {});
}

async function freshSubmit(tabId) {
  const { [submitKey(tabId)]: rec } = await chrome.storage.session.get(submitKey(tabId));
  return rec && Date.now() - rec.at < SUBMIT_FRESH_MS ? rec : null;
}

/**
 * Is this page the very next one after a Submit in its tab? Same site,
 * within NEXT_PAGE_MS; the first page to ask claims it, and only that page
 * (its frames too) is read; any later page never.
 */
async function nextPageAfterSubmit(tab) {
  if (tab?.id == null) return false;
  const rec = await freshSubmit(tab.id);
  if (!rec || Date.now() - rec.at > NEXT_PAGE_MS) return false;
  if (regDomain(tab.url || "") !== regDomain(rec.url || "")) return false;
  if (rec.next) return rec.next === tab.url;
  await chrome.storage.session.set({ [submitKey(tab.id)]: { ...rec, next: tab.url } });
  return true;
}

async function setSubmitState(tabId, state) {
  await chrome.storage.session.set({ [submitStateKey(tabId)]: { ...state, at: Date.now() } });
  chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {});
}

/**
 * The site said the application was sent, after the user's own Submit in
 * this tab. Moved to Applied only when all is sure: the press was on an
 * application (noteSubmitPressed), the words say "application"/"applied",
 * and the job is the one the press was for — the page's own at the press,
 * or the job an Apply press suggested when the words name it. Never the
 * job of the page shown now. Anything less: the panel says the site said
 * it was sent and offers Mark applied. Never twice for one Submit.
 */
async function appliedConfirmed(tab, { words, sure, after }) {
  if (tab?.id == null) return { ok: false };
  const rec = await freshSubmit(tab.id);
  if (!rec) return { ok: true, ignored: true };
  // The page after the Submit: only the very next one (nextPageAfterSubmit claimed it).
  if (after && (rec.next !== tab.url || Date.now() - rec.at > NEXT_PAGE_MS)) return { ok: true, ignored: true };
  const { [trackedKey(tab.id)]: tracked } = await chrome.storage.session.get(trackedKey(tab.id));
  // Tracked already by this Submit (Workday's, Greenhouse's own), or being tracked now.
  if (tracked && Date.now() - tracked.at < TRACKED_MS && tracked.at >= rec.at) return { ok: true, already: true };
  if (Date.now() - (markedOnTab.get(tab.id) || 0) < 60_000) return { ok: true, already: true };
  let id = rec.via === "page" ? rec.jobId : null;
  if (!id && rec.via === "suggested" && rec.jobId) {
    const offered = await savedJobById(rec.jobId);
    // Its title only. Never its company (spec 053 review): a sibling posting
    // at the same company ("Thank you for applying to <Company>!") would
    // mark the wrong job; that case asks with Mark applied instead.
    if (offered && namesJob(`${words} ${tab.title || ""}`, offered.title)) id = offered.id;
  }
  if (!id || !sure || !rec.application) {
    await setSubmitState(tab.id, { kind: "sent", words: String(words || "").slice(0, 200) });
    return { ok: true, matched: false };
  }
  const job = await savedJobById(id);
  const out = await markApplied({ id, title: job?.title || "", company: job?.company || "" }, tab);
  // Marked: markApplied ended the suggestion and the Submit's record. Not
  // marked (the app couldn't be reached, no such job): both stay, and the
  // panel offers Mark applied.
  if (!out.matched) await setSubmitState(tab.id, { kind: "sent", words: String(words || "").slice(0, 200) });
  return { ok: true, ...out };
}

/**
 * The panel's Mark applied on a page with no saved job linked (spec 052):
 * the job this application is for, else the job read off the page — saved
 * from it and marked applied, or the saved job with its title and company.
 */
async function markAppliedHere(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.url) return { ok: false, error: "This tab is gone." };
  const rec = await freshSubmit(tabId);
  const job = (await applyingJob(tab)) || (rec?.jobId ? { id: rec.jobId } : null);
  if (job?.id) {
    const saved = await savedJobById(job.id);
    const out = await markApplied({ id: job.id, title: saved?.title || "", company: saved?.company || "" }, tab);
    return out.matched ? { ok: true, ...out } : { ok: false, error: "Couldn't mark it. Try again." };
  }
  const read = await chrome.tabs.sendMessage(tabId, { type: "extractJob" }, { frameId: 0 }).catch(() => null);
  const page = read?.ok ? read.job : null;
  const url = /^https?:/.test(page?.url || "") ? page.url : tab.url;
  if (!page?.title || !page?.company) return { ok: false, error: "Couldn't tell which job this is. Save it below, then press Mark applied." };
  const create = { url, title: String(page.title).slice(0, 500), company: String(page.company).slice(0, 255), location: String(page.location || "").slice(0, 255) || "Not specified" };
  const out = await markApplied({ title: create.title, company: create.company, create }, tab);
  return out.matched ? { ok: true, ...out } : { ok: false, error: "Couldn't mark it. Try again." };
}

// Bulk sync: applications the extension read off the user's Indeed "My jobs"
// page → the backend matches each to a saved job (or imports it) at the mapped
// stage. Returns { updated, imported, skipped, outcomes } or { error }.
async function syncApplications(applications) {
  const token = await getValidToken();
  if (!token) return { error: "NOT_SIGNED_IN" };
  const res = await fetch(`${cfg.API_BASE}/v1/saved-jobs/sync-applications`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ applications }),
  });
  if (res.status === 401) {
    await chrome.storage.local.remove(["je_token", "je_expires", "je_refresh"]);
    return { error: "NOT_SIGNED_IN" };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.warn("JE sync failed", res.status, text);
    return { error: friendlyApiError(res.status, text) || "Sync failed" };
  }
  return res.json();
}

// Our backend runs on a free tier that SLEEPS after ~15 min idle and takes
// 30-75s to wake. A single fetch during that window fails (network error) or
// returns a 502/503/504 while the dyno boots. wakeFetch retries those transient
// failures with backoff (~50s of waits total) so a cold backend still loads
// instead of looking broken. Supabase auth never sleeps, so only API_BASE calls
// need this.
const _sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const _WAKE_BACKOFF_MS = [2000, 3000, 5000]; // retries after the first attempt

// fetch with a HARD timeout. Without this, a stalled connection (which is what a
// cold/half-awake backend can do) leaves the promise pending forever and the
// panel is stuck on "Loading…". AbortController turns that into a clean failure
// we can retry, so the UI always resolves to jobs or a Retry button.
async function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// `timeoutMs`: each try's limit. Connect's wake-up uses 25 s: Chrome stops
// a worker whose fetch waits 30 s, losing the press (spec 041).
async function wakeFetch(url, options, timeoutMs = 30000) {
  let lastErr;
  for (let attempt = 0; attempt <= _WAKE_BACKOFF_MS.length; attempt++) {
    try {
      const res = await fetchWithTimeout(url, options, timeoutMs);
      // 502/503/504 = still waking; anything else (200/401/404/4xx) is a real
      // answer, so return it and stop retrying.
      if (res.status !== 502 && res.status !== 503 && res.status !== 504) return res;
      lastErr = new Error(`upstream ${res.status}`);
    } catch (e) {
      lastErr = e; // network error, timeout/abort — backend unreachable or cold
    }
    if (attempt < _WAKE_BACKOFF_MS.length) await _sleep(_WAKE_BACKOFF_MS[attempt]);
  }
  throw lastErr;
}

// Unreachable even after waiting out a cold start. Report the failure — NEVER
// return an empty list here, or the panel shows "no saved jobs" when the real
// problem is the server didn't answer.
const UNREACHABLE =
  "Can't reach Job Enhancer — the server may be waking up or your connection is down.";

// The user's saved jobs for the panel — a change check, not a full download.
// Pass the version from the last answer: if nothing changed the server replies
// {changed:false} without reading the list. Otherwise it sends the slim list
// (title, company, location, URL, applied date). Never the descriptions.
async function listSaved(version) {
  const token = await getValidToken();
  if (!token) return { signedIn: false };
  const qs = version ? `?version=${encodeURIComponent(version)}` : "";
  let res;
  try {
    res = await wakeFetch(`${cfg.API_BASE}/v1/saved-jobs/summary${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    return { signedIn: true, error: UNREACHABLE };
  }
  // A dead session: clear it so the panel prompts a fresh sign-in instead of
  // silently showing "No saved jobs".
  if (res.status === 401) {
    await chrome.storage.local.remove(["je_token", "je_expires", "je_refresh"]);
    return { signedIn: false };
  }
  // A backend from before the change check: use the old list, which the
  // panel's once-a-minute schedule still keeps cheap. Remove after deploy.
  if (res.status === 404) return listSavedLegacy(token);
  if (!res.ok) {
    return { signedIn: true, error: `Couldn't load your saved jobs (error ${res.status}).` };
  }
  const parsed = parseSummary(await res.json().catch(() => null));
  if (parsed.changed && parsed.jobs) await chrome.storage.local.set({ [SAVED_CACHE]: { version: parsed.version, jobs: parsed.jobs, at: Date.now() } });
  else if (parsed.changed === false) {
    const { [SAVED_CACHE]: cache } = await chrome.storage.local.get(SAVED_CACHE);
    if (cache?.version === parsed.version) await chrome.storage.local.set({ [SAVED_CACHE]: { ...cache, at: Date.now() } });
  }
  return { signedIn: true, ...parsed };
}

async function listSavedLegacy(token) {
  let res;
  try {
    res = await wakeFetch(`${cfg.API_BASE}/v1/saved-jobs/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    return { signedIn: true, error: UNREACHABLE };
  }
  if (!res.ok) {
    return { signedIn: true, error: `Couldn't load your saved jobs (error ${res.status}).` };
  }
  const data = await res.json().catch(() => null);
  if (!Array.isArray(data)) {
    return { signedIn: true, error: "Unexpected response from the server." };
  }
  const jobs = data.map((sj) => ({
    id: sj.id,
    job_listing_id: sj.job_listing_id,
    title: sj.job_listing?.title || "Untitled",
    company: sj.job_listing?.company || "",
    location: sj.job_listing?.location || "",
    url: sj.job_listing?.apply_url || "",
    applied: !!sj.applied_at,
    pay: null,
  }));
  return { signedIn: true, changed: true, version: null, jobs };
}

// ---- "Report a problem here" (spec 032): the owner's only -------------------
// What happened, the page (site and path only), the version, and a picture of
// the visible page if asked: never another tab, never a tab switch.

async function pagePicture(tab) {
  if (!tab?.active) return { reason: "not_showing" };
  const win = await chrome.windows.get(tab.windowId).catch(() => null);
  if (!win || win.state === "minimized") return { reason: "not_showing" };
  const shot = await capture(chrome, tab.windowId); // waits for a free slot (2 a second)
  // Only this page: dropped if the tab or its page changed meanwhile.
  const now = await chrome.tabs.get(tab.id).catch(() => null);
  if (!now?.active || placeOf(now.url) !== placeOf(tab.url)) return { reason: "changed" };
  return shot ? { shot } : { reason: "failed" };
}

const NOT_OWNER = "Only the app's owner can send reports from here.";

// The pages seen lately (spec 054): a report can be about one of them.
async function recentPages() {
  const { [RECENT_PAGES_KEY]: list = [] } = await chrome.storage.session.get(RECENT_PAGES_KEY).catch(() => ({}));
  return Array.isArray(list) ? list : [];
}

async function noteRecentPage(tab) {
  const place = placeOf(tab?.url);
  if (!place || tab.incognito) return;
  const list = addRecentPage(await recentPages(), { place, title: tab.title });
  await chrome.storage.session.set({ [RECENT_PAGES_KEY]: list }).catch(() => {});
}

async function reportProblem({ tabId, what, picture, page, about }) {
  if (!String(what || "").trim()) return { ok: false, error: "Say what happened." };
  const token = await getValidToken();
  if (!token) return { ok: false, error: "Sign in to Job Catcher first." };
  const tab = tabId != null ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (!tab || !placeOf(tab.url)) return { ok: false, error: "Open the page the problem is on, then report it." };
  // The panel says which page the note was written on: never another one.
  if (page != null && placeOf(tab.url) !== page) {
    return { ok: false, error: "The page changed. Open the report again on this page." };
  }
  // About another page seen lately (spec 054): only one of those, and with
  // no picture (a picture is of the page showing now).
  const other = about && about !== placeOf(tab.url) ? String(about) : "";
  if (other && !isRecentPlace(await recentPages(), other)) {
    return { ok: false, error: "Pick the page from the list, then send." };
  }
  if (other && picture) return { ok: false, error: "A picture is only of the page showing now." };
  // Anyone signed in can report (spec 044); a picture is the owner's only,
  // checked before anything is captured (the server checks again).
  const { je_is_owner } = await chrome.storage.local.get("je_is_owner");
  if (je_is_owner !== true) {
    if (picture) return { ok: false, error: NOT_OWNER };
    return userProblem({ token, what, url: tab.url, place: other });
  }
  // The picture first: the page as the owner sees it now.
  const photo = picture ? await pagePicture(tab) : { reason: "none" };
  const body = ownerReport({
    what,
    url: tab.url,
    place: other,
    version: chrome.runtime.getManifest().version,
    browser: browserName(),
  });
  const auth = { Authorization: `Bearer ${token}` };
  // Wake a sleeping server with a harmless GET first; the report itself is
  // sent once (a create is never retried: no duplicate reports).
  await wakeFetch(`${cfg.API_BASE}/health`, {}).catch(() => null);
  let res;
  try {
    res = await fetchWithTimeout(
      `${cfg.API_BASE}/v1/admin/bugs`,
      { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) },
      60_000,
    );
  } catch {
    return { ok: false, error: `${UNREACHABLE} If it went through, it's in Bugs & ideas already.` };
  }
  if (res.status === 403) return { ok: false, error: NOT_OWNER };
  if (res.status === 401) return { ok: false, error: "Job Catcher is signed out. Sign in again, then send." };
  if (!res.ok) return { ok: false, error: friendlyApiError(res.status, await res.text().catch(() => "")) };
  const id = (await res.json().catch(() => null))?.report?.id || null;
  let pictureSent = photo.reason || "none";
  if (photo.shot && id) {
    const up = await fetchWithTimeout(`${cfg.API_BASE}/v1/admin/bugs/${encodeURIComponent(id)}/shots`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "image/jpeg" },
      body: photo.shot,
    }).catch(() => null);
    pictureSent = up?.ok ? "sent" : "failed";
  }
  return { ok: true, id, picture: pictureSent };
}

/** Anyone's report (spec 044): sent once to the user route, no picture. */
async function userProblem({ token, what, url, place = "" }) {
  const body = userReport({ what, url, place, version: chrome.runtime.getManifest().version, browser: browserName() });
  await wakeFetch(`${cfg.API_BASE}/health`, {}).catch(() => null);
  let res;
  try {
    res = await fetchWithTimeout(
      `${cfg.API_BASE}/v1/bugs/report`,
      { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) },
      60_000,
    );
  } catch {
    return { ok: false, error: `${UNREACHABLE} If it went through, it reached us already.` };
  }
  if (res.status === 401) return { ok: false, error: "Job Catcher is signed out. Sign in again, then send." };
  if (!res.ok) return { ok: false, error: friendlyApiError(res.status, await res.text().catch(() => "")) };
  return { ok: true, id: null, picture: "none", user: true };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "login") {
        // Another account's copy must never fill this one's forms.
        const { je_email: before } = await chrome.storage.local.get("je_email");
        // What's typed on the open application is kept first, as given signed out (074 C).
        await signInKeeping(() => login(msg.email, msg.password));
        await chrome.storage.local.remove("je_is_owner"); // the hello says again
        if ((before || "").toLowerCase() !== (msg.email || "").toLowerCase()) {
          await autofill.wipe();
          // Another account was on this browser (071 C-2): its waiting answers go with it.
          if (before) await dropQueuedFor(String(before).toLowerCase());
        }
        autofill.refresh();
        hello(true).catch(() => {});
        // This account's own waiting answers go; any given signed out wait for the panel's "Add them?".
        flushQueue().catch(() => {});
        sendResponse({ ok: true });
      } else if (msg.type === "authStatus") {
        const token = await getValidToken();
        const { je_email, je_latest, je_is_owner, je_min_fill } = await chrome.storage.local.get(["je_email", "je_latest", "je_is_owner", "je_min_fill"]);
        if (token) hello().catch(() => {});
        if (token) fillRecords.flush().catch(() => {});
        if (token) flushQueue().catch(() => {}); // the panel opened: waiting answers go (071 C-2)
        const version = chrome.runtime.getManifest().version;
        sendResponse({
          ok: true,
          signedIn: !!token,
          email: je_email || "",
          version,
          latest: je_latest || null,
          // A store copy is updated by Chrome itself: no update card (spec 057).
          updateAvailable: !(await fromStore()) && isOlder(version, je_latest),
          // Too old to fill (spec 060): Fill refuses until it's updated.
          mustUpdate: isOlder(version, je_min_fill),
          isOwner: !!token && je_is_owner === true,
          // Signed in to another account than the app in this browser (069 C).
          otherAccount: !!token && (await otherAccount(je_email)),
        });
      } else if (msg.type === "checkVersion") {
        // The panel opened, or has been open a while (spec 052). A newer
        // version found says "authChanged" (storeLatest), so the card shows.
        await checkVersionFromPanel();
        sendResponse({ ok: true });
      } else if (msg.type === "reloadJobCatcher") {
        // "Reload" on the update card, after the new files are in the folder:
        // Chrome loads the folder again (the panel closes). Only the panel's
        // own button (never a page's content script), on the user's press.
        if (sender.tab) return sendResponse({ ok: false });
        sendResponse({ ok: true });
        setTimeout(() => chrome.runtime.reload(), 50);
      } else if (msg.type === "connectStart") {
        sendResponse(await connect.start());
      } else if (msg.type === "connectStatus") {
        // Reads the state only (and wakes the one poller if it slept).
        sendResponse({ ok: true, ...(await connect.status()) });
      } else if (msg.type === "connectCancel") {
        sendResponse(await connect.cancel());
      } else if (msg.type === "connectOpenTab") {
        await connect.openApproval();
        sendResponse({ ok: true });
      } else if (msg.type === "signOut") {
        await signOutHere();
        sendResponse({ ok: true });
      } else if (msg.type === "switchAccount") {
        // The panel's Switch (069 C): only its own pages.
        if (!fromExtension(sender)) return sendResponse({ ok: false });
        sendResponse(await switchAccount());
      } else if (msg.type === "checkSaved") {
        sendResponse({ ok: true, ...(await checkSaved(msg.job)) });
      } else if (msg.type === "scoutAnySite") {
        sendResponse({ ok: true, ...(await scoutAnySite()) });
      } else if (msg.type === "applyTick") {
        // The tab decides (every frame in it, a form embedded from another
        // site included); the frame's own address only goes in the log.
        sendResponse(await applyRun.tick(sender.tab));
      } else if (msg.type === "applyBlocked") {
        // "pending": Job Catcher's own hold while a press goes through (spec 037).
        await applyRun.event("blocked_submit", sender.tab, msg.url, undefined, msg.reason === "pending" ? "pending" : undefined);
        sendResponse({ ok: true });
      } else if (msg.type === "applyPressed") {
        // The user's own press on an Apply, in the page itself (never a frame
        // in it: an ad), on a saved job's page (spec 040): the panel suggests
        // that job on the pages that follow.
        await tabJobs.pressed(sender.tab, sender.frameId);
        sendResponse({ ok: true });
      } else if (msg.type === "getWorkChoice" || msg.type === "confirmWorkChoice" || msg.type === "clearWorkChoice") {
        // Which job's résumé fills this application (085 C): only the
        // extension's own pages ask or answer, never a web page's script.
        sendResponse(fromExtension(sender) ? await workChoiceMessage(msg) : { ok: false });
      } else if (msg.type === "saveWorkFollowUp") {
        // A past job's follow-up answered on its card (085 C), from the page's frame.
        sendResponse(sender.tab ? await saveWorkFollowUp(msg) : { ok: false });
      } else if (msg.type === "getJobSuggestion" || msg.type === "answerLanding") {
        // The side panel's suggestion (spec 040): only the extension's own
        // pages ask or answer, never a web page's script.
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
        if (msg.type === "answerLanding") {
          const out = tab ? await tabJobs.answerLanding(tab, !!msg.yes, String(msg.page || "")).catch(() => ({ refused: true })) : { refused: true };
          if (tab?.id != null) changed(tab.id);
          sendResponse({ ok: !out.refused, ...out });
          return;
        }
        // An Apply with Claude run's tab: the run's own files, never a suggestion.
        const onRun = tab ? !!(await applyRun.runFor(tab).catch(() => null)) : false;
        const offered = tab && !onRun ? await tabJobs.suggestion(tab).catch(() => null) : null;
        const job = offered ? await savedJobById(offered.jobId) : null;
        sendResponse({
          ok: true,
          job: job ? { id: job.id, title: job.title, company: job.company, hasResume: !!job.resume_id, hasLetter: !!job.cover_letter_id } : null,
          ask: !!offered?.ask,
          page: offered?.page || "",
          problem: offered?.problem || "",
        });
      } else if (msg.type === "applySubmitPressed") {
        await applyRun.event("submit_pressed", sender.tab, msg.url);
        sendResponse({ ok: true });
      } else if (msg.type === "applySubmitFailed") {
        // Submit pressed, and the page still shows it (an error) 20 s on
        // (spec 037): it didn't go through. The page's error is data.
        await applyRun.event("submit_failed", sender.tab, msg.url, String(msg.error || "").slice(0, 200));
        sendResponse({ ok: true });
      } else if (msg.type === "applyConfirmed") {
        // "Thank you for applying" on the application's tab (spec 023).
        await applyRun.event("confirmation_seen", sender.tab, msg.url, String(msg.words || "").slice(0, 200));
        sendResponse({ ok: true });
      } else if (msg.type === "getAppRun" || msg.type === "stopAppRun") {
        // Apply for me (spec 045), the side panel's card: only the
        // extension's own pages ask, never a web page's script.
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        if (msg.type === "stopAppRun") {
          sendResponse(await applyRun.stop(String(msg.runId || "")));
          return;
        }
        const tabId = typeof msg.tabId === "number" ? msg.tabId : null;
        sendResponse({ ok: true, run: await applyRun.panelState(tabId).catch(() => null) });
      } else if (msg.type === "scoutCapture") {
        sendResponse({ ok: true, ...(await scoutCapture(msg.job)) });
      } else if (msg.type === "backfillJob") {
        sendResponse({ ok: true, ...(await backfillJob(msg.job)) });
      } else if (msg.type === "taughtHere") {
        // Just this site's taught boxes (never the résumé): every frame asks on load.
        const { je_autofill: held } = await chrome.storage.local.get("je_autofill");
        sendResponse({ ok: true, taught: (held?.taught || []).filter((t) => t.site === msg.site || t.site === msg.host) });
      } else if (msg.type === "getAutofillCopy") {
        // The résumé for this application (spec 020): chosen for this job or
        // page, else the linked job's own — worked out here, so a press with
        // the panel closed (toolbar, Alt+Shift+K) uses it too.
        const tab = sender.tab;
        // Too old to fill (spec 060): no copy leaves here, so no path fills
        // (a press, the toolbar, a step filled by itself, Apply for me).
        if (await fillBlocked()) {
          sendResponse({ ok: false, signedIn: true, outdated: true });
          return;
        }
        // On a page of an Apply with Claude run, that run's résumé (spec 026):
        // the one made for the job or picked for it, never a guess.
        const runResume = await applyRun.resumeFor(tab).catch(() => null);
        // The cover letter (spec 031): the job's pick, from the run on its
        // tab (undefined = not the run's tab), else the linked saved job.
        const runLetter = await applyRun.coverLetterFor(tab).catch(() => undefined);
        const own = await linkedJob(tab).catch(() => null);
        // The page's own saved job; else the job the user picked in the
        // panel for THIS press (spec 040: "Use <job>'s…", its nonce; never
        // an automatic fill, never on a run's tab); else none.
        const nonce = !msg.auto && typeof msg.nonce === "string" ? msg.nonce : null;
        const runTab = runResume || runLetter !== undefined;
        // Work experience (085 C, the switch on): the job confirmed for this
        // application with one tap in the panel, else nothing from any
        // résumé until then, tied to a job or not: the panel asks (never a
        // run's tab). Off: null, today's path.
        const work = runTab ? null : await workFor(tab, own).catch(() => null);
        const workJob = work?.step === "job" && work.jobId !== own?.id ? work.jobId : null;
        const pickedId = work ? workJob : own || runTab ? null : await tabJobs.fillJob(tab, null, nonce).catch(() => null);
        const picked = pickedId ? await savedJobById(pickedId) : null;
        // The press reports the job it really filled with (spec 041).
        if (picked && nonce) filledWith.set(nonce, picked.id);
        // A job suggested here and no choice made for this fill: the résumé
        // and letter boxes are left for the user's choice.
        const holdFiles = !own && !runTab && !picked && !work && (await tabJobs.holdsFiles(tab, nonce).catch(() => false));
        const linked = own || picked;
        // The saved job this fill is for (084): the new path fills that job's own answers only.
        const reply = (out) => sendResponse({ ...out, savedJobId: linked?.id || null });
        // Which saved job this fill is for, for its fill record (spec 060).
        if (tab?.id != null) fillJobs.set(tab.id, linked?.id ? { saved_job_id: linked.id, job_confidence: own ? "linked" : "asked" } : null);
        // Kept for the session too (090 FR-208): Use AI after a worker restart still knows it.
        if (tab?.id != null && linked?.id) aiJob.remember(tab.id, { saved_job_id: linked.id, job_confidence: own ? "linked" : "asked" }, tab.url).catch(() => {});
        const coverLetterId = runLetter !== undefined ? runLetter : linked?.cover_letter_id || null;
        // The company this application is for (spec 034, "have you worked
        // here before?"): the saved job linked to the page; else the page
        // works it out itself (the Workday job's company, the site's name).
        const company = linked?.company || "";
        // Its pay (spec 052): a pay expectation outside it is left for the user.
        const pay = linked?.pay || null;
        // Where it was found (spec 053): its listing's job board, for "How
        // did you hear about us?" — "" when its link is the company's own.
        const found = foundOn(linked?.url || "");
        if (work?.step === "ask" || work?.step === "usual") {
          // Not confirmed yet: no résumé, letter or past-job rows from any
          // résumé (`workHeld`: none read for Workday either), the panel asks.
          // Confirmed "my usual résumé": that one, and no job's letter.
          const got = await withQueued(await autofill.get({}));
          if (work.step === "usual") {
            if (tab?.id != null) chrome.storage.session.remove(heldKey(tab.id)).catch(() => {});
            reply({ ok: true, ...got, company, pay, foundOn: found });
            return;
          }
          if (tab?.id != null) await chrome.storage.session.set({ [heldKey(tab.id)]: { page: pageOf(tab.url), at: Date.now() } });
          reply({ ok: true, ...got, resume: null, coverLetter: null, copy: got.copy && { ...got.copy, history: null }, holdFiles: true, workHeld: true, company, pay, foundOn: found });
          return;
        }
        if (runResume) {
          // Never the usual résumé in its place: no file, and Claude is told.
          // Its jobs and schools never come from the usual (master) résumé
          // either (spec 029): with this one's not loaded, they're read from
          // it by id (getWorkHistory), else left for Claude.
          const got = await withQueued(await autofill.get({ resumeId: runResume, coverLetterId }));
          const failed = got.chosenFailed ? { resume: null, copy: got.copy && { ...got.copy, history: null } } : {};
          reply({ ok: true, ...got, ...failed, resumeId: runResume, company, pay, foundOn: found });
        } else {
          const { key, choice, resumeId: chosen } = await resumeFor(tab);
          // A picked job's own résumé (its tailored one), else the usual.
          const resumeId = picked ? picked.resume_id || null : chosen;
          const got = await withQueued(await autofill.get({ resumeId, coverLetterId }));
          // An application no saved job is surely, with no résumé chosen for
          // it (spec 053): the résumé and letter boxes, and the jobs and
          // schools read from a résumé, wait for the user's pick in the panel
          // ("Which job is this?") — never a default or older résumé.
          // (A job an Apply press suggests here is the panel's own question,
          // spec 040: a job with no files of its own fills as it always did.)
          if (!own && !picked && !holdFiles && !choice && !(await tabJobs.suggestion(tab).catch(() => null)) && (await asksForJob(tab))) {
            // Said even with the panel closed (the toolbar, Alt+Shift+J): the
            // press's result shows "?" and the icon's tip says why.
            if (tab?.id != null) await chrome.storage.session.set({ [heldKey(tab.id)]: { page: pageOf(tab.url), at: Date.now() } });
            reply({ ok: true, ...got, resume: null, coverLetter: null, copy: got.copy && { ...got.copy, history: null }, holdFiles: true, ...(work ? { workHeld: true } : {}), company, pay, foundOn: found });
            return;
          }
          if (tab?.id != null) chrome.storage.session.remove(heldKey(tab.id)).catch(() => {});
          if (own) learnFromRef(tab, own).catch(() => {});
          if (holdFiles) {
            reply({ ok: true, ...got, resume: null, coverLetter: null, holdFiles: true, company, pay, foundOn: found });
            return;
          }
          if (picked) {
            // The job's files, or nothing in their place (never the usual
            // résumé under its name): the panel says what didn't load.
            const noResume = !!picked.resume_id && !!got.chosenFailed;
            const noLetter = !!picked.cover_letter_id && !got.coverLetter;
            if (noResume || noLetter) {
              const what = noResume && noLetter ? "résumé and cover letter" : noResume ? "résumé" : "cover letter";
              await tabJobs.noteProblem(tab.id, `${picked.title}'s ${what} didn't load, so nothing went in ${noResume && noLetter ? "those boxes" : "that box"}. Try again, or use your usual résumé.`);
            }
            reply({ ok: true, ...got, ...(noResume ? { resume: null, copy: got.copy && { ...got.copy, history: null } } : {}), company, pay, foundOn: found });
            return;
          }
          // Never a silent switch: the panel says the chosen résumé failed.
          if (!picked && resumeId && !!got.chosenFailed !== !!choice?.failed) {
            const { job } = await resumeFor(tab);
            const note = job ? { failedFor: got.chosenFailed ? resumeId : null, filename: choice?.filename || "" } : { ...(choice || { resumeId, filename: "" }), failed: !!got.chosenFailed };
            await chrome.storage.session.set({ [key]: note });
            if (tab?.id != null) changed(tab.id);
          }
          reply({ ok: true, ...got, company, pay, foundOn: found });
        }
      } else if (msg.type === "listResumes") {
        sendResponse(await listResumes());
      } else if (msg.type === "chooseResume") {
        // "Filling from … · Change" (spec 020): this job's (or this page's)
        // application uses this résumé; a linked job keeps it in the account.
        // `resumeId` null = your usual résumé, on purpose.
        const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
        const job = await linkedJob(tab);
        const key = choiceKeyFor(job, tab?.url);
        // Checked first: a résumé that can't be loaded is never used silently.
        const loads = msg.resumeId ? await autofill.canLoad(msg.resumeId) : true;
        let saved = true;
        if (job) {
          // A linked job's résumé lives on the job (one source of truth, also
          // changed in the app); only a failure note for that résumé is kept.
          saved = (await setJobResume(job.id, msg.resumeId || null, !msg.resumeId)).ok;
          await listSaved(null).catch(() => {});
          await chrome.storage.session.set({ [key]: { failedFor: loads ? null : msg.resumeId || null, filename: msg.filename || "" } });
        } else {
          await chrome.storage.session.set({ [key]: { resumeId: msg.resumeId || null, filename: msg.filename || "", usual: !msg.resumeId, failed: !loads } });
        }
        changed(msg.tabId);
        sendResponse({ ok: true, saved, loads });
      } else if (msg.type === "getResumeChoice") {
        const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
        const { choice, resumeId, job } = await resumeFor(tab);
        sendResponse({ ok: true, choice: choice || null, resumeId, jobResumeId: job?.resume_id || null, jobId: job?.id || null });
      } else if (msg.type === "refreshAutofillCopy") {
        sendResponse({ ok: await autofill.refresh() });
      } else if (msg.type === "getMatchIndex") {
        // The answer matcher's index (084 contracts 3.1), only while the user's mode isn't off.
        sendResponse(await profileMatcher.getMatchIndex());
      } else if (msg.type === "resolveQuestions") {
        // The boxes the page's local match left (084 contracts 3.2): the
        // tab's saved job, as this fill's record has it, picks the job's answers.
        const job = sender.tab?.id != null ? fillJobs.get(sender.tab.id) : null;
        sendResponse(await profileMatcher.resolveQuestions(msg, { saved_job_id: job?.saved_job_id || null }));
      } else if (msg.type === "matcherShadow") {
        // Shadow reports (084 contracts 3.5): posted once to the app while
        // the user's mode is shadow; no queue, no retry (profileMatcher.js).
        sendResponse(await profileMatcher.sendShadow(msg.report));
      } else if (msg.type === "sessionUpdate") {
        if (sender.tab?.id != null) await storeFillSession(sender.tab.id, sender.frameId ?? 0, msg.session || {});

        // A résumé that didn't go into its box: the owner hears (spec 032).
        if (msg.session?.resume === "failed") {
          caught.report("resume_failed", sender.url || sender.tab?.url, "The résumé didn't go into the upload box.");
        }
        // Apply for me (spec 045): a step filled on the run's tab goes to the
        // app once it settles; a box answered after (the page, the panel)
        // only while the app waits on that step.
        applyRun.stepFilled(sender.tab, { waiting: !!(msg.session?.action || msg.session?.refresh) });
        sendResponse({ ok: true });
      } else if (msg.type === "meaningVotes") {
        // Which profile answer a page's questions asked for (072 D4): hashes only.
        // Only with an account on this browser: votes are never made signed out.
        const n = (await getValidToken()) ? await voteQueue.add(Array.isArray(msg.votes) ? msg.votes.slice(0, 200) : [], await queueOwner()) : 0;
        if (n) flushVotes().catch(() => {});
        sendResponse({ ok: true });
      } else if (msg.type === "answersNoticed") {
        // Saved straight away (spec 018): what the user answered, when they
        // moved on. Shown in the panel with Edit / Undo; kept for review if
        // the app can't be reached. Never while an Apply with Claude run is open
        // (spec 029): Claude typed those, and the app learns only what the
        // user approves at the review.
        // `idle` (074 C): read a moment after the user finished a box, so a
        // force-closed browser never loses it — kept only while signed out
        // (signed in, the answers are saved as they move on, as before).
        const owner = await ownerOfNotice(msg);
        const skipIdle = msg.idle === true && !!owner;
        let kept = [];
        if (sender.tab?.id != null && !skipIdle && !(await applyRun.inRun().catch(() => true))) {
          kept = await autoSaveAnswers(sender.tab.id, msg.answers || [], msg.site || "", msg.companyKnown !== false, owner);
        }
        // Kept as given signed out (079 A): the page marks just those, so a later moment never saves them by itself.
        sendResponse({ ok: true, kept: Array.isArray(kept) ? kept : [] });
      } else if (msg.type === "profileNoticed") {
        // What the profile was missing is saved; a DIFFERENT value waits for
        // the user's one tap ("Update your profile?"), so a typo never spreads.
        // Never while an Apply with Claude run is open (spec 029).
        const owner = await ownerOfNotice(msg);
        const skipIdle = msg.idle === true && !!owner;
        let kept = [];
        if (sender.tab?.id != null && !skipIdle && !(await applyRun.inRun().catch(() => true))) {
          const given = Array.isArray(msg.signedOut) ? msg.signedOut.map(String) : [];
          kept = await autoSaveProfile(sender.tab.id, msg.fields || {}, msg.asked || {}, owner, given);
        }
        sendResponse({ ok: true, kept: Array.isArray(kept) ? kept : [] });
      } else if (msg.type === "profileAnswersNoticed") {
        // The answer matcher's boxes (084 contracts 3.3), in place of the two
        // above for them. Never while an Apply with Claude run is open (spec 029).
        const owner = await ownerOfNotice(msg);
        if (sender.tab?.id != null && !(await applyRun.inRun().catch(() => true))) await autoSaveCareer(sender.tab.id, msg, owner);
        sendResponse({ ok: true });
      } else if (msg.type === "idleEmptied") {
        // A box kept a moment after it was finished, emptied since (074 C
        // review): taken back off this browser; only answers given signed out.
        if (sender.tab?.id != null && !(await ownerOfNotice(msg))) {
          // The key it was kept under ("essay|…", "<site>|…", or the question's own).
          for (const it of (msg.items || []).slice(0, 50)) {
            const scope = it?.scope === "essay" || it?.scope === "site" ? it.scope : "all";
            // A link kept as the profile's (079 A) is taken back under that key.
            await answerQueue.forget(queuedKeyOf(answerKey(scope, msg.site || "", String(it?.question_key || ""))), null);
          }
          chrome.runtime.sendMessage({ type: "queueChanged" }).catch(() => {});
        }
        sendResponse({ ok: true });
      } else if (msg.type === "listFolders") {
        sendResponse(await saveFolder.list());
      } else if (msg.type === "fixSavedJob") {
        sendResponse(await fixSavedJob(msg.id, msg.patch));
      } else if (msg.type === "editSavedAnswer") {
        const edited = { question_key: msg.question_key, question_text: msg.question_text, answer: String(msg.answer || "").slice(0, 4000) };
        // Refused as a secret (spec 093): never put in the tab's saved list either.
        const refused = answerRefusal(edited);
        const out = refused ? { error: refused } : await keepCustomAnswers([edited]);
        if (!out.error) {
          autofill.refresh();
          await updateSaved(msg.tabId, (list) => list.map((x) => (x.question_key === msg.question_key ? { ...x, answer: msg.answer } : x)));
        }
        sendResponse(out.error ? { ok: false, error: out.error } : { ok: true });
      } else if (msg.type === "undoSavedAnswer") {
        // Only for the account the answer was given under (074): never another one's.
        if (!(await sameAccount(msg.account))) {
          sendResponse({ ok: false, reason: "account" });
          return;
        }
        // Back to what it was before this answer (an older answer is restored,
        // never lost). 071 C-2: only from the record of this very answer —
        // with none, nothing on the account is touched; one still waiting on
        // this browser is taken back (after any send under way), never sent.
        const { [savedKey(msg.tabId)]: list = [] } = await chrome.storage.session.get(savedKey(msg.tabId));
        const entry = list.find((x) => x.question_key === msg.question_key);
        const queued = await answerQueue.forget(msg.question_key, await queueOwner());
        let out;
        if (!entry) out = { ok: true, untouched: !queued };
        else if (entry.previous != null && entry.previous === entry.answer)
          // The same answer as it already was: nothing changed, nothing to put back
          // (unless it only waited here: then the older one waits again).
          out = queued ? await keepCustomAnswers([{ question_key: entry.question_key, question_text: entry.question_text, answer: entry.previous }]).then((r) => (r.error ? { ok: false, error: r.error } : { ok: true })) : { ok: true, untouched: true };
        else if (entry.previous != null)
          out = await keepCustomAnswers([{ question_key: entry.question_key, question_text: entry.question_text, answer: entry.previous }]).then((r) => (r.error ? { ok: false, error: r.error } : { ok: true }));
        // A new answer (nothing before it): taken back here if it only waited, else forgotten on the account.
        else out = queued ? { ok: true } : await forgetCustomAnswer(msg.question_key);
        if (out.ok) {
          autofill.refresh();
          await updateSaved(msg.tabId, (list) => list.filter((x) => x.question_key !== msg.question_key));
        }
        sendResponse(out);
      } else if (msg.type === "signedOutAnswers") {
        // How many answers were given on this browser while signed out (071 C-2): the panel asks once.
        const signedIn = !!(await getValidToken());
        const entries = signedIn ? await answerQueue.read() : [];
        // Each one named (074 C): "LinkedIn Profile: https://…".
        sendResponse({ ok: true, count: ownerlessCount(entries), answers: ownerlessList(entries) });
      } else if (msg.type === "adoptSignedOutAnswers") {
        // "Add them to this account" → they're this account's and go now; "Don't add" → dropped.
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        const owner = (await getValidToken()) ? await queueOwner() : null;
        if (!owner) {
          sendResponse({ ok: false, error: "NOT_SIGNED_IN" });
          return;
        }
        if (msg.add === true) {
          await answerQueue.adopt(owner);
          // A profile answer that differs from the profile waits on this tab's "Update your profile?".
          adoptTab = Number.isInteger(msg.tabId) ? msg.tabId : null;
          let out;
          try {
            out = await flushQueue();
          } finally {
            adoptTab = null;
          }
          sendResponse({ ok: true, sent: out.sent, left: out.left });
        } else {
          sendResponse({ ok: true, dropped: await answerQueue.drop(null) });
        }
        chrome.runtime.sendMessage({ type: "queueChanged" }).catch(() => {});
      } else if (msg.type === "forgetStaleAnswer") {
        // An old saved answer the profile overrode (0.55.1): the user said forget it.
        const key = String(msg.question_key || "");
        const out = key ? await forgetCustomAnswer(key) : { ok: false };
        if (out.ok) autofill.refresh();
        sendResponse(out);
      } else if (msg.type === "dismissSaved") {
        await updateSaved(msg.tabId, () => []);
        sendResponse({ ok: true });
      } else if (msg.type === "savePendingProfile") {
        const fields = msg.fields || {};
        const out = Object.keys(fields).length ? await saveProfileFields(fields) : { ok: true };
        // The career profile's changed answers the user ticked (084 D49): through the queue, like any save.
        const career = Array.isArray(msg.career) ? msg.career.map(String) : [];
        if (out.ok && career.length) {
          const { [pendingKey(msg.tabId)]: held } = await chrome.storage.session.get(pendingKey(msg.tabId));
          // Only what was typed for the account signed in now (another account's never goes).
          const owner = (await getValidToken()) ? await queueOwner() : null;
          const picked = pendingPicked(held, career, owner);
          if (picked.length && (await queueAnswers(picked, owner))) await flushQueue().catch(() => {});
        }
        if (out.ok) {
          autofill.refresh();
          await updatePending(msg.tabId, (held) => {
            held.profile = {};
            held.fields = {};
          });
        }
        sendResponse(out.ok ? { ok: true } : { ok: false, error: out.error });
      } else if (msg.type === "addToProfile") {
        // "Not in your profile yet" → Add to profile (spec 034): the user's
        // own press, so it's saved even during an Apply with Claude run (it's
        // not learning from typing). Saved once, filled into the box, and
        // every later application has it.
        const key = String(msg.key || "");
        const raw = String(msg.value ?? "").trim().slice(0, 300);
        const value = LEARNABLE_PROFILE.has(key) && raw ? profileValue(key, raw) : null;
        // Too old to fill (spec 060): this press writes into the page too, so
        // it is refused whole — nothing saved, nothing filled (a quick card's
        // profile answer, 060 B, like any other write).
        if (await fillBlocked()) {
          sendResponse({ ok: false, reason: "update" });
          return;
        }
        if (value === null || value === "") {
          sendResponse({ ok: false, error: "That doesn't look right for this box. Check it and try again." });
        } else {
          // What the profile held before, for the card's Undo (074).
          const before = (await chrome.storage.local.get("je_autofill")).je_autofill?.profile?.[key];
          const previous = before === undefined || before === "" ? null : before;
          const out = await saveProfileFields({ [key]: value });
          if (!out.ok) {
            sendResponse({ ok: false, error: out.error || "Couldn't save your profile. Try again." });
          } else {
            autofill.refresh();
            const shown = typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
            await updateSaved(msg.tabId, (list) => [
              ...list.filter((x) => x.question_key !== `profile:${key}`),
              { question_key: `profile:${key}`, question_text: key.replace(/_/g, " "), answer: shown, scope: "profile", at: Date.now() },
            ]);
            const opts = msg.frameId != null ? { frameId: msg.frameId } : undefined;
            const filled = await chrome.tabs
              .sendMessage(msg.tabId, { type: "fillAction", action: "useProfile", id: msg.id, value: valueForms(key, shown) }, opts)
              .catch(() => null);
            // What Undo needs (074): the account it was saved under, what it held, what went in.
            sendResponse({ ok: true, filled: !!filled?.ok, previous, answered: value, account: await accountNow() });
          }
        }
      } else if (msg.type === "undoProfileAnswer") {
        // A profile card's Undo (074): the profile field back to what it was
        // (empty when it was), and the answer off this tab's saved list.
        const key = String(msg.key || "");
        if (!fromExtension(sender) || !LEARNABLE_PROFILE.has(key)) {
          sendResponse({ ok: false });
          return;
        }
        // Only for the account it was given under (074), and only while the
        // profile still holds what this answer put there: a value changed
        // since (in the app, on another tab) is left as it is.
        if (!(await sameAccount(msg.account))) {
          sendResponse({ ok: false, reason: "account" });
          return;
        }
        const now = await profileFieldNow(key);
        if (!now) {
          sendResponse({ ok: false, error: "Couldn't read your profile" });
          return;
        }
        if (!sameValue(now.value, msg.answered)) {
          sendResponse({ ok: true, changed: true });
          return;
        }
        const previous = msg.previous === undefined ? null : msg.previous;
        const out = await saveProfileFields({ [key]: previous });
        if (out.ok) {
          autofill.refresh();
          await updateSaved(msg.tabId, (list) => list.filter((x) => x.question_key !== `profile:${key}`));
        }
        sendResponse(out.ok ? { ok: true } : { ok: false, error: out.error });
      } else if (msg.type === "dismissPending") {
        await updatePending(msg.tabId, (held) => {
          held.profile = {};
          held.fields = {};
        });
        sendResponse({ ok: true });
      } else if (msg.type === "setKeepFilling") {
        // From the page (after a press) or the panel's switch.
        const tabId = msg.tabId ?? sender.tab?.id;
        const tab = msg.tabId != null ? await chrome.tabs.get(msg.tabId).catch(() => null) : sender.tab;
        if (tabId != null) {
          // Tied to THIS application (spec 044): its saved job, else its
          // address's job part — another job's application in the tab never
          // fills without a press.
          const where = await applicationIn(tab);
          await chrome.storage.session.set({
            [keepKey(tabId)]: msg.on ? { on: true, ...where, lastId: where.app.id, until: Date.now() + KEEP_MS } : { on: false, userOff: msg.tabId != null, ...where, lastId: where.app.id },
          });
          if (msg.tabId != null) chrome.tabs.sendMessage(tabId, { type: "fillAction", action: "keep", value: !!msg.on }).catch(() => {});
          chrome.runtime.sendMessage({ type: "sessionChanged", tabId }).catch(() => {});
        }
        sendResponse({ ok: true });
      } else if (msg.type === "userEdit") {
        // A box the user typed in or chose on this application (spec 020):
        // kept per tab and site so a page that redraws its rows (Back, a
        // resumed draft) still knows it's theirs. Never sent anywhere.
        const tabId = sender.tab?.id;
        if (tabId != null && typeof msg.key === "string" && msg.key && msg.key.length <= 400) {
          const k = `je_edits:${tabId}`;
          const site = siteOf(sender.tab?.url || "");
          const { [k]: held } = await chrome.storage.session.get(k);
          const edits = held?.site === site ? { ...held.edits } : {};
          delete edits[msg.key]; // newest last
          // Never a Social Security number (spec 092): that box is forgotten.
          const edit = String(msg.value ?? "").slice(0, 500);
          if (!msg.forget && !secretValue(edit)) edits[msg.key] = edit;
          const keys = Object.keys(edits);
          for (const old of keys.slice(0, Math.max(0, keys.length - 300))) delete edits[old];
          await chrome.storage.session.set({ [k]: { site, edits } });
        }
        sendResponse({ ok: true });
      } else if (msg.type === "getUserEdits") {
        const tabId = sender.tab?.id;
        const k = `je_edits:${tabId}`;
        const { [k]: held } = tabId != null ? await chrome.storage.session.get(k) : {};
        sendResponse({ ok: true, edits: held?.site === siteOf(sender.tab?.url || "") ? held.edits : {} });
      } else if (msg.type === "resumeUploaded") {
        // The résumé is in this application: automatic steps never upload it again.
        if (sender.tab?.id != null) {
          await chrome.storage.session.set({ [`je_resume:${sender.tab.id}`]: { ...(await applicationIn(sender.tab)), at: Date.now() } });
        }
        sendResponse({ ok: true });
      } else if (msg.type === "fileTried") {
        // A file box tried on this tab (spec 037): kept for the application,
        // so a press, a step filled by itself or a fresh Job Catcher never
        // attaches it again. Never the file or its name.
        const tabId = sender.tab?.id;
        if (tabId != null && typeof msg.key === "string" && msg.key.length <= 2600) {
          const k = filesKey(tabId);
          const site = siteOf(sender.tab?.url || "");
          const run = (await applyRun.runFor(sender.tab).catch(() => null)) || "";
          const { [k]: held } = await chrome.storage.session.get(k);
          const same = held?.site === site && (held.run || "") === run && Date.now() - (held.at || 0) < KEEP_MS;
          const tried = same ? { ...held.tried } : {};
          const state = msg.state || {};
          if ((state.s === "attached" || state.s === "unverified") && Number.isFinite(state.at)) tried[msg.key] = { s: state.s, at: state.at };
          else delete tried[msg.key];
          const keys = Object.keys(tried);
          for (const old of keys.slice(0, Math.max(0, keys.length - 40))) delete tried[old];
          await chrome.storage.session.set({ [k]: { site, run, at: Date.now(), tried } });
        }
        sendResponse({ ok: true });
      } else if (msg.type === "getFilesTried") {
        // Only this application's, for the run this tab is filling (if any).
        const tabId = sender.tab?.id;
        const k = filesKey(tabId);
        const run = (await applyRun.runFor(sender.tab).catch(() => null)) || "";
        const { [k]: held } = tabId != null ? await chrome.storage.session.get(k) : {};
        const fresh = held?.site === siteOf(sender.tab?.url || "") && (held.run || "") === run && Date.now() - (held.at || 0) < KEEP_MS;
        sendResponse({ ok: true, tried: fresh ? held.tried : {}, run });
      } else if (msg.type === "getKeepFilling") {
        const tabId = sender.tab?.id;
        const { [keepKey(tabId)]: keep } = tabId != null ? await chrome.storage.session.get(keepKey(tabId)) : {};
        // Only in the same application (spec 044): it ends when the job changes.
        const here = await applicationIn(sender.tab, sender.tab?.url || sender.url || "");
        const rk = `je_resume:${tabId}`;
        const { [rk]: resume } = tabId != null ? await chrome.storage.session.get(rk) : {};
        const same = !!keep && sameApplication(keep, here);
        // An Apply for me run's own tab (spec 045): every step of its
        // application fills by itself, never another job's.
        const appRun = !!sender.tab && (await applyRun.keepFor(sender.tab).catch(() => false));
        const on = appRun || (!!keep?.on && same && (keep.until || 0) > Date.now());
        // Each confirmed step becomes the one the next is compared with (a
        // step with no id, like Taleo's flow.jsf, keeps the last id seen).
        if (on && keep && same) await chrome.storage.session.set({ [keepKey(tabId)]: followApplication(keep, here) });
        sendResponse({
          ok: true,
          resumeDone: !!resume && sameApplication(resume, here) && Date.now() - resume.at < KEEP_MS,
          on,
          userOff: !!keep?.userOff && same,
        });
      } else if (msg.type === "keepGoing") {
        // Keep going (spec 085 B2): may this page press its Next, and claim the press.
        sendResponse(await keepGoing.handle(msg, sender));
      } else if (msg.type === "pageFacts") {
        // The top frame's read of its job (spec 053): kept for its address only.
        if (sender.tab?.id != null && (sender.frameId ?? 0) === 0) {
          await chrome.storage.session.set({ [factsKey(sender.tab.id)]: { url: String(sender.tab.url || msg.url || ""), facts: cleanFacts(msg.facts), at: Date.now() } });
        }
        sendResponse({ ok: true });
      } else if (msg.type === "confirmPageJob") {
        // "Is this <job>?" — the panel's answer for this page (spec 053).
        // `jobId` null: none of them (the usual résumé, picked on purpose,
        // goes through chooseResume).
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
        if (!tab?.url) {
          sendResponse({ ok: false });
          return;
        }
        await confirmPageJob(tab, typeof msg.jobId === "string" ? msg.jobId : null);
        // "It's this one": Use AI writes for it from now on (090 FR-208).
        if (typeof msg.jobId === "string") await aiJob.remember(tab.id, { saved_job_id: msg.jobId, job_confidence: "asked" }, tab.url);
        // The job's application, remembered on the job (a page naming its
        // posting, of a job saved from a board): known at once next time,
        // and the app's Apply opens it.
        const linked = typeof msg.jobId === "string" ? await learnCompanyLink(msg.jobId, tab.url).catch(() => false) : false;
        changed(tab.id);
        sendResponse({ ok: true, linked });
      } else if (msg.type === "forgetPageJob") {
        // "Not this job?" (spec 053): the answer and a link learned from this page go.
        if (!fromExtension(sender) || typeof msg.jobId !== "string") {
          sendResponse({ ok: false });
          return;
        }
        const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
        if (!tab?.url) {
          sendResponse({ ok: false });
          return;
        }
        const ok = await forgetPageJob(tab, msg.jobId).catch(() => false);
        changed(tab.id);
        sendResponse({ ok });
      } else if (msg.type === "formPresence") {
        if (sender.tab?.id != null) await presence.storePresence(sender.tab.id, sender.frameId ?? 0, msg.presence);
        sendResponse({ ok: true });
      } else if (msg.type === "fillStep") {
        // The page's own step (its top frame's), for numbering fill records (spec 060).
        if (sender.tab?.id != null && (sender.frameId ?? 0) === 0) await fillRecords.topStep(sender.tab.id, msg);
        sendResponse({ ok: true });
      } else if (msg.type === "fillRecord") {
        // What happened to every box of a fill (spec 060): kept until its
        // step is left, then sent once. Only from a page's own reader.
        if (sender.tab?.id != null) await fillRecords.keep(sender.tab.id, sender.frameId ?? 0, msg);
        sendResponse({ ok: true });
      } else if (msg.type === "reviewBoxes") {
        // What a step's boxes show now (086 C, autofill/reviewSnap.js): into
        // the application's review log, keyed by the job picked for the fill
        // (else the host). The AI's reading of this step goes with it.
        const tabId = sender.tab?.id;
        const frame = sender.frameId ?? 0;
        if (tabId != null && sender.tab?.url && (await reviewOn().catch(() => false))) {
          const { [seenKey(tabId)]: seen } = await chrome.storage.session.get(seenKey(tabId)).catch(() => ({}));
          await reviewLog
            .note(tabId, {
              savedJobId: fillJobs.get(tabId)?.saved_job_id || null,
              url: sender.tab.url,
              title: typeof msg.step === "string" && msg.step ? msg.step : String(sender.tab.title || ""),
              step: typeof msg.step === "string" ? msg.step : "",
              frame,
              boxes: Array.isArray(msg.boxes) ? msg.boxes.slice(0, 150) : [],
              hiddenFrames: frame === 0 ? Number(msg.hiddenFrames) || 0 : 0,
              aiSeen: seen && (seen.frameId ?? 0) === frame ? seen : null,
            })
            .catch(() => null);
          chrome.runtime.sendMessage({ type: "reviewChanged", tabId }).catch(() => {});
        }
        sendResponse({ ok: true });
      } else if (msg.type === "reviewGet") {
        // The panel's Review (086 C): the tab's application, every page.
        if (!fromExtension(sender) || msg.tabId == null) {
          sendResponse({ ok: false });
          return;
        }
        const on = await reviewOn().catch(() => false);
        // 091 FR-701: only the application the tab shows now.
        const shows = on ? (await chrome.tabs.get(msg.tabId).catch(() => null))?.url || "" : "";
        sendResponse({ ok: true, on, record: on ? await reviewLog.forTab(msg.tabId, shows).catch(() => null) : null });
      } else if (msg.type === "reviewVerdict") {
        // "Right" / "Not the same question" on a row reusing the user's own
        // earlier answer (086 C): kept on the row, and said to the box's frame
        // (086 A's meaning link, "meaningVerdict") while that page is on show.
        if (!fromExtension(sender) || msg.tabId == null) {
          sendResponse({ ok: false });
          return;
        }
        const verdict = msg.verdict === "right" || msg.verdict === "not_same" ? msg.verdict : null;
        const box = verdict ? await reviewLog.verdict(msg.tabId, { page: Number(msg.page) || 0, id: String(msg.id || ""), frame: Number(msg.frame) || 0 }, verdict).catch(() => null) : null;
        if (box && msg.current === true) {
          chrome.tabs.sendMessage(msg.tabId, { type: "meaningVerdict", id: box.id, verdict, question: box.question }, { frameId: box.frame }).catch(() => {});
        }
        // 087 PR 4: the user's word on the row's pair goes to the app
        // (Right = same, Not the same question = different, both by you).
        const said = box ? serverVerdict(box, verdict, await tabSite(msg.tabId)) : null;
        if (said) {
          await learnQueue.push([said]).catch(() => {});
          learnQueue.flush().catch(() => {});
        }
        sendResponse({ ok: !!box, sent: !!said });
      } else if (msg.type === "answerOncePairs") {
        // The review's "Filled because you said same on <date>" (087 PR 4).
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        const r = await callApp("GET", "/v1/answers/answer-once/pairs");
        sendResponse({ ok: !!r, pairs: Array.isArray(r?.pairs) ? r.pairs : [] });
      } else if (msg.type === "reviewUndoSame") {
        // Undo on a row a "same" link filled: the link goes (it never fills
        // by itself again), and the box is put back while its page is on show.
        if (!fromExtension(sender) || !/^[0-9a-f-]{36}$/i.test(String(msg.pairId || ""))) {
          sendResponse({ ok: false });
          return;
        }
        const r = await callApp("DELETE", `/v1/answers/answer-once/pairs/${msg.pairId}`);
        if (r?.ok && msg.current === true && msg.tabId != null) {
          await chrome.tabs.sendMessage(msg.tabId, { type: "fillAction", action: "undo", id: String(msg.id || "") }, { frameId: Number(msg.frame) || 0 }).catch(() => null);
        }
        sendResponse({ ok: !!r?.ok });
      } else if (msg.type === "reviewUpdateAnswer") {
        // "Use this new answer everywhere?" / "Update your profile?" on a
        // changed row with a pair: only on this tap (FR-20).
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        const item = { type: "update", field_key: String(msg.field_key || ""), question: String(msg.question || ""), value: String(msg.value || "") };
        const n = await learnQueue.push([item], { site: await tabSite(msg.tabId) }).catch(() => 0);
        learnQueue.flush().catch(() => {});
        sendResponse({ ok: n > 0 });
      } else if (msg.type === "reviewUpdateProfile") {
        // "Update your profile?" on a profile box the user changed: the
        // profile's own save, only on this tap (FR-20).
        const key = String(msg.key || "");
        const raw = String(msg.value ?? "").trim().slice(0, 300);
        if (!fromExtension(sender) || !LEARNABLE_PROFILE.has(key) || !raw) {
          sendResponse({ ok: false });
          return;
        }
        const value = profileValue(key, raw);
        if (value === null || value === "") {
          sendResponse({ ok: false });
          return;
        }
        const out = await saveProfileFields({ [key]: value });
        if (out.ok) autofill.refresh();
        sendResponse({ ok: !!out.ok });
      } else if (msg.type === "learnPush") {
        // What a page read back (087 PR 4, autofill/readBack.js): kept here
        // first, then sent. Only from Job Catcher's own scripts.
        if (sender.id !== chrome.runtime.id || !Array.isArray(msg.items)) {
          sendResponse({ ok: false });
          return;
        }
        const about = { site: typeof msg.site === "string" ? msg.site : "", saved_job_id: typeof msg.saved_job_id === "string" ? msg.saved_job_id : null };
        const n = await learnQueue.push(msg.items.slice(0, 50), about).catch(() => 0);
        learnQueue.flush().catch(() => {});
        sendResponse({ ok: n > 0 });
      } else if (msg.type === "fillStatus") {
        // One page at a time (085): the frame that holds the Next page button
        // is the one its press goes to.
        const st = msg.status?.next ? { ...msg.status, next: { ...msg.status.next, frameId: sender.frameId ?? 0 } } : msg.status;
        if (sender.tab?.id != null) await presence.frameStatus(sender.tab.id, st);
        sendResponse({ ok: true });
      } else if (msg.type === "nextPage") {
        // One page at a time (085): the panel's Next page, the user's own
        // press. The frame presses the page's own Next / Continue (the same
        // safe picker as Keep going: never Submit, Apply, agree, sign or
        // certify) and waits for the next step; that step then fills like a
        // press. Only from the panel; never on an Apply for me / Claude run.
        if (!fromExtension(sender) || msg.tabId == null) {
          sendResponse({ ok: false });
          return;
        }
        if (await fillBlocked()) {
          sendResponse({ ok: false, why: "update" });
          return;
        }
        const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
        if (!tab || (await applyRun.inRun().catch(() => true))) {
          sendResponse({ ok: false, why: "run" });
          return;
        }
        // A step that loads as a new page (Taleo) is filled when it loads.
        await keepGoing.markNext(tab);
        const opts = { frameId: Number.isInteger(msg.frameId) ? msg.frameId : 0 };
        const out = await toFrame(tab.id, { type: "nextPage" }, opts, 20_000);
        if (!out) {
          // The frame went with the page (a new page loading): it fills itself once loaded.
          sendResponse({ ok: true, moved: true, loading: true });
          return;
        }
        await keepGoing.clearNext(tab.id);
        sendResponse(out);
        // Moved in place, and keep filling isn't on to fill it by itself: filled like a press.
        if (out.moved && !out.fills) {
          await new Promise((r) => setTimeout(r, 600));
          pressTab(tab.id).catch(() => {});
        }
      } else if (msg.type === "stepChanged") {
        // The page moved to another step in place (spec 053): the panel shows
        // only what's on it now.
        // Only from a frame that holds a form or a fill's review: another
        // frame (an ad, a chat widget) changing address never clears the line.
        const tabId = sender.tab?.id;
        const frameId = sender.frameId ?? 0;
        if (tabId != null) {
          const { [fillKey(tabId)]: held } = await chrome.storage.session.get(fillKey(tabId));
          const mine = !!held?.frames?.[frameId] || (await presence.hasForm(tabId, frameId));
          if (mine) {
            await dropFrameSession(tabId, frameId);
            await presence.stepChanged(tabId);
            // What the AI saw was for the step just left (074).
            await fillAssist.forgetFrame(tabId, frameId);
            // So was the box the user was in ("This box", 074): never a prompt from the last step.
            await forgetFocus(tabId, frameId);
          }
        }
        sendResponse({ ok: true });
      } else if (msg.type === "pressAutofill") {
        // The panel's Autofill button (or the page, for a tab id it knows).
        const tabId = msg.tabId ?? sender.tab?.id;
        // The panel's choice of files for THIS press (spec 040): "Use
        // <job>'s…" (`withJob`) or "Use my usual résumé" — honoured only by
        // the fill this press starts (its nonce), never an automatic one.
        let nonce = null;
        if (tabId != null && fromExtension(sender)) {
          const tab = await chrome.tabs.get(tabId).catch(() => null);
          const onRun = tab ? !!(await applyRun.runFor(tab).catch(() => null)) : false;
          if (tab && !onRun) {
            nonce = await tabJobs.pick(tab, msg.withJob || null).catch(() => null);
            if (!nonce && msg.withJob) {
              sendResponse({ ok: false, problem: "moved" });
              return;
            }
          }
        }
        if (tabId == null) {
          sendResponse({ ok: false, problem: "refresh" });
          return;
        }
        try {
          const out = await pressTab(tabId, { nonce });
          // The job this press's fill really used, if any (never on a run's
          // tab, a refused press, or one that filled with the usual files).
          sendResponse({ ...out, filledWith: (nonce && out?.ok !== false && filledWith.get(nonce)) || null });
        } finally {
          if (nonce) {
            filledWith.delete(nonce);
            tabJobs.endPick(tabId, nonce).catch(() => {});
          }
        }
      } else if (msg.type === "trustedState") {
        // A frame's fill asks once per press: may it use Chrome's own typing?
        sendResponse({ state: await typingState() });
      } else if (msg.type === "trustedInput") {
        // Only from a page's own reader, while a press the user made runs on its tab.
        const tabId = sender.tab?.id;
        const api = trustedApi();
        if (tabId == null || !sender.id || sender.id !== chrome.runtime.id || !pressRunning(tabId) || (await typingState()) !== "granted") {
          sendResponse({ ok: false, reason: "failed" });
          return;
        }
        // Granted, but this worker can't see Chrome's debugger yet: a reload of Job Catcher once.
        if (!api) {
          sendResponse({ ok: false, reason: "reload" });
          return;
        }
        sendResponse(await api.run(tabId, msg.ops));
      } else if (msg.type === "getTypingState") {
        // The panel's "Allow typing" card and its Settings switch.
        const { [TYPING_NOT_NOW_KEY]: notNow = 0 } = await chrome.storage.local.get(TYPING_NOT_NOW_KEY);
        const need = msg.tabId != null ? (await typingNeed(msg.tabId)).need : 0;
        const state = await typingState();
        // Allowed, but this worker can't see Chrome's debugger until Job Catcher is reloaded once.
        sendResponse({ ok: true, state, need, notNowUntil: Number(notNow) || 0, ...(state === "granted" && !trustedApi() ? { reload: true } : {}) });
      } else if (msg.type === "typeLikeYou") {
        // "Allow typing" pressed (permission just granted in the panel): the
        // boxes that needed it, filled again in each frame that has them.
        const tabId = msg.tabId;
        if (!fromExtension(sender) || tabId == null || (await typingState()) !== "granted" || pressRunning(tabId)) {
          sendResponse({ ok: false });
          return;
        }
        // Allowed just now, but this Job Catcher can't see Chrome's debugger
        // until it's reloaded once: said, never a silent nothing.
        if (!trustedApi()) {
          sendResponse({ ok: false, reload: true });
          return;
        }
        const { frames } = await typingNeed(tabId);
        typingRetry.add(tabId);
        try {
          // Each frame gets the panel's usual time for a page action (071 P); the typing itself is capped at 20 s.
          const replies = await Promise.all(frames.map((frameId) => toFrame(tabId, { type: "trustedRetry" }, { frameId })));
          sendResponse({ ok: replies.some((r) => r?.ok), typed: replies.reduce((n, r) => n + (r?.typed || 0), 0) });
        } finally {
          typingRetry.delete(tabId);
          await endTyping(tabId);
        }
      } else if (msg.type === "setTyping") {
        // Settings' switch and Allow typing (071 B): the user's yes or no, remembered.
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        if (msg.on) {
          await chrome.storage.local.remove([TYPING_OFF_KEY, TYPING_NOT_NOW_KEY]);
          await chrome.storage.local.set({ [TYPING_ON_KEY]: true });
        } else {
          await chrome.storage.local.remove(TYPING_ON_KEY);
          await chrome.storage.local.set({ [TYPING_OFF_KEY]: true });
        }
        sendResponse({ ok: true, state: await typingState() });
      } else if (msg.type === "startPick") {
        await startPick(msg.tabId);
        sendResponse({ ok: true });
      } else if (msg.type === "stopPick") {
        await stopPick(msg.tabId);
        sendResponse({ ok: true });
      } else if (msg.type === "picked") {
        // A frame's box was clicked: the other frames stop pointing.
        const tabId = sender.tab?.id;
        if (tabId != null) {
          const { field, fingerprint, site, refused, value, known, learn } = msg;
          const pick = { state: "picked", frameId: sender.frameId ?? 0, field, fingerprint, site, refused: refused || "", value: value || "", known: known || null, learn: learn || null, at: Date.now() };
          chrome.tabs.sendMessage(tabId, { type: "stopPick" }).catch(() => {});
          // A box that already holds something is saved straight away (Undo
          // in the panel) — unless it's what Job Catcher would put there
          // anyway. Spec 020: saved for that question on EVERY site (its
          // "learn" key); a box with no such key stays with this site.
          if (!pick.refused && pick.value && msg.saveable) {
            if (known?.value && known.value.trim().toLowerCase() === pick.value.trim().toLowerCase()) pick.alreadySaved = true;
            else if (pick.learn && IDENTITY_LEARN.has(pick.learn.key)) {
              // Your name, email or phone: only an explicit "Always use this"
              // changes it, never just pointing at a box (spec 020 review).
            } else if (known?.source === "profile") {
              // A box the profile answers: what the site shows there is its
              // copy of it (an address it re-wrote, spec 052), never saved.
            } else if (pick.learn) {
              const out = await learnAnswer(pick.learn, pick.value);
              if (out.ok) pick.autoSaved = { key: pick.learn.key, previous: out.previous, answer: pick.value, scope: pick.learn.scope };
            } else {
              const out = await saveTaught({ site, fingerprint, answer: pick.value });
              if (out.ok) pick.autoSaved = { id: out.id, answer: pick.value, scope: "site" };
            }
          }
          await chrome.storage.session.set({ [pickKey(tabId)]: pick });
          changed(tabId);
        }
        sendResponse({ ok: true });
      } else if (msg.type === "pickCancelled") {
        if (sender.tab?.id != null) await stopPick(sender.tab.id);
        sendResponse({ ok: true });
      } else if (msg.type === "boxFocused") {
        // The box the user clicked or tabbed into (spec 057 J3): the panel's
        // "This box" card. Its value is the user's own, kept with the browser session.
        const tabId = sender.tab?.id;
        if (tabId != null) {
          const { site, field, refused, value, answer, source, unsure, learn } = msg;
          await chrome.storage.session.set({ [focusKey(tabId)]: { frameId: sender.frameId ?? 0, site, field, refused: refused || "", value: value || "", answer: answer || "", source: source || "none", unsure: !!unsure, learn: learn || null, at: Date.now() } });
          changed(tabId);
        }
        sendResponse({ ok: true });
      } else if (msg.type === "boxLeft") {
        // The box the "This box" card is for left the page (074).
        if (sender.tab?.id != null) await forgetFocus(sender.tab.id, sender.frameId ?? 0, String(msg.id ?? ""));
        sendResponse({ ok: true });
      } else if (msg.type === "focusAction") {
        // The "This box" card's press: Fill it, Remember everywhere (fill and
        // keep for that question on every site), or Not this (close the card).
        const { [focusKey(msg.tabId)]: focus } = await chrome.storage.session.get(focusKey(msg.tabId));
        if (msg.action === "dismiss" || !focus?.field || focus.refused || !String(msg.answer || "").trim()) {
          // A card closing by itself names its box: one for another box since is kept (079 C5).
          if (msg.action === "dismiss" && (!msg.fieldId || focus?.field?.id === msg.fieldId)) await chrome.storage.session.remove(focusKey(msg.tabId));
          changed(msg.tabId);
          sendResponse({ ok: msg.action === "dismiss", reason: focus?.refused || (focus ? "no_answer" : "gone") });
        } else if (await fillBlocked()) {
          // Too old to fill (spec 060): nothing is written, by any press.
          sendResponse({ ok: false, reason: "update" });
        } else {
          const answer = String(msg.answer).slice(0, 2000);
          const out = await toFrame(msg.tabId, { type: "fillPicked", fieldId: focus.field.id, answer }, { frameId: focus.frameId });
          let remembered = false;
          // Kept by the same rule as every answer the user gives (session.js
          // keptAnswers, run in the box's frame): never a legal fact, a conviction,
          // self-ID, a code or a profile box; a company's question for its site only.
          if (out?.ok && msg.action === "remember" && focus.learn) {
            const kept = await toFrame(msg.tabId, { type: "focusKept", fieldId: focus.field.id, answer: out.actual || answer }, { frameId: focus.frameId });
            const items = (kept?.answers || []).filter((a) => a?.question_key && !IDENTITY_LEARN.has(a.question_key));
            remembered = items.length > 0;
            for (const a of items) remembered = (await learnAnswer({ key: a.question_key, question_text: a.question_text }, a.answer)).ok && remembered;
          }
          if (out?.ok) {
            await chrome.storage.session.set({ [focusKey(msg.tabId)]: { ...focus, value: out.actual || answer, done: remembered ? "remembered" : "filled" } });
            changed(msg.tabId);
          }
          sendResponse({ ok: !!out?.ok, reason: out?.reason || (out ? "" : "refresh"), remembered });
        }
      } else if (msg.type === "fillPicked") {
        // The panel's choice for the picked box: fill it there, remember it,
        // and point again for the next box.
        const { [pickKey(msg.tabId)]: pick } = await chrome.storage.session.get(pickKey(msg.tabId));
        if (!pick?.field || pick.refused) {
          sendResponse({ ok: false, reason: pick?.refused || "gone" });
        } else if (await fillBlocked()) {
          // Too old to fill (spec 060): nothing is written, nothing is learned.
          sendResponse({ ok: false, reason: "update" });
        } else {
          // "Update my profile": the profile answer changes everywhere first.
          if (msg.updateProfile && pick.known?.key && msg.answer) {
            const v = profileValue(pick.known.key, msg.answer);
            if (v == null) return sendResponse({ ok: false, reason: "not_profile" });
            const saved = await saveProfileFields({ [pick.known.key]: v });
            if (!saved.ok) return sendResponse({ ok: false, reason: "profile" });
            autofill.refresh();
          }
          const out = await toFrame(msg.tabId, { type: "fillPicked", fieldId: pick.field.id, profile_key: msg.profile_key, answer: msg.answer }, { frameId: pick.frameId });
          let remembered = false;
          if (out?.ok && msg.remember) {
            // Every site (spec 020), unless the user chose "Only this site",
            // picked a profile answer for this box, or the box has no key.
            if (msg.answer && !msg.profile_key && msg.scope !== "site" && pick.learn) {
              remembered = (await learnAnswer(pick.learn, msg.answer)).ok;
            } else {
              remembered = !(await saveTaught({ site: pick.site, fingerprint: pick.fingerprint, profile_key: msg.profile_key, answer: msg.answer })).error;
            }
          }
          if (out?.ok) await startPick(msg.tabId);
          sendResponse({ ok: !!out?.ok, reason: out?.reason || (out ? "" : "refresh"), remembered });
        }
      } else if (msg.type === "undoPickSave") {
        // Undo the automatic save of a clicked box.
        const { [pickKey(msg.tabId)]: pick } = await chrome.storage.session.get(pickKey(msg.tabId));
        if (pick?.autoSaved?.key) {
          // Back to the answer it had before (an older answer is never lost).
          if (pick.autoSaved.previous) await learnAnswer({ ...pick.learn, key: pick.autoSaved.key }, pick.autoSaved.previous);
          else await forgetCustomAnswer(pick.autoSaved.key);
          autofill.refresh();
          delete pick.autoSaved;
          await chrome.storage.session.set({ [pickKey(msg.tabId)]: pick });
          changed(msg.tabId);
        } else if (pick?.autoSaved?.id) {
          await taughtApi("DELETE", `/${encodeURIComponent(pick.autoSaved.id)}`);
          const { je_autofill: held } = await chrome.storage.local.get("je_autofill");
          if (held?.taught) {
            held.taught = held.taught.filter((t) => t.id !== pick.autoSaved.id);
            await chrome.storage.local.set({ je_autofill: held });
          }
          delete pick.autoSaved;
          await chrome.storage.session.set({ [pickKey(msg.tabId)]: pick });
          changed(msg.tabId);
        }
        sendResponse({ ok: true });
      } else if (msg.type === "listTaught") {
        sendResponse(await taughtApi("GET"));
      } else if (msg.type === "forgetTaught") {
        sendResponse(await taughtApi("DELETE", `/${encodeURIComponent(msg.id)}`));
      } else if (msg.type === "readAgain") {
        sendResponse(await presence.readAgain(msg.tabId));
      } else if (msg.type === "scanReport") {
        sendResponse({ ok: true, report: await presence.report(msg.tabId) });
      } else if (msg.type === "recordPage") {
        sendResponse(await recorder.prepare(msg.tabId));
      } else if (msg.type === "sendRecording") {
        sendResponse(await recorder.send(msg.tabId));
      } else if (msg.type === "cancelRecording") {
        sendResponse(recorder.cancel(msg.tabId));
      } else if (msg.type === "probeTab") {
        presence.probe(msg.tabId);
        sendResponse({ ok: true });
      } else if (msg.type === "getFillSession") {
        sendResponse({ ok: true, ...(await getFillSession(msg.tabId)) });
      } else if (msg.type === "fillAction") {
        // From the side panel, to the frame that owns the field — and only
        // from it (spec 060 B): a page never asks for a write, a card's or any other.
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        // Too old to fill (spec 060): no action that writes into the page.
        if (WRITE_ACTIONS.has(msg.action) && (await fillBlocked())) {
          sendResponse({ ok: false, reason: "update" });
          return;
        }
        const opts = msg.frameId != null ? { frameId: msg.frameId } : undefined;
        const out = await toFrame(msg.tabId, { type: "fillAction", action: msg.action, id: msg.id, value: msg.value, ...(msg.remember === false ? { remember: false } : {}), ...(msg.exact === true ? { exact: true } : {}), ...(msg.own === true ? { own: true } : {}), ...(msg.via === "ai" || msg.via === "hint" ? { via: msg.via } : {}), ...(msg.origin === "ai_draft" || msg.origin === "ai_draft_edited" ? { origin: msg.origin } : {}) }, opts);
        sendResponse({ ok: !!out, ...(out || {}) });
      } else if (msg.type === "fillChosen") {
        // "Which is this?" (084 contracts section 4): the panel's pick, to the
        // frame that owns the box — only from the panel, never a page.
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        if (await fillBlocked()) {
          sendResponse({ ok: false, reason: "update" });
          return;
        }
        const opts = msg.frameId != null ? { frameId: msg.frameId } : undefined;
        const out = await toFrame(msg.tabId, { type: "fillChosen", box: String(msg.box || ""), field_key: String(msg.field_key || "").slice(0, 80) }, opts);
        sendResponse({ ok: !!out, ...(out || {}) });
      } else if (msg.type === "suggestAnswers") {
        // The quick cards' (spec 060 B): only the panel asks.
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        const tabUrl = (await chrome.tabs.get(msg.tabId).catch(() => null))?.url || "";
        let host = "";
        try {
          host = new URL(tabUrl).hostname;
        } catch {}
        const out = await suggester.ask(msg.tabId, msg.questions || [], host);
        const { je_autofill: copy } = await chrome.storage.local.get("je_autofill");
        // On or off is the user's own switch (074): the app's suggestions
        // were retired in 071 C and always answer "off", which made the cards
        // offer "Turn on Smart boost" with it on. Not known until the
        // account's copy is here (080 B2: right after a sign-in, or while the
        // server wakes): null, never "off" — and asked for again.
        const known = typeof copy?.smart_boost === "boolean";
        if (!known) autofill.refresh();
        sendResponse({ ok: true, on: known ? copy.smart_boost : null, suggestions: hintsFor(out.asked, out.matches, copy?.answers || []) });
      } else if (msg.type === "fillAssist") {
        // One sealed AI pass for a page's open questions (071 C). The saved
        // job is the one this fill was for (never a guess); the résumé is the
        // one the fill sent (none while the files wait for the user's pick).
        const tabId = sender.tab?.id;
        const job = tabId != null ? fillJobs.get(tabId) : null;
        const about = { ats: String(msg.ats || "other"), resume_id: msg.resume_id || null, saved_job_id: job?.saved_job_id || null, posting_text: msg.posting_text || null };
        sendResponse({ ok: true, ...(await fillAssist.assist(tabId ?? -1, Array.isArray(msg.rows) ? msg.rows : [], about, { frameId: sender.frameId ?? 0, url: sender.url || "" })) });
      } else if (msg.type === "essaySwitch") {
        // "Write it for me" (086 B): does this person have it?
        sendResponse({ ok: true, on: await essayDraft.isOn() });
      } else if (msg.type === "essayDraft" || msg.type === "essayUsed") {
        // Only the panel asks (a user's press); the job is the one this tab's
        // fill was for (never the panel's guess).
        const fromPanel = String(sender.url || "").startsWith(chrome.runtime.getURL(""));
        // 091 FR-502: one deadline around the whole press, the job look-up
        // included: the panel always gets a draft or "no draft, try again".
        if (!fromPanel) sendResponse({ ok: false, error: "unknown message" });
        else if (msg.type === "essayDraft") sendResponse({ ok: true, ...(await withAiDeadline(async () => essayDraft.draft(await aiJobFor(msg.tabId), { question: msg.question, max: msg.max, resume_id: msg.resume_id, resume_tapped: msg.resume_tapped === true, again: msg.again === true }))) });
        else sendResponse(await essayDraft.used(await aiJobFor(msg.tabId), { question: msg.question, text: msg.text, edited: msg.edited === true }));
      } else if (msg.type === "aiAnswer" || msg.type === "historyHelp") {
        // Only the panel asks (a user's press); the job is the one this tab's
        // fill was for (never the panel's guess). Nothing is filled from here.
        const fromPanel = String(sender.url || "").startsWith(chrome.runtime.getURL(""));
        const pick = msg.resume_id ? { resume_id: msg.resume_id, resume_tapped: msg.resume_tapped === true } : {};
        if (!fromPanel) sendResponse({ ok: false, error: "unknown message" });
        else if (msg.type === "aiAnswer") sendResponse({ ok: true, ...(await withAiDeadline(async () => aiAnswer.answer(await aiJobFor(msg.tabId), { question: msg.question, options: msg.options, max: msg.max, ...pick, again: msg.again === true }))) });
        else sendResponse({ ok: true, ...(await withAiDeadline(async () => aiAnswer.placeHistory(await aiJobFor(msg.tabId), { needs: Array.isArray(msg.needs) ? msg.needs : [], ...pick }))) });
      } else if (msg.type === "answerOnce") {
        // Answer once (086 A): the job this fill was for, never a guess.
        const tabId = sender.tab?.id;
        const job = tabId != null ? fillJobs.get(tabId) : null;
        const about = { saved_job_id: job?.saved_job_id || msg.saved_job_id || null, company: msg.company || null };
        sendResponse({ ok: true, ...(await answerOnce.ask(Array.isArray(msg.rows) ? msg.rows : [], about)) });
      } else if (msg.type === "answerOnceAi") {
        // Phase 2 (087): the AI's cards for the same page, later; never a fill.
        const tabId = sender.tab?.id;
        const job = tabId != null ? fillJobs.get(tabId) : null;
        const about = { saved_job_id: job?.saved_job_id || msg.saved_job_id || null, company: msg.company || null };
        sendResponse({ ok: true, ...(await answerOnce.askAi(Array.isArray(msg.rows) ? msg.rows : [], about)) });
      } else if (msg.type === "fillMap") {
        // AI page mapping (087 PR 6): the page's outline, labels and choices only.
        sendResponse({ ok: true, ...(await fillMap.map(msg.packet)) });
      } else if (msg.type === "fillMapSaid") {
        // "Use it", "Not this" (the panel's buttons) or a write that didn't hold.
        const r = msg.said === "use" ? await fillMap.confirm(msg.packet, msg.box, msg.key, msg.widget) : msg.said === "not_this" ? await fillMap.reject(msg.packet, msg.box) : msg.said === "failed" ? await fillMap.failed(msg.packet, msg.fingerprint) : null;
        sendResponse({ ok: !!r });
      } else if (msg.type === "answerOnceNoticed") {
        // Meaning fills kept or changed as the user moved on: `ai` only.
        const list = (Array.isArray(msg.verdicts) ? msg.verdicts : []).filter((v) => v?.by === "ai").slice(0, 50);
        for (const v of list) await sendOnceVerdict(v, msg.site);
        answerOnce.forget();
        sendResponse({ ok: true });
      } else if (msg.type === "answerOnceVerdict") {
        // The card's own buttons ("Use it", "Not the same question"): the user's word.
        // The site is the tab's own (FR-8 counts where the user tapped),
        // never the card's past site.
        const r = await sendOnceVerdict({ ...msg, by: "you" }, msg.tabId != null ? await tabSite(msg.tabId) : "");
        sendResponse({ ok: !!r?.ok });
      } else if (msg.type === "getWorkHistory") {
        sendResponse({ ok: true, ...(await getWorkHistory(msg.resumeId || null)) });
      } else if (msg.type === "getClaudeProjectUrl") {
        sendResponse(await getClaudeProjectUrl());
      } else if (msg.type === "saveClaudeProjectUrl") {
        sendResponse(await saveClaudeProjectUrl(msg.url || ""));
      } else if (msg.type === "saveCustomAnswers") {
        // A box answered from the panel (a card, Need you): kept — or waiting
        // on this browser until it can be (071 C-2) — and listed with what it
        // was before, so its Undo puts the older answer back, never deletes it.
        const answers = msg.answers || [];
        const before = new Map((await keptAnswersNow()).map((a) => [a.question_key, a.answer]));
        const out = await keepCustomAnswers(answers);
        if (!out.error) {
          autofill.refresh(); // the next fill knows them
          if (sender.tab?.id != null) {
            const scopeOf = (k) => (k.startsWith("essay|") ? "essay" : k.includes("|") ? "site" : "all");
            const items = answers
              .filter((a) => a?.question_key && String(a.answer ?? "").trim())
              // Recorded even when it's the answer already kept (071 C-2): its Undo
              // then changes nothing, never deletes it. Not listed as a new one (`same`).
              .map((a) => ({ question_key: a.question_key, question_text: String(a.question_text || a.question_key).slice(0, 500), answer: String(a.answer).slice(0, 2000), scope: scopeOf(a.question_key), previous: before.get(a.question_key) ?? null, at: Date.now() }))
              .map((x) => (x.previous === x.answer ? { ...x, same: true } : x));
            if (items.length) await updateSaved(sender.tab.id, (list) => [...list.filter((y) => !items.some((x) => x.question_key === y.question_key)), ...items]);
          }
        }
        sendResponse(out.error ? { ok: false, error: out.error } : { ok: true, ...out });
      } else if (msg.type === "markAnswersUsed") {
        sendResponse(await markAnswersUsed(msg.question_keys || []));
      } else if (msg.type === "markApplied") {
        // From a page (its Submit): that tab; from the panel: the job it names.
        sendResponse({ ok: true, ...(await markApplied(msg.job || {}, sender.tab || null)) });
      } else if (["submitPressed", "submitRecent", "appliedConfirmed", "submitFailed"].includes(msg.type) && !fromPageFrame(sender)) {
        // Spec 052: only the page itself or a frame of its own (never an ad's).
        sendResponse({ ok: false });
      } else if (msg.type === "submitPressed") {
        // A page's own final Submit, pressed by the user (spec 052).
        await noteSubmitPressed(sender.tab, msg.application === true);
        sendResponse({ ok: true });
      } else if (msg.type === "submitRecent") {
        sendResponse({ ok: true, pressed: await nextPageAfterSubmit(sender.tab) });
      } else if (msg.type === "appliedConfirmed") {
        sendResponse(await appliedConfirmed(sender.tab, { words: String(msg.words || ""), sure: msg.sure === true, after: msg.after === true }));
      } else if (msg.type === "submitFailed") {
        // The site showed an error after Submit: never marked applied.
        const tab = sender.tab;
        if (tab?.id != null && (await freshSubmit(tab.id))) await setSubmitState(tab.id, { kind: "error", error: String(msg.error || "").slice(0, 200) });
        sendResponse({ ok: true });
      } else if (msg.type === "markAppliedHere") {
        // The panel's Mark applied on a page with no saved job linked (spec 052).
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        sendResponse(await markAppliedHere(Number(msg.tabId)));
      } else if (msg.type === "markAppliedLater") {
        // My Jobs' Mark applied with Undo (spec 050): kept here, sent in a few seconds.
        sendResponse({ ok: laterMarks.schedule(msg.job || {}), ms: laterMarks.ms });
      } else if (msg.type === "cancelMarkApplied") {
        sendResponse({ ok: true, cancelled: laterMarks.cancel(msg.id) });
      } else if (msg.type === "generateDocument") {
        const out = await generateDocument(msg.job_listing_id, msg.docType);
        sendResponse(out.error ? { ok: false, error: out.error } : { ok: true, ...out });
      } else if (msg.type === "buildPrompt") {
        const out = await buildPrompt(msg.job_listing_id, msg.docType);
        sendResponse(out.error ? { ok: false, error: out.error } : { ok: true, ...out });
      } else if (msg.type === "saveManualDocument") {
        const out = await saveManualDocument(
          msg.job_listing_id,
          msg.docType,
          msg.content,
          msg.resume_id,
        );
        sendResponse(out.error ? { ok: false, error: out.error } : { ok: true, ...out });
      } else if (msg.type === "useResumeForJob") {
        // The Write tab's (spec 041): only the extension's own pages.
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        const out = await useResumeForJob(String(msg.savedJobId || ""), msg.docId);
        sendResponse(out.error ? { ok: false, error: out.error } : { ok: true, ...out });
      } else if (msg.type === "writeOwnLetter" || msg.type === "getJobLetter" || msg.type === "getWriteOptions") {
        // The Write tab's (spec 041): only the extension's own pages.
        if (!fromExtension(sender)) {
          sendResponse({ ok: false });
          return;
        }
        if (msg.type === "getWriteOptions") {
          // The free AI and THIS person's Smart boost, as the server says now (069 C).
          const options = await freshWriteOptions({
            refresh: () => autofill.refresh(),
            read: async () => (await chrome.storage.local.get("je_autofill")).je_autofill,
          });
          sendResponse({ ok: true, ...options });
          return;
        }
        const out = msg.type === "writeOwnLetter" ? await writeOwnLetter(String(msg.savedJobId || ""), msg.text) : await getJobLetter(String(msg.letterId || ""));
        sendResponse(out.error ? { ok: false, error: out.error } : { ok: true, ...out });
      } else if (msg.type === "getDocumentPdf") {
        const out = await getDocumentPdf(msg.docId);
        sendResponse(out.error ? { ok: false, error: out.error } : { ok: true, ...out });
      } else if (msg.type === "syncApplications") {
        const out = await syncApplications(msg.applications || []);
        sendResponse(out.error ? { ok: false, error: out.error } : { ok: true, ...out });
      } else if (msg.type === "listSaved") {
        sendResponse({ ok: true, ...(await listSaved(msg.version || null)) });
      } else if (msg.type === "reportProblem") {
        sendResponse(await reportProblem(msg));
      } else if (msg.type === "recentPages") {
        // Other tabs' pages: the side panel's only, never a page's script.
        const fromPanel = String(sender.url || "").startsWith(chrome.runtime.getURL(""));
        sendResponse(fromPanel ? { ok: true, pages: await recentPages() } : { ok: false, error: "unknown message" });
      } else if (/^bot[A-Z]/.test(msg.type || "") && !String(sender.url || "").startsWith(chrome.runtime.getURL(""))) {
        // The bot's buttons are the side panel's only, never a page's.
        sendResponse({ ok: false, error: "unknown message" });
      } else if (msg.type === "botState") {
        sendResponse({ ok: true, ...(await bot.view()) });
      } else if (msg.type === "botStop") {
        sendResponse(await bot.stop(msg.runId ? String(msg.runId) : null));
      } else if (msg.type === "botContinue") {
        sendResponse(await bot.resume(String(msg.site || "")));
      } else if (msg.type === "botOpenTab") {
        sendResponse(await bot.openTab(String(msg.site || "")));
      } else if (msg.type === "botDismiss") {
        sendResponse(await bot.dismiss(String(msg.site || "")));
      } else if (msg.type === "botPoll") {
        bot.poll().catch(() => {});
        sendResponse({ ok: true });
      } else if (msg.type === "saveJob") {
        let saved;
        try {
          saved = await saveJob(msg.job, msg.folder);
        } catch (e) {
          // A real failure (not "already saved", not signed out): the owner hears.
          // The page saved from (a Save button), else the posting's own address (the panel).
          const page = placeOf(sender.tab?.url) ? sender.tab.url : msg.job?.url;
          if (isSaveFailure(e?.message)) caught.report("save_failed", page, e.message || "Save failed");
          throw e;
        }
        sendResponse({ ok: true, saved });
        // If a page (content-script) card triggered it, tell the side panel to
        // update its list. (Panel-initiated saves update themselves.)
        if (sender.tab) {
          chrome.runtime.sendMessage({ type: "jobSaved", job: msg.job }).catch(() => {});
        }
      } else {
        sendResponse({ ok: false, error: "unknown message" });
      }
    } catch (e) {
      sendResponse({ ok: false, error: e.message });
    }
  })();
  return true; // keep the channel open for the async response
});
