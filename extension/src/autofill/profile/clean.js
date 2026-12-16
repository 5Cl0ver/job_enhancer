// Spec 084 (FR-014): Job Catcher's copy of 083's question cleaner
// (backend/app/profile/clean.py), so the local match looks a box's question
// up in the match index under the same key the app stored it with.
// PURE (no chrome.*, no DOM): unit-tested in test/profile-clean.spec.js
// against the app's own vectors (backend/tests/data/clean_vectors.json).
//
// Two functions, as in Python:
// - `cleanQuestion(text)`: the store's key. Unicode-safe (083 D6): accents
//   folded, non-Latin letters kept, filler words gone, synonyms meet
//   ("How old are you?" and "What is your age?" both clean to "age"), and the
//   pivot words that change the meaning (not, never, now…) always kept.
// - `legacyKey(text)`: today's key, which is `normalizeQuestion` itself.
// (With the import attribute plain Node reads it too: npm run score:084.)
import WORDS from "../../../../backend/app/profile/synonyms_en.json" with { type: "json" };
import { cleanQuestion as questionText } from "../classify/question.js";
import { normalizeQuestion } from "../classify/answers.js";

// Python's `\w` and `\b` are Unicode-aware; JavaScript's are ASCII. These
// spell out the same letters, numbers and underscore.
const W = "[\\p{L}\\p{N}_]";
const NUMBERING = /^\s*(\p{Nd}+|[a-z])[).:-]\s+/u;
const REQUIRED = new RegExp(
  `\\(required\\)|\\(optional\\)|(?<!${W})required(?!${W})|(?<!${W})optional(?!${W})|\\*`,
  "gu",
);
const NOT_WORD = /[^\p{L}\p{N}\s]|_/gu;
const ENDINGS = ["ions", "ing", "ion", "ed", "es", "s"];
const ASCII = /^[\x00-\x7f]*$/;
const DIGITS = /^\p{Nd}+$/u;

const PIVOTS = new Set(WORDS.pivots || []);
const FILLER = new Set(WORDS.filler.filter((w) => !PIVOTS.has(w)));
// Multi-word first, as Python sorts them (a stable sort keeps the file order
// among equal lengths, as Python's does).
const SYNONYMS = Object.entries(WORDS.synonyms)
  .map(([k, v]) => [k.split(" "), v.split(" ")])
  .sort((a, b) => b[0].length - a[0].length);

// What str.casefold() does beyond toLowerCase() for the letters a form may
// hold (after NFKC, so ligatures are already split).
const CASEFOLD = { "ß": "ss", "ẞ": "ss", "ς": "σ", "ſ": "s" };

/** Python's `_fold`: NFKC, casefold, then the accents taken off. */
function fold(text) {
  let t = text.normalize("NFKC").toLowerCase();
  t = t.replace(/[ßẞςſ]/g, (c) => CASEFOLD[c]);
  return t.normalize("NFKD").replace(/\p{Mn}/gu, "");
}

function stem(word) {
  if ([...word].length <= 4 || DIGITS.test(word)) return word;
  if (!ASCII.test(word)) return word;
  for (const end of ENDINGS) {
    if (word.endsWith(end)) return word.slice(0, -end.length);
  }
  return word;
}

function synonyms(tokens) {
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    const hit = SYNONYMS.find(([key]) => key.every((w, j) => tokens[i + j] === w));
    if (hit) {
      out.push(...hit[1]);
      i += hit[0].length;
    } else {
      out.push(tokens[i]);
      i += 1;
    }
  }
  return out;
}

/**
 * A wording's key in the store: two wordings of one question meet.
 * @param {unknown} text
 * @returns {string}
 */
export function cleanQuestion(text) {
  let t = fold(questionText(text ? String(text) : "")); // Python: str(text or "")
  t = t.replace(NUMBERING, "");
  t = t.replace(REQUIRED, " ");
  t = t.replace(NOT_WORD, " ");
  let words = t.split(/\s+/u).filter((w) => w && !FILLER.has(w));
  words = synonyms(words).map(stem);
  return [...words.join(" ")].slice(0, 255).join("").trim();
}

/** The cleaned wording's tokens (Python's `matcher.tokens`). */
export function tokens(text) {
  const c = cleanQuestion(text);
  return c ? c.split(" ") : [];
}

/** Today's key for a question, exactly as Job Catcher has always made it. */
export function legacyKey(text) {
  return normalizeQuestion(text == null ? "" : text);
}
