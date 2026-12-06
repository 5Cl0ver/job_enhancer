// Bugs & ideas (spec 032) from Job Catcher:
//
// - Anyone's "Report a problem" (`userReport`, spec 044): the same, with no
//   picture, to the user route (the inbox stays the owner's to read).
// - The owner's "Report a problem here" (`ownerReport`): what happened, the
//   page it happened on (its site and path, never the query or fragment, where
//   searches, tokens and names live) and Job Catcher's version.
// - Job Catcher's own failures (`createCaughtReporter`): a save that failed
//   (not "already saved" or "signed out"), a résumé that didn't attach, a fill
//   that got no answer. Only the kind, the page's site and path, a short
//   message Job Catcher wrote itself (never what's in the page's boxes, never
//   the user's details) and the version. At most one per kind and page every
//   10 minutes; sending never throws and is never retried.
//
// Pure, apart from what's passed in, so it's unit-tested (test/bug-reports.spec.js).

export const TITLE_MAX = 140;
export const ACTUAL_MAX = 2000;
export const MESSAGE_MAX = 300;
export const CAUGHT_EVERY_MS = 10 * 60_000;
export const CAUGHT_KINDS = ["save_failed", "resume_failed", "fill_failed"];
const SENT_KEY = "je_caught_sent";

/** A page as its site and path: no query, no fragment, no "www.". "" for non-web pages. */
export function placeOf(url) {
  try {
    const u = new URL(String(url || ""));
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return `${u.hostname.replace(/^www\./, "")}${u.pathname}`.slice(0, 300);
  } catch {
    return "";
  }
}

/** Any web address in a text as its site and path only. */
function withoutQueries(text) {
  return String(text || "").replace(/\bhttps?:\/\/[^\s'"<>()]+/gi, (m) => placeOf(m) || "[link]");
}

/** One short line of Job Catcher's own words. */
export function shortMessage(text) {
  return withoutQueries(text).replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX);
}

/**
 * The owner's report from the panel, for POST /v1/admin/bugs. `place` is the
 * page it's about when the person picked another one they saw lately (spec
 * 054), already as its site and path; else the page's own.
 * @param {{what: string, url: string, version: string, browser?: string, place?: string}} r
 */
export function ownerReport({ what, url, version, browser = "", place = "" }) {
  const text = withoutQueries(what).trim().slice(0, ACTUAL_MAX);
  const first = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
  return {
    type: "bug",
    section: "job_catcher",
    title: first.slice(0, TITLE_MAX),
    actual: text,
    place: placeOf(place ? `https://${place}` : url),
    context: {
      job_catcher: String(version || "").slice(0, 80),
      ...(browser ? { browser: String(browser).slice(0, 80) } : {}),
      device: "computer",
    },
    source: "owner",
  };
}

/**
 * Anyone's "Report a problem" (spec 044), for POST /v1/bugs/report: their
 * words (web addresses without their queries) and the page's site and path
 * (or the one they picked, as for the owner's). No picture: that's the
 * owner's only.
 * @param {{what: string, url: string, version: string, browser?: string, place?: string}} r
 */
export function userReport({ what, url, version, browser = "", place = "" }) {
  return {
    what: withoutQueries(what).trim().slice(0, ACTUAL_MAX),
    section: "job_catcher",
    place: placeOf(place ? `https://${place}` : url),
    context: {
      job_catcher: String(version || "").slice(0, 80),
      ...(browser ? { browser: String(browser).slice(0, 80) } : {}),
      device: "computer",
    },
  };
}

/** A save that failed for a reason worth the owner's look (not "already saved", not signed out). */
export function isSaveFailure(message) {
  const m = String(message || "");
  return !!m && !/already in your tracker|already saved|NOT_SIGNED_IN|not signed in|sign in/i.test(m);
}

// Pages where Chrome never lets an extension's scripts run: a press there
// failing isn't Job Catcher's bug.
const NO_SCRIPTS = /^(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)(\/|$)/i;

/** Can Job Catcher's reader run on this page at all? */
export function canRunHere(url) {
  const place = placeOf(url);
  return !!place && !NO_SCRIPTS.test(place) && !/\.pdf$/i.test(place);
}

export const FILL_PROBLEMS = {
  refresh: "Autofill got no answer from the page.",
  slow: "Autofill took longer than 90 seconds on the page.",
};

/**
 * What to tell the owner about a press that failed, or null. Only Job
 * Catcher's own failures: a press that took too long, or got no answer from
 * a page whose reader was there (`hadForm`: it had reported a form). Never a
 * page scripts can't run on, signed out or the app asleep.
 */
export function fillFailure({ problem, url, hadForm }) {
  if (!canRunHere(url)) return null;
  if (problem === "slow") return FILL_PROBLEMS.slow;
  if (problem === "refresh" && hadForm) return FILL_PROBLEMS.refresh;
  return null;
}

/** The body for POST /v1/bugs/caught. */
export function caughtBody({ kind, url, message, version }) {
  return {
    section: "job_catcher",
    kind,
    place: placeOf(url),
    message: shortMessage(message),
    context: { job_catcher: String(version || "").slice(0, 80) },
  };
}

/**
 * @param {{
 *   send: (body: object) => Promise<unknown>,
 *   version: string,
 *   now?: () => number,
 *   storage?: { get: (k: string) => Promise<Record<string, any>>, set: (o: Record<string, any>) => Promise<void> } | null,
 * }} deps
 *   send: posts one body (with the user's token); may throw or fail, never retried.
 *   storage: chrome.storage.session, so a worker that slept still remembers.
 */
export function createCaughtReporter({ send, version, now = () => Date.now(), storage = null }) {
  const sent = new Map(); // kind|place -> when last sent

  async function remembered() {
    if (!storage) return {};
    try {
      return (await storage.get(SENT_KEY))?.[SENT_KEY] || {};
    } catch {
      return {};
    }
  }

  /**
   * Report one failure. True when it was sent now; false when it was held
   * back (sent in the last 10 minutes, unknown kind, no page). Never throws.
   */
  async function report(kind, url, message) {
    try {
      if (!CAUGHT_KINDS.includes(kind)) return false;
      const body = caughtBody({ kind, url, message, version });
      if (!body.place) return false;
      const key = `${kind}|${body.place}`;
      const t = now();
      const held = { ...(await remembered()) };
      const last = Math.max(sent.get(key) || 0, held[key] || 0);
      if (last && t - last < CAUGHT_EVERY_MS) return false;
      // Noted before sending: two at once send one, and a failed send waits
      // its 10 minutes like a sent one (never a loop).
      sent.set(key, t);
      for (const [k, at] of Object.entries(held)) if (t - at >= CAUGHT_EVERY_MS) delete held[k];
      held[key] = t;
      try {
        await storage?.set({ [SENT_KEY]: held });
      } catch {
        /* kept in memory still */
      }
      await send(body);
      return true;
    } catch {
      return false;
    }
  }

  return { report };
}
