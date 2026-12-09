// A quick card's hint from a matched earlier question (spec 060 B). PURE:
// unit-tested in test/quick-cards-060b.spec.js.
//
// The app's AI only says "this new question asks what that earlier question
// of yours did" — it never sees an answer and never picks a value. What goes
// on the card is decided HERE, on the user's own computer, from their own
// copy of their answers:
// - the match is dropped when the two wordings disagree on what they are
//   about: a number, a country, a "not" (`pivotConflict`), or one word apart
//   on the subject ("forklift certificate" / "driving licence", "Python" /
//   "Java": `subjectSwap`), or an opposite by its prefix ("able" / "unable");
// - the earlier answer is never a personal one, a secret, one company's or
//   an essay (the app never lists those either);
// - a question with choices: the strict mapper (optionMatch.js) picks the
//   one choice that means the kept answer, or none — then the card only
//   says what was answered before and the user taps;
// - a box you type in: the kept answer, word for word.
// `sure` (may be part of "Use all") is never the AI's word: both wordings
// say the same words, nothing clashes, and the answer is a strict match (a
// choice) or the kept answer itself (typed).
import { isOwnKey, normalizeQuestion, pivotConflict, sameWords, saysMore, subjectSwap } from "./answers.js";
import { mapKeptAnswer } from "./optionMatch.js";
import { secretAnswer } from "./secrets.js";

const ANSWER_MAX = 300;
const words = (key) => String(key || "").split(" ").filter(Boolean);

// One wording says a word and the other its opposite by a prefix ("able" /
// "unable", "eligible" / "ineligible", "smoker" / "non smoker"): opposite
// questions, never one's answer for the other.
const NEGATING = /^(un|in|im|non|dis)(?=[a-z]{3,})/;
function negated(aWords, bWords) {
  const flips = (from, to) => from.some((w) => NEGATING.test(w) && !to.includes(w) && to.includes(w.replace(NEGATING, "")));
  const lone = (from, to) => from.includes("non") !== to.includes("non");
  return flips(aWords, bWords) || flips(bWords, aWords) || lone(aWords, bWords);
}

/** May this kept answer be shown as a suggestion's hint at all? */
export function hintable(kept) {
  const key = String(kept?.question_key ?? "");
  const answer = String(kept?.answer ?? "").trim();
  if (!key || !answer || answer.length > ANSWER_MAX) return false;
  // A personal answer, a kind of box, one company's or an essay: never (the rules place the first two themselves).
  if (isOwnKey(key) || key.startsWith("@") || key.includes("|")) return false;
  return !secretAnswer(kept);
}

/**
 * How two wordings of a question stand: null when they clash (never the
 * same question), else `{same}` — true when they say the same words,
 * filler and endings aside.
 */
export function wordingMatch(pageQuestion, keptKey) {
  const q = words(normalizeQuestion(pageQuestion));
  const k = words(keptKey);
  if (!q.length || !k.length) return null;
  if (pivotConflict(q, k) || subjectSwap(q, k) || negated(q, k)) return null;
  return { same: sameWords(q, k) || (!saysMore(q, k) && !saysMore(k, q)) };
}

/**
 * The hint for a page question matched to one of the user's kept answers,
 * or null: no suggestion at all.
 * @param {{question: string, options?: string[]}} page  the box's question and its choices ([] = a box you type in)
 * @param {{question_key: string, question_text?: string, answer: string, options?: string[]}} kept
 * @returns {{answer: string, pick: string|null, from_question: string, sure: boolean} | null}
 *   `pick`: the choice to mark (or the text to offer); null = say the answer only, the user taps
 */
export function hintFromKept(page, kept) {
  if (!hintable(kept)) return null;
  const match = wordingMatch(page?.question, kept.question_key);
  if (!match) return null;
  const answer = String(kept.answer).trim();
  const options = (page?.options || []).map((o) => String(o ?? "").trim()).filter(Boolean);
  const pick = options.length ? mapKeptAnswer({ answer, options: kept.options || [], question: kept.question_text || "" }, { options, question: page.question, kind: "" })?.label ?? null : answer;
  return { answer, pick, from_question: String(kept.question_text || kept.question_key).slice(0, 200), sure: match.same && pick !== null };
}

/**
 * The hints for the app's matches, by box id.
 * @param {Array<{id: string, question: string, options?: string[]}>} questions  as asked
 * @param {Record<string, {from_ref: string}>} matches  box id → the earlier question's key
 * @param {object[]} answers  the user's kept answers (their own copy)
 */
export function hintsFor(questions, matches, answers) {
  const out = {};
  for (const q of questions || []) {
    const ref = matches?.[q.id]?.from_ref;
    const kept = ref ? (answers || []).find((a) => a.question_key === ref) : null;
    const hint = kept ? hintFromKept(q, kept) : null;
    if (hint) out[q.id] = hint;
  }
  return out;
}
