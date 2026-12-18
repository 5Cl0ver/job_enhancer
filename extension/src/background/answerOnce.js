// Answer once (spec 086 A, made safe by 087 PR 1), the background's side: the
// page's open boxes → the app's two calls → each box's decision, by its own
// id. PURE (no chrome.*: the requests are handed in): unit-tested in
// test/answer-once-086a.spec.js and test/answer-once-two-phase-087.spec.js.
//
// - Phase 1, `ask` → `POST /v1/answers/answer-once`: the rules only (no AI),
//   at most 5 s. Past that the request is aborted and every box goes on as
//   before. A failure or "off" is an answer, never a throw. The reply's `ai`
//   says whether phase 2 may add cards ("later").
// - Phase 2, `askAi` → `POST /v1/answers/answer-once/ai`: the AI's cards,
//   at most 10 s (the app gives the page's AI 8 s). Only cards come back
//   from here: the AI never fills (087 FR-14), so a "fill" in this reply is
//   dropped.
// - A user with no past questions (the app said `past: 0` in the last few
//   minutes) is not asked at all.
// - A box the app answered `fill` or `card` in phase 1 is NEVER sent to
//   fill_assist (the user's own answer beats an AI guess).

export const DEADLINE_MS = 5_000;
export const AI_DEADLINE_MS = 10_000;
/** How long "no past questions" is believed before asking again. */
export const NO_PAST_MS = 5 * 60_000;
const TIMED_OUT = Symbol("timed out");

/**
 * @param {{
 *   post: (body: object, signal: AbortSignal) => Promise<object|null>,
 *   postAi?: (body: object, signal: AbortSignal) => Promise<object|null>,
 *   now?: () => number, deadlineMs?: number, aiDeadlineMs?: number,
 * }} deps
 */
export function createAnswerOnce({ post, postAi = null, now = () => Date.now(), deadlineMs = DEADLINE_MS, aiDeadlineMs = AI_DEADLINE_MS }) {
  let noPastUntil = 0;

  async function call(send, rows, about, ms, keep) {
    const none = (reason, on = false) => ({ on, reason, decisions: {}, past: null, ai: "off" });
    try {
      const boxes = (rows || []).filter((r) => r && r.id && r.question).slice(0, 50);
      if (!boxes.length) return none(null);
      if (now() < noPastUntil) return none("no_past");
      if (typeof send !== "function") return none("unavailable");
      const abort = new AbortController();
      let timer;
      const late = new Promise((resolve) => {
        timer = setTimeout(() => {
          abort.abort();
          resolve(TIMED_OUT);
        }, ms);
      });
      const body = {
        boxes: boxes.map((b) => ({ id: String(b.id), question: String(b.question), kind: String(b.kind || "text"), options: (b.options || []).map(String), ...(b.ctx && typeof b.ctx === "object" ? { ctx: b.ctx } : {}) })),
        ...(about.saved_job_id ? { saved_job_id: String(about.saved_job_id) } : {}),
        ...(about.company ? { company: String(about.company).slice(0, 255) } : {}),
      };
      const reply = await Promise.race([Promise.resolve().then(() => send(body, abort.signal)).catch(() => null), late]).finally(() => clearTimeout(timer));
      if (reply === TIMED_OUT) return none("timeout");
      if (!reply || typeof reply !== "object") return none("unavailable");
      if (!reply.on) return none("off");
      if (reply.past === 0) noPastUntil = now() + NO_PAST_MS;
      const asked = new Set(boxes.map((b) => String(b.id)));
      const decisions = {};
      for (const d of Array.isArray(reply.boxes) ? reply.boxes : []) {
        // Only a box that was asked about, and only its own answer.
        if (!d || !asked.has(String(d.box)) || decisions[d.box]) continue;
        if (!keep.has(d.decision)) continue;
        decisions[String(d.box)] = d;
      }
      return { on: true, reason: null, decisions, past: Number.isInteger(reply.past) ? reply.past : null, ai: typeof reply.ai === "string" ? reply.ai : "off" };
    } catch {
      return none("unavailable");
    }
  }

  const PHASE_ONE = new Set(["fill", "card"]);
  const CARDS_ONLY = new Set(["card"]);

  return {
    /**
     * Phase 1: the rules' decisions, fast.
     * @param {Array<{id: string, question: string, kind: string, options?: string[]}>} rows
     * @param {{saved_job_id?: string|null, company?: string|null}} [about]
     * @returns {Promise<{on: boolean, reason: string|null, decisions: Record<string, object>, past: number|null, ai: string}>}
     */
    ask: (rows, about = {}) => call(post, rows, about, deadlineMs, PHASE_ONE),
    /** Phase 2: the AI's cards (never a fill), later. Same shape as `ask`. */
    askAi: (rows, about = {}) => call(postAi, rows, about, aiDeadlineMs, CARDS_ONLY),
    /** Something was learned (a page's answers saved) or the account changed: ask again next time. */
    forget: () => {
      noPastUntil = 0;
    },
  };
}
