// Which job's résumé fills THIS application (spec 085 part C), the
// background side. Only while the work_experience switch is on (the bundle's
// `work.mode`, held in the copy): off, nothing here runs and every fill goes
// the way it did before 085.
//
// - A page tied to a saved job (`tieId`: the page IS the job, or an Apply
//   press on the job's listing led here, spec 040) gets NO résumé, letter or
//   past-job rows from any résumé until the user confirms in the panel:
//   "Fill with <job>'s résumé", that job pre-selected, one tap (owner,
//   2026-12-16: never silent, spec 040's lesson).
// - The confirm (`je_work_ok`, per tab, in the session) is for that
//   application only: the same site, a few hours at most, and it ends on
//   another posting of that site, a board, a search or the app, Submit, or
//   closing the tab. A page tied to ANOTHER job asks again.
// - No strong tie and no confirm: the panel asks which job ("With no strong
//   tie, the panel asks which job"): a saved job, or my usual résumé.
//   Nothing from any résumé goes in before that tap either.
// Unit-tested in test/work-choice-085c.spec.js.
import { isSignIn, isWebPage, onHub, postingLevelId, putEntry, siteOf } from "../tabJob.js";

const KEY = "je_work_ok"; // tab → {tieId, jobId|null, site, posting, at}
export const WORK_MS = 3 * 60 * 60_000; // an application longer than this is asked again

/**
 * What this fill does (null: the switch is off, today's path). `tieId`: the
 * saved job this page is tied to, if any; `held`: the confirm for this
 * application, if any.
 */
export function workStep({ on, tieId, held }) {
  if (!on) return null;
  // A pick made with no tie also holds on that very job's own page.
  const forThis = !tieId || held?.tieId === tieId || (!held?.tieId && !!held?.jobId && held.jobId === tieId);
  if (held && forThis) return held.jobId ? { step: "job", jobId: held.jobId } : { step: "usual" };
  // Tied: that job pre-selected. No tie: the panel asks which job.
  return { step: "ask", tieId: tieId || null };
}

/**
 * Has the application this confirm was for ended on this page? A board,
 * search or the app, another site, or another posting of the same site.
 */
function endsOn(held, url) {
  const posting = postingLevelId(url);
  return onHub(url) || siteOf(url) !== held.site || !!(held.posting && posting && posting !== held.posting);
}

/**
 * The confirm, when it still holds on this page. Checked on every read, not
 * only on a page load: a one-page app (Workday) moves to another posting
 * with no load, and the confirm must never follow it there.
 */
export function heldFor(held, url, now = Date.now()) {
  if (!held || now - (held.at || 0) > WORK_MS || endsOn(held, url)) return null;
  return held;
}

/**
 * @param {{chrome?: typeof chrome, now?: () => number, fetchCopy?: () => Promise<unknown>}} deps
 *   `fetchCopy`: fetch the copy when none is held yet (just signed in), so
 *   the very first fill knows the switch too.
 */
export function createWorkChoice({ chrome: c = globalThis.chrome, now = () => Date.now(), fetchCopy = null } = {}) {
  async function all() {
    const got = await c.storage.session.get(KEY).catch(() => ({}));
    return got?.[KEY] || {};
  }
  const put = async (tabId, value) => c.storage.session.set({ [KEY]: putEntry(await all(), tabId, value) }).catch(() => {});

  /** Is the switch on for this account? (The copy says; anything else is off.) */
  async function isOn() {
    const read = async () => (await c.storage.local.get("je_autofill").catch(() => ({})))?.je_autofill;
    let copy = await read();
    if (!copy && fetchCopy) {
      await fetchCopy().catch(() => {});
      copy = await read();
    }
    return copy?.work?.mode === "on";
  }

  /** The confirm for the application in this tab, if it still holds here. */
  async function held(tab) {
    if (tab?.id == null || !isWebPage(tab.url)) return null;
    return heldFor((await all())[tab.id] || null, tab.url, now());
  }

  /**
   * The user's tap: `jobId` (a saved job) or null (the usual résumé). On a
   * page tied to a job only that job or the usual résumé; with no tie the
   * job the user picked (the caller checks it is one of theirs). A tie an
   * Apply press only suggested (`suggested`) gives way to the user's own
   * pick (090 FR-504): kept against that tie, so the next read holds.
   */
  async function confirm(tab, tieId, jobId, { suggested = false } = {}) {
    if (tab?.id == null || !isWebPage(tab.url) || (tieId && jobId && jobId !== tieId && !suggested)) return false;
    await put(tab.id, { tieId: tieId || null, jobId: jobId || null, site: siteOf(tab.url), posting: postingLevelId(tab.url), at: now() });
    return true;
  }

  /** "Change": the panel asks again. */
  const clear = (tabId) => put(tabId, null);

  /**
   * A page finished loading, or a one-page app changed its address: the
   * confirm ends where the application ends (a sign-in on the way keeps it).
   */
  async function loaded(tab) {
    if (tab?.id == null || !isWebPage(tab.url) || isSignIn(tab.url)) return;
    const h = (await all())[tab.id];
    if (h && endsOn(h, tab.url)) await put(tab.id, null);
  }

  return { isOn, held, confirm, clear, loaded, submitted: clear, closed: clear };
}
