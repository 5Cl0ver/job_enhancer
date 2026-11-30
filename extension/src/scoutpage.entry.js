// Claude Scout on any site: while a Scout run is open in the app, Claude in
// Chrome opens job pages on companies' own websites (a "Local companies" search)
// or wherever Google Jobs' "Apply on" links go. This sends each posting up
// word for word, the way content.entry.js does on Indeed / LinkedIn /
// ZipRecruiter (which run that script instead of this one).
//
// The page is read here, in the browser. Only when it's a full job posting
// (see withPageFallback) does the background get asked whether a Google Jobs or
// Local companies run is going (cached for all tabs); only then is it sent. The
// app checks the same again before keeping a copy.
import { extractJob } from "./extract/index.js";
import { expandMore } from "./extract/expand.js";
import { SCOUT_MAX_FAILS, scoutDone, scoutPayload, withPageFallback } from "./scoutCapture.js";
import { claimPage, runtimeGone } from "./orphan.js";

// One copy per page: after an update the new copy takes over (see orphan.js).
const isCurrent = claimPage("scoutpage");

const TICK_MS = 2500;
const TRIES_PER_PAGE = 20; // ~50s: long enough for a slow careers site to load

const sent = new Set(); // posting links the app has answered for
const fails = new Map(); // posting link -> failed sends
let inFlight = false;
let href = "";
let tries = 0;
// What the last tick read. A page is sent only once two ticks in a row read
// the same posting, so a careers site that changed its address before
// redrawing never sends the previous job under the new link.
let lastRead = "";

function orphaned() {
  return !isCurrent() || runtimeGone();
}

/** sendMessage that never throws synchronously (an orphaned script). */
function safeSend(msg) {
  try {
    return Promise.resolve(chrome.runtime.sendMessage(msg));
  } catch (e) {
    return Promise.reject(e);
  }
}

function tick() {
  if (orphaned()) {
    clearInterval(timer);
    return;
  }
  // A careers site that changes pages without reloading: start over.
  if (location.href !== href) {
    href = location.href;
    tries = 0;
    lastRead = "";
  }
  if (inFlight || tries >= TRIES_PER_PAGE) return;
  tries += 1;
  const job = withPageFallback(document, location.href, extractJob(document, location.href));
  const payload = scoutPayload(job);
  if (!payload || sent.has(payload.url)) return;
  const read = `${payload.url}
${payload.title}
${payload.description}`;
  if (read !== lastRead) {
    lastRead = read; // settled when the next tick reads the same
    return;
  }
  inFlight = true;
  safeSend({ type: "scoutAnySite" })
    .then((res) => (res?.anySite ? send(payload) : null))
    .catch(() => {})
    .finally(() => {
      inFlight = false;
    });
}

/** Send a posting for the run, until the app has answered for it. */
function send(payload) {
  const link = payload.url;
  return safeSend({ type: "scoutCapture", job: payload })
    .then((res) => {
      if (scoutDone(res)) sent.add(link);
      else if (res?.failed) {
        const n = (fails.get(link) || 0) + 1;
        fails.set(link, n);
        if (n >= SCOUT_MAX_FAILS) sent.add(link);
      }
    });
}

const timer = setInterval(tick, TICK_MS);
setTimeout(tick, 800);

// The side panel's "Save this job" asks here first (spec 044), so every site
// is read by the same tested extractJob() as Indeed / LinkedIn — its site
// readers, the posting's frame (iCIMS), never the tab title split in two.
// Highlighted text still wins as the description (read before anything is
// pressed; expandMore leaves a highlight alone).
try {
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "extractJob" || orphaned()) return;
    const sel = (window.getSelection?.().toString() || "").trim();
    (async () => {
      if (expandMore(document)) await new Promise((r) => setTimeout(r, 500));
      const job = extractJob(document, location.href);
      if (sel.length > 40) job.description = sel;
      return job;
    })()
      .then((job) => sendResponse({ ok: true, job }))
      .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  });
} catch {
  /* orphaned */
}
