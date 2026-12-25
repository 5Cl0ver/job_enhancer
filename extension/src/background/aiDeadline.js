// One deadline around a whole "Use AI" press (spec 091 FR-502). PURE: no
// chrome.*, unit-tested in test/use-ai-091.spec.js.
//
// The app's own call already gives up after `DEADLINE_MS` (aiAnswer.js,
// essayDraft.js), but the press also looks up which job the tab is for
// (`aiJobFor`), and a slow look-up there used to leave the panel waiting
// with nothing to show. Whatever the handler is doing when the time is up,
// the panel gets an answer it can show: "no draft, try again".

/** The longest a "Use AI" press may take in the worker, look-ups included. */
export const AI_PRESS_MS = 25_000;

/**
 * @template T
 * @param {() => Promise<T>} work the whole handler (job look-up, then the app)
 * @param {number} [ms]
 * @returns {Promise<T | {status: "ai_failed", why: "timeout" | "failed"}>}
 */
export function withAiDeadline(work, ms = AI_PRESS_MS) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ status: "ai_failed", why: "timeout" }), ms);
  });
  const done = Promise.resolve()
    .then(work)
    .then((r) => (r && typeof r === "object" && typeof r.status === "string" ? r : { status: "ai_failed", why: "failed" }))
    .catch(() => ({ status: "ai_failed", why: "failed" }));
  return Promise.race([done, late]).finally(() => clearTimeout(timer));
}
