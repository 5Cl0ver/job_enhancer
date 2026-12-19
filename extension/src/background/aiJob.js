// The saved job "Use AI", "Write a draft" and the résumé help write for
// (spec 090 FR-208): never a guess, and never lost to the worker sleeping.
// PURE (storage and lookups handed in): unit-tested in test/ai-job-090.spec.js.
//
// Looked up in order:
// 1. the job this tab's last fill was for (kept in the browser session, so a
//    worker restart keeps it);
// 2. the saved job this page is (`linked`: its own posting);
// 3. the user's own answer for this page: the job picked on the work-choice
//    card, or "It's this one" (`confirmed`).
// A job an Apply press only suggests here never counts: the panel asks.

const key = (tabId) => `je_fill_job:${tabId}`;

/**
 * @param {{
 *   session: {get: (k: string) => Promise<Record<string, unknown>>, set: (o: object) => Promise<void>, remove: (k: string) => Promise<void>},
 *   linked?: (tab: {id: number, url?: string}) => Promise<{id: string}|null>,
 *   confirmed?: (tab: {id: number, url?: string}) => Promise<string|null|undefined>,
 * }} deps
 */
export function createAiJob({ session, linked = async () => null, confirmed = async () => null, lasts = async () => true }) {
  const memo = new Map();

  /** The job this tab's fill (or the user's pick) was for: kept for the session. */
  async function remember(tabId, job, url = "") {
    if (tabId == null) return;
    const value = job?.saved_job_id ? { saved_job_id: String(job.saved_job_id), job_confidence: job.job_confidence || "asked", ...(url ? { url: String(url), at: Date.now() } : {}) } : null;
    memo.set(tabId, value);
    if (value) await session.set({ [key(tabId)]: value }).catch(() => {});
    else await session.remove(key(tabId)).catch(() => {});
  }

  /** The job the last fill on this tab was for, from memory or the session. */
  async function lastFill(tabId) {
    if (tabId == null) return null;
    if (memo.has(tabId)) return memo.get(tabId);
    const got = await session.get(key(tabId)).catch(() => ({}));
    const v = got?.[key(tabId)] || null;
    if (v) memo.set(tabId, v);
    return v;
  }

  /** The job to write for on this tab, or null (the panel then asks which job). */
  async function jobFor(tab) {
    if (tab?.id == null) return null;
    const last = await lastFill(tab.id);
    // Only on the page it was for, or a step of it the carry allows (090
    // review): another company's page in this tab never inherits that job.
    if (last?.saved_job_id && (!last.url || (await Promise.resolve(lasts(last, tab)).catch(() => false)))) {
      return { saved_job_id: last.saved_job_id, job_confidence: last.job_confidence };
    }
    if (last?.saved_job_id) await remember(tab.id, null);
    const own = await Promise.resolve(linked(tab)).catch(() => null);
    if (own?.id) return { saved_job_id: own.id, job_confidence: "linked" };
    const said = await Promise.resolve(confirmed(tab)).catch(() => null);
    if (typeof said === "string" && said) return { saved_job_id: said, job_confidence: "asked" };
    return null;
  }

  /** The tab closed: its job goes. */
  const forget = (tabId) => remember(tabId, null);

  return { remember, lastFill, jobFor, forget };
}
