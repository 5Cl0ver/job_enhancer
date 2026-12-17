// Answer once (spec 086 A), the background's side: the page's open boxes →
// the app's `POST /v1/answers/answer-once` → each box's decision, by its
// own id. PURE (no chrome.*: the request is handed in): unit-tested in
// test/answer-once-086a.spec.js.
//
// - One request a page, at most 5 s (the app gives its AI 4 s): past that
//   the request is aborted and every box goes on to the sealed AI pass
//   (fill_assist) as before. A failure or "off" is an answer, never a throw.
// - A user with no past questions (the app said `past: 0` in the last few
//   minutes) is not asked at all: every box goes straight to fill_assist.
// - A box the app answered `fill` or `card` is NEVER sent to fill_assist
//   (the user's own answer beats an AI guess; no box is in two AI packets).

export const DEADLINE_MS = 5_000;
/** How long "no past questions" is believed before asking again. */
export const NO_PAST_MS = 5 * 60_000;
const TIMED_OUT = Symbol("timed out");

/**
 * @param {{post: (body: object, signal: AbortSignal) => Promise<object|null>, now?: () => number, deadlineMs?: number}} deps
 */
export function createAnswerOnce({ post, now = () => Date.now(), deadlineMs = DEADLINE_MS }) {
  let noPastUntil = 0;

  /**
   * @param {Array<{id: string, question: string, kind: string, options?: string[]}>} rows
   * @param {{saved_job_id?: string|null, company?: string|null}} [about]
   * @returns {Promise<{on: boolean, reason: string|null, decisions: Record<string, object>, past: number|null}>}
   */
  async function ask(rows, about = {}) {
    const none = (reason, on = false) => ({ on, reason, decisions: {}, past: null });
    try {
      const boxes = (rows || []).filter((r) => r && r.id && r.question).slice(0, 50);
      if (!boxes.length) return none(null);
      if (now() < noPastUntil) return none("no_past");
      const abort = new AbortController();
      let timer;
      const late = new Promise((resolve) => {
        timer = setTimeout(() => {
          abort.abort();
          resolve(TIMED_OUT);
        }, deadlineMs);
      });
      const body = {
        boxes: boxes.map((b) => ({ id: String(b.id), question: String(b.question), kind: String(b.kind || "text"), options: (b.options || []).map(String) })),
        ...(about.saved_job_id ? { saved_job_id: String(about.saved_job_id) } : {}),
        ...(about.company ? { company: String(about.company).slice(0, 255) } : {}),
      };
      const reply = await Promise.race([Promise.resolve().then(() => post(body, abort.signal)).catch(() => null), late]).finally(() => clearTimeout(timer));
      if (reply === TIMED_OUT) return none("timeout");
      if (!reply || typeof reply !== "object") return none("unavailable");
      if (!reply.on) return none("off");
      if (reply.past === 0) noPastUntil = now() + NO_PAST_MS;
      const asked = new Set(boxes.map((b) => String(b.id)));
      const decisions = {};
      for (const d of Array.isArray(reply.boxes) ? reply.boxes : []) {
        // Only a box that was asked about, and only its own answer.
        if (!d || !asked.has(String(d.box)) || decisions[d.box]) continue;
        if (d.decision !== "fill" && d.decision !== "card") continue;
        decisions[String(d.box)] = d;
      }
      return { on: true, reason: null, decisions, past: Number.isInteger(reply.past) ? reply.past : null };
    } catch {
      return none("unavailable");
    }
  }

  return {
    ask,
    /** Something was learned (a page's answers saved) or the account changed: ask again next time. */
    forget: () => {
      noPastUntil = 0;
    },
  };
}
