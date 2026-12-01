// "Mark applied" with Undo (spec 050): the panel's press is kept HERE, in the
// background, for a few seconds and then sent — so closing the panel, or a
// search hiding the job's row, never drops it; Undo (cancel) in time and
// nothing is sent. Pure (timers and the send are injected): tested in
// test/mark-later-050e.spec.js.

export const UNDO_MS = 5000;

/**
 * @param {object} deps
 * @param {(job: {id: string}) => Promise<void>} deps.run  sends it (and says so)
 * @param {number} [deps.ms]
 */
export function createLaterMarks({ run, ms = UNDO_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const pending = new Map(); // job id → timer

  /** Send `job` in `ms`, unless cancelled first. A second press starts over. */
  function schedule(job) {
    if (!job?.id) return false;
    cancel(job.id);
    pending.set(
      job.id,
      setTimer(() => {
        pending.delete(job.id);
        Promise.resolve(run(job)).catch(() => {});
      }, ms),
    );
    return true;
  }

  /** Undo: true when it was still waiting (nothing was sent). */
  function cancel(id) {
    const t = pending.get(id);
    if (t === undefined) return false;
    clearTimer(t);
    pending.delete(id);
    return true;
  }

  return { schedule, cancel, isPending: (id) => pending.has(id), ms };
}
