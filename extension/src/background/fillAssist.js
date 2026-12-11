// One sealed AI pass per page (071 C), the background's side: the rows a fill
// left → the sealed packet (classify/aiPacket.js) → the app's
// `POST /v1/answers/fill-assist` → what is kept of the reply, by the field's
// own reference. PURE (no chrome.*: the request, the switch and the store
// are handed in): unit-tested in test/fill-assist-071c.spec.js.
//
// - Smart boost off ⇒ no request at all; nothing to ask ⇒ no request.
// - One request a call, at most 13 s (the app stops its model at 10 s): past
//   that the request is aborted and the answer is "timeout". A failure, a
//   cap or "off" is an answer with a reason, never a throw: the leftovers
//   stay cards.
// - The map from the packet's local ids to the fields and to OUR labels
//   stays here; only the packet leaves.
// - What the AI saw (the questions and choices sent, the résumé's name, where
//   the posting came from, the exact text sent) is kept for the tab
//   (`je_ai_seen:<tabId>`) for the panel's "What the AI saw".

import { buildPacket, readReply } from "../autofill/classify/aiPacket.js";

export const DEADLINE_MS = 13_000;
export const SEEN_PREFIX = "je_ai_seen:";
export const seenKey = (tabId) => `${SEEN_PREFIX}${tabId}`;
const TIMED_OUT = Symbol("timed out");

/**
 * @param {{post: (packet: object, signal: AbortSignal) => Promise<object|null>,
 *          isOn?: () => Promise<boolean>,
 *          store?: {set: (key: string, value: object) => Promise<void>|void, remove: (key: string) => Promise<void>|void, clear?: () => Promise<void>|void},
 *          now?: () => number, deadlineMs?: number}} deps
 *   post: the app's answer; null (or a throw) when the request didn't get
 *   through — offline, the app asleep, a server error.
 */
export function createFillAssist({ post, isOn = async () => true, store = null, now = () => Date.now(), deadlineMs = DEADLINE_MS }) {
  /**
   * @param {number} tabId
   * @param {Array<{ref: string, question: string, kind: string, options?: string[], max_len?: number}>} rows
   * @param {{ats?: string, resume_id?: string|null, saved_job_id?: string|null, posting_text?: string|null}} [about]
   * @returns {Promise<{asked: number, reason: string|null, answers: Record<string, object>, skipped: Record<string, string>}>}
   */
  async function assist(tabId, rows, about = {}) {
    const none = (reason, asked = 0) => ({ asked, reason, answers: {}, skipped: {} });
    try {
      if (!(await isOn())) return none("off");
      const { packet, map } = buildPacket(rows, about);
      if (!packet.questions.length) return none(null);
      const abort = new AbortController();
      let timer;
      const late = new Promise((resolve) => {
        timer = setTimeout(() => {
          abort.abort();
          resolve(TIMED_OUT);
        }, deadlineMs);
      });
      const reply = await Promise.race([Promise.resolve().then(() => post(packet, abort.signal)).catch(() => null), late]).finally(() => clearTimeout(timer));
      if (reply === TIMED_OUT) return none("timeout", packet.questions.length);
      const read = readReply(reply, map);
      if (reply?.seen && store) {
        await Promise.resolve(
          store.set(seenKey(tabId), {
            at: now(),
            questions: packet.questions.map((q) => ({ text: q.text, options: q.options.map((o) => o.label) })),
            resume: reply.seen.resume ?? null,
            posting: reply.seen.posting ?? { source: "none", title: null },
            prompt: String(reply.seen.prompt ?? ""),
            tokens_est: Number(reply.seen.tokens_est) || 0,
          }),
        ).catch(() => {});
      }
      return { asked: packet.questions.length, ...read };
    } catch {
      return none("unavailable");
    }
  }

  return {
    assist,
    /** A tab closed: what the AI saw there goes. null: every tab's (signed out, another account). */
    forget: (tabId) => Promise.resolve(tabId == null ? store?.clear?.() : store?.remove(seenKey(tabId))).catch(() => {}),
  };
}
