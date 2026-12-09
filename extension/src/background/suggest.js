// Quick-card suggestions (spec 060 B): the questions a fill left for the
// user → the app's `POST /v1/answers/suggest`, which answers only from the
// user's own kept answers. PURE (no chrome.*; the fetch, the switch and the
// clock are handed in): unit-tested in test/quick-cards-060b.spec.js.
//
// Rules kept here, whatever the panel sends:
// - a personal question is never sent: only one the page reader marked
//   `personal: false`, and never one whose words or choices look personal
//   (`looksPersonal`, the same words as the app's own guard);
// - Smart boost off ⇒ no request at all;
// - one request for a step: asks made close together are sent once
//   (debounce), and a question asked before on this tab is never asked again
//   (answered or not) — answering a card never causes a new request;
// - a failure, a cap or "off" is silence: no suggestions, never an error.
// A suggestion is only ever shown on a card. Nothing here writes to a page.

export const SUGGEST_MAX = 20;
export const OPTIONS_MAX = 40;
export const OPTION_CHARS = 120;
export const QUESTION_CHARS = 500;
export const DEBOUNCE_MS = 400;
// Questions remembered for one tab (asked once each).
const HELD_MAX = 300;

// Words that make a question personal, by themselves: self-identification,
// legal facts, health, pay, an agreement, a code, a signature, an ID number.
const PERSONAL =
  /veteran|military|armed forces|disab(led|ilit)|handicap|gender|\bsex\b|\brace\b|racial|ethnic|hispanic|latin[ox]|pronouns?|orientation|transgender|marital|religio|pregnan|birth|\bage\b|\b(18|21)\b|citizen|visa\b|sponsor|immigration|authori[sz]|legally|right to work|eligib\w* to work|work permit|clearance|criminal|convict|felon|misdemeanou?r|arrest|offen[cs]e|drug|background check|salary|compensation|\bpay\b|\bwages?\b|\brate\b|\bearn|\bbonus\b|\$\s?\d|password|passcode|\bpin\b|\bcode\b|\botp\b|\bssn\b|social security|passport|licen[cs]e (number|no)|\b(id|identification|account|routing|tax|employee|badge)\s*(number|no\.?|#)|bank|card number|signature|\bsign(ed|ing)?\b|initials|\bi (agree|accept|consent|certify|acknowledge|attest|authori[sz]e|understand|have read)|terms|consent|accommodat|medical|health|diagnos|injur/i;
const PERSONAL_CHOICES = /\b(male|female|non-?binary|transgender|man|woman|hispanic|latin[ox]|white|black|asian|veteran|disabled|disabilit\w*)\b|\b(decline|prefer not|do not wish|don'?t wish|choose not) to\b|\$/i;

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** Do a question's words (or its choices) look personal? When unsure: yes. */
export function looksPersonal(question, options = []) {
  const q = clean(question);
  if (!q || /^\W*date\W*$/i.test(q)) return true;
  if (PERSONAL.test(q)) return true;
  const listed = (options || []).map(clean).join(" / ");
  return !!listed && (PERSONAL.test(listed) || PERSONAL_CHOICES.test(listed));
}

/** A question's own key: its words and its choices (never the box's id). */
export const questionKey = (q) => `${clean(q.question).toLowerCase()}|${(q.options || []).map((o) => clean(o).toLowerCase()).join("¦")}`;

/**
 * The questions that may be sent, as the app takes them. Dropped: one not
 * marked `personal: false`, one that looks personal, one with a choice too
 * long to send whole (an answer must be a choice exactly), anything past
 * SUGGEST_MAX. The same question twice is sent once.
 * @param {Array<{id: string, question: string, options?: string[], widget?: string, personal?: boolean}>} questions
 */
export function askable(questions) {
  const out = [];
  const seen = new Set();
  for (const raw of questions || []) {
    if (!raw || raw.personal !== false || !raw.id) continue;
    const question = clean(raw.question);
    const options = [...new Set((raw.options || []).map(clean).filter(Boolean))];
    if (!question || question.length > QUESTION_CHARS || options.length > OPTIONS_MAX || options.some((o) => o.length > OPTION_CHARS)) continue;
    if (looksPersonal(question, options)) continue;
    const q = { id: String(raw.id).slice(0, 64), question, options, widget: clean(raw.widget).slice(0, 20) };
    const key = questionKey(q);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(q);
    if (out.length >= SUGGEST_MAX) break;
  }
  return out;
}

/** One suggestion as the panel takes it, or null when it isn't one. */
function cleanSuggestion(s, q) {
  const answer = clean(s?.answer);
  if (!answer || answer.length > QUESTION_CHARS) return null;
  // A question with choices: only one of its choices, as written (the app checks too).
  if (q.options.length && !q.options.includes(answer)) return null;
  return {
    answer,
    from_question: clean(s.from_question).slice(0, 200),
    from_answer: clean(s.from_answer).slice(0, 200),
    source: s.source === "profile" ? "profile" : "answer",
    confidence: s.confidence === "high" ? "high" : "medium",
  };
}

/**
 * @param {{isOn: () => Promise<boolean>,
 *          post: (body: object) => Promise<{available?: boolean, reason?: string, suggestions?: object[]} | null>,
 *          wait?: (ms: number) => Promise<void>, debounceMs?: number}} deps
 */
export function createSuggester({ isOn, post, wait = (ms) => new Promise((r) => setTimeout(r, ms)), debounceMs = DEBOUNCE_MS }) {
  /** tabId → {held: Map<questionKey, suggestion|null>, turn: number, sending: Promise|null} */
  const tabs = new Map();
  const tabOf = (tabId) => {
    if (!tabs.has(tabId)) tabs.set(tabId, { held: new Map(), turn: 0, sending: null });
    return tabs.get(tabId);
  };

  /**
   * Suggestions for these questions: `{on, suggestions: {[id]: suggestion}}`.
   * Never throws. `on: false` when Smart boost is off (nothing was sent).
   */
  async function ask(tabId, questions, host = "") {
    try {
      if (!(await isOn())) return { on: false, suggestions: {} };
      const list = askable(questions);
      const tab = tabOf(tabId);
      const answerFor = () => {
        const suggestions = {};
        for (const q of list) {
          const s = tab.held.get(questionKey(q));
          if (s) suggestions[q.id] = s;
        }
        return { on: true, suggestions };
      };
      if (!list.some((q) => !tab.held.has(questionKey(q)))) return answerFor();
      // Asks made close together are sent once: only the latest goes on.
      const turn = ++tab.turn;
      await wait(debounceMs);
      if (turn !== tab.turn) return answerFor();
      // One request at a time for a tab: what it brings back may answer this ask.
      while (tab.sending) await tab.sending.catch(() => {});
      const fresh = list.filter((q) => !tab.held.has(questionKey(q)));
      if (!fresh.length) return answerFor();
      // Asked once, whatever comes back (a failure too: silence, never a retry storm).
      for (const q of fresh) tab.held.set(questionKey(q), null);
      while (tab.held.size > HELD_MAX) tab.held.delete(tab.held.keys().next().value);
      tab.sending = (async () => {
        const body = await post({ ...(host ? { host: String(host).slice(0, 255) } : {}), questions: fresh }).catch(() => null);
        if (body?.available === false && body.reason === "off") return false;
        const byId = new Map(fresh.map((q) => [q.id, q]));
        for (const s of Array.isArray(body?.suggestions) ? body.suggestions : []) {
          const q = byId.get(String(s?.id ?? ""));
          const kept = q ? cleanSuggestion(s, q) : null;
          if (kept) tab.held.set(questionKey(q), kept);
        }
        return true;
      })();
      const on = await tab.sending.finally(() => {
        tab.sending = null;
      });
      return on ? answerFor() : { on: false, suggestions: {} };
    } catch {
      return { on: true, suggestions: {} };
    }
  }

  return {
    ask,
    /** A tab closed, or another account: nothing of it is kept. */
    forget: (tabId) => (tabId == null ? tabs.clear() : tabs.delete(tabId)),
  };
}
