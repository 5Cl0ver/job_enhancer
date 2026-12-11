// Quick-card suggestions (spec 060 B): the questions a fill left for the
// user → the app's `POST /v1/answers/suggest`, which only says which of the
// user's EARLIER QUESTIONS asks the same thing. No answer is sent and none
// comes back: the hint is built here from the user's own copy
// (autofill/classify/suggestHint.js). PURE (no chrome.*; the fetch, the
// switch and the wait are handed in): unit-tested in
// test/quick-cards-060b.spec.js.
//
// Rules kept here, whatever the panel sends:
// - a personal question is never sent: only one the page reader marked
//   `personal: false`, and never one whose words or choices look personal
//   (`looksPersonal`, the same words as the app's own guard);
// - Smart boost off ⇒ no request at all;
// - asks made close together are sent once (debounce); a question asked
//   before on this tab is never asked again, answered or not — answering a
//   card never causes a new request; at most 20 questions a request, the
//   first 20 not asked yet;
// - a failure, a cap or "off" is silence: no suggestions, never an error. A
//   request that didn't get through (offline, the app asleep) is tried once
//   more, with the next step's questions; a cap or "off" never is.
// A suggestion is only ever shown on a card. Nothing here writes to a page.

export const SUGGEST_MAX = 20;
export const OPTIONS_MAX = 40;
export const OPTION_CHARS = 120;
export const QUESTION_CHARS = 500;
export const DEBOUNCE_MS = 400;
// Questions remembered for one tab (asked once each).
const HELD_MAX = 300;

// Words that make a question personal, by themselves (the app's `_NEVER`,
// backend/app/services/answer_suggest.py — kept in step): self-identification,
// family, faith, age, legal standing, health, pay, secrets, IDs, signatures,
// agreements. Wide on purpose: a question held back only costs a suggestion.
const PERSONAL = new RegExp(
  [
    "veteran|military|armed forces|\\bserv(e|ed|ing|ice member)\\b|uniformed|\\barmy\\b|\\bnavy\\b|air force|marines?\\b|coast guard|national guard",
    "disab(led|ilit)|handicap|gender|\\bsex\\b|sexual|orientation|lgbt|transgender|pronoun|\\bidentify\\b|self[- ]?identif|\\brace\\b|racial|ethnic|caucasian|african|\\bnative\\b|indigenous|colou?r\\b|hispanic|latin[oax]|\\basian\\b|\\bwhite\\b|\\bblack\\b",
    "marital|married|\\bsingle\\b|spouse|children|\\bkids?\\b|dependents?|pregnan|faith|religio|\\bunion\\b|\\bborn\\b|birth|\\bage\\b|\\bold\\b|\\b(18|21)\\b|\\bminor\\b",
    "citizen|nationalit|resident|residency|green card|visa\\b|sponsor|immigra|authori[sz]|legally|right to work|eligib|work permit|clearance|criminal|convict|guilty|felon|misdemeanou?r|arrest|offen[cs]e|incarcerat|probation|parole|\\bcourt\\b|background check",
    "medical|health|vaccin|immuni[sz]|smok|tobacco|\\bdrugs?\\b|alcohol|accommodat|injur|illness|impairment|limitations?|restrictions?|conditions?\\b|medication|surger|doctor|physician|diagnos|therap|allerg|respirator",
    "salary|\\bpay\\b|\\bpaid\\b|compensation|remuneration|income|\\bctc\\b|looking to make|\\bearn|\\boffers?\\b|\\brate\\b|\\bwages?\\b|\\bbonus\\b|\\bequity\\b|\\bbase\\b|\\bpackage\\b|total comp|\\bote\\b|\\$",
    "\\bsocial\\b|\\bssn\\b|passport|licen[cs]e (number|no)|\\bnumber\\b|\\b(id|identification)\\b|\\baccount\\b|\\bbank\\b|routing|\\btax\\b|\\bcard\\b|password|passcode|\\bpin\\b|\\bcode\\b|\\botp\\b|signature|\\bsign(ed|ing)?\\b|\\binitials?\\b|today'?s date|current date|date (signed|of sign)|^\\W*date\\W*$",
    "\\bi (agree|accept|consent|certify|acknowledge|attest|understand|have read)\\b|\\bterms\\b|\\bconsent\\b|\\breferences?\\b|terminat|\\bfired\\b|\\bdismissed\\b",
    // 071 C review: pay asked without the word, legal standing by its
    // letters, contact permissions, age in words, family at work.
    "\\brange\\b|expectation|\\bhourly\\b|\\bannual|\\bfigure\\b|minimum acceptable|\\bh-?1b\\b|\\bopt\\b|\\bcpt\\b|\\bitar\\b|\\bu\\.?s\\.? person|\\bnational\\b|\\bcharges\\b|essential functions|\\btext you\\b|\\bsms\\b|\\bpermit us\\b|\\ballow us\\b|\\bcontact your\\b|\\beighteen\\b|\\brelatives?\\b|\\brelated to (any|an?|one of)\\b|\\bscreen(ing)?\\b|\\braces\\b",
  ].join("|"),
  "i",
);
const PERSONAL_CHOICES = /\b(male|female|non-?binary|man|woman)\b|\b(decline|prefer not|do not wish|don'?t wish|choose not) to\b/i;

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// The SHAPE of a list of choices, whatever its words (071 C review; the
// app's `private_choices`, kept in step): money or pay bands ("$40k",
// "50k - 70k", "60,000-80,000", a number of 1000 or more that isn't a year),
// a set of genders or pronouns ("M / F / X", "He/him"), a set of races,
// veteran or disability statuses, titles ("Mr / Ms / Mx"). ANY one such
// choice makes the question private (plain Yes and No never do); single
// letters (M / F / X) count as a set of two.
const MONEY = /[$€£¥]|\b\d+(\.\d+)?\s?k\b|\b\d{1,3}(,\d{3})+\b|\b\d{1,3}(\.\d{3})+\b|\b\d{5,}\b|\b(eur|gbp|usd|cad|aud|chf|jpy|inr|nzd|sek|nok|dkk)\b/i;
const PRONOUN = "(he|she|they|ze|xe|ey|it|him|her|them|hir|zir|xem|em|his|hers|theirs)";
// Two pronoun words joined by "/": "she/they", "xe/xem", "he / him".
const PRONOUNS = new RegExp(`\\b${PRONOUN}\\s*/\\s*${PRONOUN}\\b`, "i");
const STATUS = /\b(asian|white|black|hispanic|latin[oax]|caucasian|races?|ethnic\w*|pacific islander|alaska native|american indian|two or more|veterans?|disabilit\w*|disabled|protected)\b/i;
const GENDERS = new Set(["male", "female", "man", "woman", "men", "women", "non-binary", "nonbinary", "transgender", "intersex", "genderqueer", "agender"]);
const GENDER_LETTERS = new Set(["m", "f", "x"]);
const HONORIFICS = new Set(["mr", "ms", "mrs", "mx", "miss"]);
const YES_NO = new Set(["yes", "no"]);
const low = (l) => l.toLowerCase().replace(/[ .]+$/, "");

/** Money, or a number that looks like pay ("$", "50k", "60,000", "90.000", a currency code, 1000+ that isn't a year). */
export function payLike(text) {
  const t = String(text ?? "");
  if (MONEY.test(t)) return true;
  return (t.match(/\b\d{4}\b/g) || []).some((n) => Number(n) < 1900 || Number(n) > 2099);
}

/** A pronoun pair ("she/her"), or a pronoun as the whole answer. */
export function pronounLike(text) {
  const t = String(text ?? "");
  return PRONOUNS.test(t) || ["he", "him", "his", "she", "her", "hers", "they", "them", "theirs"].includes(t.trim().replace(/[ .]+$/, "").toLowerCase());
}

/** One choice that, by itself, says the question is personal. */
function sensitiveOption(l) {
  return payLike(l) || PRONOUNS.test(l) || STATUS.test(l) || GENDERS.has(low(l)) || HONORIFICS.has(low(l));
}

/** Do the choices themselves say the question is about pay, gender, pronouns, a title, race, a veteran or disability status? */
export function privateChoices(options = []) {
  const labels = (options || []).map(clean).filter(Boolean);
  if (labels.some((l) => !YES_NO.has(low(l)) && sensitiveOption(l))) return true;
  return labels.filter((l) => GENDER_LETTERS.has(low(l))).length >= 2;
}

/** Do a question's words (or its choices) look personal? When unsure: yes. */
export function looksPersonal(question, options = []) {
  const q = clean(question);
  if (!q || PERSONAL.test(q)) return true;
  const listed = (options || []).map(clean).join(" / ");
  return !!listed && (PERSONAL.test(listed) || PERSONAL_CHOICES.test(listed) || privateChoices(options));
}

/** A question's own key: its words and its choices (never the box's id). */
export const questionKey = (q) => `${clean(q.question).toLowerCase()}|${(q.options || []).map((o) => clean(o).toLowerCase()).join("¦")}`;

/**
 * The questions that may be sent, in the page's order. Dropped: one not
 * marked `personal: false`, one that looks personal, one too long. The same
 * question twice is listed once. (Its choices are kept for the hint and for
 * the app's own personal-question check; the app never passes them on.)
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
  }
  return out;
}

/** One match as it is kept: the earlier question's key and wording, or null. */
function cleanMatch(s) {
  const from_ref = String(s?.from_ref ?? "").slice(0, 255);
  return from_ref ? { from_ref, from_question: clean(s.from_question).slice(0, 200) } : null;
}

// Asked, and the request didn't get through: may go once more, with new questions.
const AGAIN = Symbol("again");

/**
 * @param {{isOn: () => Promise<boolean>,
 *          post: (body: object) => Promise<{available?: boolean, reason?: string, suggestions?: object[]} | null>,
 *          wait?: (ms: number) => Promise<void>, debounceMs?: number}} deps
 *   post: the app's answer; null (or a throw) when the request didn't get
 *   through — offline, the app asleep, a server error.
 */
export function createSuggester({ isOn, post, wait = (ms) => new Promise((r) => setTimeout(r, ms)), debounceMs = DEBOUNCE_MS }) {
  /** tabId → {held: Map<questionKey, match | null | AGAIN>, turn: number, sending: Promise|null} */
  const tabs = new Map();
  const tabOf = (tabId) => {
    if (!tabs.has(tabId)) tabs.set(tabId, { held: new Map(), turn: 0, sending: null });
    return tabs.get(tabId);
  };

  /**
   * The app's matches for these questions:
   * `{on, asked: question[], matches: {[id]: {from_ref, from_question}}}`.
   * Never throws. `on: false` when Smart boost is off (nothing was sent).
   */
  async function ask(tabId, questions, host = "") {
    const list = askable(questions);
    try {
      if (!(await isOn())) return { on: false, asked: list, matches: {} };
      const tab = tabOf(tabId);
      const answerFor = () => {
        const matches = {};
        for (const q of list) {
          const m = tab.held.get(questionKey(q));
          if (m && m !== AGAIN) matches[q.id] = m;
        }
        return { on: true, asked: list, matches };
      };
      const unasked = () => list.filter((q) => !tab.held.has(questionKey(q)));
      if (!unasked().length) return answerFor();
      // Asks made close together are sent once: only the latest goes on.
      const turn = ++tab.turn;
      await wait(debounceMs);
      if (turn !== tab.turn) return answerFor();
      // One request at a time for a tab: what it brings back may answer this ask.
      while (tab.sending) await tab.sending.catch(() => {});
      const fresh = unasked();
      if (!fresh.length) return answerFor();
      // The first 20 not asked yet; then, if there is room, the ones whose
      // request didn't get through last time (once more, never a third time).
      const again = list.filter((q) => tab.held.get(questionKey(q)) === AGAIN);
      const sending = [...fresh, ...again].slice(0, SUGGEST_MAX);
      const retried = new Set(again.map(questionKey));
      for (const q of sending) tab.held.set(questionKey(q), null);
      while (tab.held.size > HELD_MAX) tab.held.delete(tab.held.keys().next().value);
      tab.sending = (async () => {
        const body = await Promise.resolve()
          .then(() => post({ ...(host ? { host: String(host).slice(0, 255) } : {}), questions: sending }))
          .catch(() => null);
        if (!body || typeof body !== "object") {
          // Didn't get through: asked once more later — unless this was that time.
          for (const q of sending) if (!retried.has(questionKey(q))) tab.held.set(questionKey(q), AGAIN);
          return true;
        }
        if (body.available === false && body.reason === "off") {
          // The switch is off after all: nothing was asked.
          for (const q of sending) tab.held.delete(questionKey(q));
          return false;
        }
        const byId = new Map(sending.map((q) => [q.id, q]));
        for (const s of Array.isArray(body.suggestions) ? body.suggestions : []) {
          const q = byId.get(String(s?.id ?? ""));
          const kept = q ? cleanMatch(s) : null;
          if (kept) tab.held.set(questionKey(q), kept);
        }
        return true;
      })();
      const on = await tab.sending.finally(() => {
        tab.sending = null;
      });
      return on ? answerFor() : { on: false, asked: list, matches: {} };
    } catch {
      return { on: true, asked: list, matches: {} };
    }
  }

  return {
    ask,
    /** A tab closed, or another account: nothing of it is kept. */
    forget: (tabId) => (tabId == null ? tabs.clear() : tabs.delete(tabId)),
  };
}
