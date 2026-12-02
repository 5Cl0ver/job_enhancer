// "Still working" (spec 050): the panel says "This is taking too long" only
// after real silence, so a long step (waking the app, typing 40 skills into
// Workday, asking the AI) says its last status again every few seconds while
// it runs — and stops the moment it ends, even when it throws.

export const KEEP_ALIVE_MS = 5000;

/**
 * Run `work`, calling `say` every `everyMs` until it settles.
 * @template T
 * @param {() => void} say
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function whileWorking(say, work, { everyMs = KEEP_ALIVE_MS } = {}) {
  const timer = setInterval(() => {
    try {
      say();
    } catch {
      /* a status that couldn't go out: the next one may */
    }
  }, everyMs);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}
