// Matching questions to remembered answers, and answers to a field's options.
// PURE (no DOM, no chrome.*): unit-tested in test/fill-engine.spec.js.

import { cleanQuestion } from "./question.js";
import { degreeLevel } from "./degree.js";

/**
 * Normalize a question into a stable match key (case/punctuation-insensitive).
 * Its number ("4)") and a "Note: …" after it aren't part of it (spec 057):
 * "4) Can you lift 50 lbs?" is "Can you lift 50 lbs?" on any site.
 */
export function normalizeQuestion(text) {
  return cleanQuestion(text)
    .toLowerCase()
    .replace(/\(required\)|\(optional\)|required|optional/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 255);
}

// "Pivot" tokens that FLIP a question's meaning: two questions that overlap on
// every other word but disagree on one of these are different questions (in
// the US vs in Canada, 3 vs 5 years, "authorized" vs "NOT authorized").
const NEG_WORDS = new Set(["not", "never", "cannot", "without", "non", "no"]);
// Deliberately not bare "us"/"eu": they collide with the pronoun "us".
const COUNTRY_WORDS = new Set([
  "usa", "united", "states", "america", "american",
  "canada", "canadian", "uk", "britain", "british", "england",
  "europe", "european", "india", "indian", "australia", "australian",
  "germany", "german", "france", "french", "mexico", "mexican",
  "ireland", "irish", "china", "chinese", "japan", "japanese", "singapore",
]);

const subset = (words, set) => new Set(words.filter((t) => set.has(t)));
const nums = (words) => new Set(words.filter((t) => /^\d+$/.test(t)));
const differ = (a, b) => a.size !== b.size || [...a].some((x) => !b.has(x));

/** True when two token lists disagree on a meaning-flipping token. */
// Two-letter words that say nothing about which company or thing is meant.
const SHORT_COMMON = new Set(["a", "an", "to", "of", "in", "on", "at", "by", "or", "is", "be", "do", "if", "it", "me", "my", "we", "us", "as", "so", "no", "up", "am", "go", "id"]);
const shortNames = (words) => new Set(words.filter((t) => t.length === 2 && !SHORT_COMMON.has(t) && !/^\d+$/.test(t)));

export function pivotConflict(aWords, bWords) {
  if (differ(nums(aWords), nums(bWords))) return true;
  // "an EY alumni" is not "a GE alumni": short company names count.
  if (differ(shortNames(aWords), shortNames(bWords))) return true;
  if (differ(subset(aWords, COUNTRY_WORDS), subset(bWords, COUNTRY_WORDS))) return true;
  const aNeg = aWords.some((t) => NEG_WORDS.has(t));
  const bNeg = bWords.some((t) => NEG_WORDS.has(t));
  return aNeg !== bNeg;
}

function jaccard(aWords, bWords) {
  const a = new Set(aWords.filter((t) => t.length > 2));
  const b = new Set(bWords.filter((t) => t.length > 2));
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / new Set([...a, ...b]).size;
}

// Words that change how a question is put, not what it's about ("willing"
// ↔ "able", "currently" ↔ "presently").
const MANNER = new Set(["willing", "able", "open", "comfortable", "available", "prepared", "ready", "happy", "okay", "currently", "presently", "now", "still", "hold", "have", "possess", "any", "the", "your", "you", "are", "can", "could", "would", "will", "please", "position", "role", "job"]);

// Words that say nothing about what is asked.
const FILLER = new Set(["the", "you", "your", "are", "can", "could", "would", "will", "have", "has", "with", "for", "this", "that", "and", "any", "our", "did", "does", "how", "what", "which", "who", "when", "where", "please", "currently", "now"]);

/**
 * Do two wordings use the same words, filler and endings aside ("Which
 * shift do you prefer working?" / "Which shift do you prefer to work?")? Only
 * then may one's answer fill the other; otherwise it's offered.
 */
const stemOf = (t) => (t.length > 4 ? t.replace(/(ing|ed|es|s)$/, "") : t);
const wordSet = (w) => new Set(w.filter((t) => t.length > 2 && !FILLER.has(t)).map(stemOf));

export function sameWords(aWords, bWords) {
  const a = wordSet(aWords);
  const b = wordSet(bWords);
  return a.size === b.size && [...a].every((t) => b.has(t));
}

/**
 * Does the new question say something the remembered one didn't ("…lift
 * 30 lbs OVERHEAD", "…with TERRAFORM")? Then the remembered answer isn't
 * even offered for it (spec 057 J3 review).
 */
export function saysMore(newWords, oldWords) {
  const old = wordSet(oldWords);
  return [...wordSet(newWords)].some((t) => !old.has(t));
}

/**
 * Two questions that are one word apart, and that word is what they're about
 * ("experience with Kubernetes" ↔ "with Terraform", "night shifts" ↔
 * "weekend shifts", spec 057 J3): different questions, never one's answer
 * offered for the other.
 */
export function subjectSwap(aWords, bWords) {
  // "working" is "work", "shifts" is "shift".
  const stem = (t) => (t.length > 4 ? t.replace(/(ing|ed|es|s)$/, "") : t);
  const a = new Set(aWords.filter((t) => t.length > 2).map(stem));
  const b = new Set(bWords.filter((t) => t.length > 2).map(stem));
  const onlyA = [...a].filter((t) => !b.has(t) && !MANNER.has(t));
  const onlyB = [...b].filter((t) => !a.has(t) && !MANNER.has(t));
  return onlyA.length >= 1 && onlyB.length >= 1 && onlyA.length <= 2 && onlyB.length <= 2;
}

/**
 * A remembered answer for a question: the exact key wins; otherwise a close
 * rewording (word overlap ≥ 0.72) that doesn't disagree on a pivot token.
 * @param {string} questionKey  normalizeQuestion(question)
 * @param {Array<{question_key: string, answer: string}>} answers
 */
export function matchAnswer(questionKey, answers) {
  if (!questionKey || !answers?.length) return null;
  const exact = answers.find((a) => a.question_key === questionKey);
  if (exact) return exact;
  const qWords = questionKey.split(" ").filter(Boolean);
  if (qWords.filter((t) => t.length > 2).length < 2) return null;
  let best = null;
  let bestScore = 0;
  for (const a of answers) {
    const aWords = (a.question_key || "").split(" ").filter(Boolean);
    if (pivotConflict(qWords, aWords)) continue;
    const score = jaccard(qWords, aWords);
    if (score > bestScore) {
      bestScore = score;
      best = a;
    }
  }
  // A near wording fills only when it says the same words (spec 057 J3 review).
  return bestScore >= 0.72 && best && sameWords(qWords, (best.question_key || "").split(" ")) ? best : null;
}

/**
 * The closest remembered answer to a question by wording (spec 020), with
 * how close it is (0–1). No pivot conflicts, no other subject (spec 057 J3);
 * `answers` are plain-question ones.
 * @returns {{answer: object, score: number} | null}
 */
export function closestAnswer(questionKey, answers) {
  if (!questionKey || !answers?.length) return null;
  const qWords = questionKey.split(" ").filter(Boolean);
  if (qWords.filter((t) => t.length > 2).length < 2) return null;
  let best = null;
  let bestScore = 0;
  for (const a of answers) {
    const aWords = (a.question_key || "").split(" ").filter(Boolean);
    if (pivotConflict(qWords, aWords) || subjectSwap(qWords, aWords) || saysMore(qWords, aWords)) continue;
    const score = jaccard(qWords, aWords);
    if (score > bestScore) {
      bestScore = score;
      best = a;
    }
  }
  return best ? { answer: best, score: bestScore } : null;
}

const clean = (s) =>
  String(s ?? "")
    .toLowerCase()
    // "+ 1": a dialing code drawn in two pieces (Dayforce, spec 041) is "+1".
    .replace(/\+\s+(?=\d)/g, "+")
    .replace(/[^a-z0-9+ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const YES = /^(yes|y|true|i am|i do|i have|i will|i can|i agree|correct)\b/;
const NO = /^(no|n|false|i am not|i do not|i don t|i have not|i will not|i cannot|i can t)\b/;
// (SuccessFactors' "No Selection" is a placeholder, never a "No", spec 052.)
const PLACEHOLDER = /^(select|choose|please select|please choose|select one|choose one|select an option|select an answer|make a selection|none selected|no selection|)$/;
// Places named after a bigger one (spec 041 review).
const OTHER_PLACE = /\b(minor outlying|outlying islands|virgin islands)\b/;

// A Yes that says how: with or without help (an accommodation, a restriction).
const WITHOUT_HELP = /\bwithout (?:any )?(?:assistance|help|support|accommodations?|restrictions?)\b/i;
const WITH_HELP = /\bwith (?:some |an? )?(?:assistance|help|support|accommodations?|restrictions?)\b/i;

/** "without" / "with" / "": how a Yes is qualified ("Yes, with assistance"). */
export function qualifierOf(text) {
  const t = String(text ?? "");
  if (/\bwith or without\b/i.test(t)) return "";
  return WITHOUT_HELP.test(t) ? "without" : WITH_HELP.test(t) ? "with" : "";
}

/** "Yes" / "No" / null for an answer or option label. */
export function yesNo(text) {
  const t = clean(text);
  if (!t) return null;
  if (NO.test(t)) return "no";
  if (YES.test(t)) return "yes";
  return null;
}

/**
 * The option that means the same as `answer`, or null. Tried in order: exact,
 * the option's value, yes/no equivalents ("Yes, I am authorized…"), starts-with
 * either way (4+ characters), then shared words with no pivot disagreement.
 * `strict`: only an exact label or value — callers try every way of saying
 * an answer strictly before any looser match ("United States of America"
 * exactly, before "United States" as a prefix of "…Minor Outlying Islands").
 * @param {string} answer
 * @param {Array<{label: string, value?: string}>} options
 * @param {{strict?: boolean}} [opts]
 * @returns {number} the index, or -1
 */
export function matchOption(answer, options, { strict = false } = {}) {
  const want = clean(answer);
  if (!want || !options?.length) return -1;
  const labels = options.map((o) => clean(o.label));
  // A degree answer never takes a choice naming another degree level (089:
  // "Medical Doctor" for a Bachelor of Science): a blank, never a wrong level.
  const level = degreeLevel(answer);
  const otherLevel = (k) => {
    if (!level) return false;
    const l = degreeLevel(options[k]?.label);
    return !!l && l !== level;
  };
  const usable = (i) => !PLACEHOLDER.test(labels[i]) && !otherLevel(i);
  // A bare dial code ("+1") names a country only where ONE option has it:
  // Canada and the United States share "+1" (spec 040 review). Never a strict
  // match, and only an option that is the code itself ("+1", or "US +1"):
  // never a country that shares it ("+ 1 American Samoa", "AS +1", spec 041).
  if (/^\+\d{1,4}$/.test(want)) {
    if (strict) return -1;
    const bare = (s) => {
      const words = clean(s).split(" ").filter(Boolean);
      const rest = words.filter((w) => w !== want);
      return words.length > rest.length && (rest.length === 0 || (rest.length === 1 && (rest[0] === "us" || rest[0] === "usa")));
    };
    const hits = options.map((o, k) => (usable(k) && (bare(o.label) || bare(o.value)) ? k : -1)).filter((k) => k >= 0);
    return hits.length === 1 ? hits[0] : -1;
  }

  // The very same label first, signs and all ("> 5 years" is never "< 5
  // years", which read alike once punctuation is dropped, spec 060).
  const raw = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  let i = options.findIndex((o, k) => usable(k) && raw(o.label) === raw(answer));
  if (i >= 0) return i;
  i = labels.findIndex((l, k) => usable(k) && l === want);
  if (i >= 0) return i;
  i = options.findIndex((o, k) => usable(k) && clean(o.value) === want);
  if (i >= 0) return i;
  // A country listed after its dialing code ("+1 United States": Dayforce's
  // phone code picker, spec 041) is still that country, exactly.
  i = labels.findIndex((l, k) => usable(k) && /^\+\d{1,4} /.test(l) && l.replace(/^\+\d{1,4} /, "") === want);
  if (i >= 0) return i;
  if (strict) return -1;

  const yn = yesNo(answer);
  if (yn) {
    // The same Yes: "Yes, with assistance" is never a plain "Yes", nor the other way (spec 057 J3 review).
    const q = qualifierOf(answer);
    const hits = labels.map((l, k) => (usable(k) && yesNo(l) === yn && qualifierOf(options[k].label) === q ? k : -1)).filter((k) => k >= 0);
    if (hits.length === 1) return hits[0];
  }

  // Starts-with, only at a word boundary ("No" never picks "Not applicable"),
  // and the closest such option wins.
  const boundary = (long, short) => long.startsWith(short) && (long.length === short.length || long[short.length] === " ");
  // A longer name that is another place ("United States Minor Outlying
  // Islands") is never the shorter one (spec 041 review); "United States of
  // America" still is.
  const elsewhere = (l) => OTHER_PLACE.test(l) && !OTHER_PLACE.test(want);
  // Two or more that start with it ("Yes, without assistance" | "Yes, with
  // assistance" for "Yes"): never one chosen by its length (spec 057 J3 review).
  const starts = labels.map((l, k) => (usable(k) && want.length >= 2 && !elsewhere(l) && boundary(l, want) ? k : -1)).filter((k) => k >= 0);
  if (starts.length === 1) return starts[0];
  if (starts.length > 1) return -1;
  let best = -1;
  i = labels.findIndex((l, k) => usable(k) && l.length >= 4 && boundary(want, l));
  if (i >= 0) return i;

  // The same name spaced or joined ("Linked In" ↔ "LinkedIn"), or a choice
  // that names the answer as its own part after a category ("Internet -
  // LinkedIn", "Social Media: LinkedIn", spec 044) — only when one does.
  const squash = (s) => clean(s).replace(/[^a-z0-9+]/g, "");
  const w = squash(answer);
  if (w.length >= 3) {
    i = options.findIndex((o, k) => usable(k) && squash(o.label) === w);
    if (i >= 0) return i;
    const partOf = (label) =>
      String(label || "")
        .split(/\s+[-–—:>|/]\s+|\s*[>|:]\s*|\s*\(\s*|\s*\)\s*/)
        .map((p) => squash(p).replace(/(com|jobs?|website)$/, ""))
        .some((p) => p === w || p === w.replace(/(com|jobs?|website)$/, ""));
    const named = options.map((o, k) => (usable(k) && partOf(o.label) ? k : -1)).filter((k) => k >= 0);
    if (named.length === 1) return named[0];
  }

  // US states and the like: "OR" ↔ "Oregon" is handled by the caller's
  // aliases; here, shared words.
  const wWords = want.split(" ");
  best = -1;
  let bestScore = 0;
  labels.forEach((l, k) => {
    if (!usable(k)) return;
    const lWords = l.split(" ");
    if (pivotConflict(wWords, lWords)) return;
    const score = jaccard(wWords, lWords);
    if (score > bestScore) {
      bestScore = score;
      best = k;
    }
  });
  if (bestScore >= 0.6) return best;

  // An answer saved as a path ("Job Boards > LinkedIn", Workday's) where the
  // list has only its last part (Dayforce's "LinkedIn", spec 041): one
  // option that is exactly one of its parts. Never a word inside a sentence
  // ("Referral from a friend at Indeed" is not "Indeed").
  const parts = String(answer).split(/\s*[>/|]\s*/).map(clean).filter(Boolean);
  if (parts.length < 2) return -1;
  const named = labels.map((l, k) => (usable(k) && parts.includes(l) ? k : -1)).filter((k) => k >= 0);
  return named.length === 1 ? named[0] : -1;
}

/** Is this option label a placeholder ("Select…", "--")? */
export function isPlaceholderOption(label) {
  return PLACEHOLDER.test(clean(label));
}

/**
 * A question whose answer belongs to ONE company (spec 018): "Have you worked
 * for us before?", "Desired salary for this role", "Why this position?". Its
 * answer is saved for that company's site only, never reused elsewhere.
 */
const COMPANY_SPECIFIC =
  /\b(our|this) (company|organi[sz]ation|firm|business)\b|\b(previously |ever |currently )?(worked|been employed|applied|interviewed) (for|at|with)\b|\bwith us\b|\b(desired|expected|requested|minimum) (salary|pay|compensation|wage|rate)\b|\bsalary (for|expectations?)\b|\b(know|relatives?|family|friends?) (anyone )?(who )?(works?|employed) (here|for|at)\b|\b(know anyone|relatives?|family( members?)?|friends?)\b[^?]{0,60}\b(works?|working|worked|employed)\s+(here|for|at|by|with)\b|\balumn(i|us|a|ae)\b|\bformer (employee|staff|team member|intern)\b|\bpreviously (been )?employed\b|\b(worked|been) (for|at|with) [\w&.' -]{1,40} before\b/i;
// Everyday answers even when worded about this job ("How did you hear about this opportunity?").
const EVERYDAY = /\bhow did you (hear|find|learn)\b|\bwhere did you (hear|find|see)\b/i;

// A question about getting to ONE place (089: Vertin's "within commuting
// distance of Wahpeton, ND?" No filled SugarAI's "commute into Downtown
// Denver 5 times a week"): its answer is for that job's site only, never
// carried to another company's.
const PLACE_BOUND =
  /\bcommut(e|es|ed|ing|able)\b|\bwithin\s+(a\s+)?(\d+|reasonable|daily|commuting|driving|travel)\b[^?]{0,20}\b(miles?|mi|km|kilometers?|distance)\b|\b(driving|commuting|travel) distance\b|\b(in|into|to|at) (the |our |an? )?office\b[^?]{0,40}\b(\d+|one|two|three|four|five|six|seven)\s+(days?|times?)\b|\b(\d+|one|two|three|four|five|six|seven)\s+(days?|times?)\s+(a|per|each)\s+week\b[^?]{0,60}\b(office|on-?site|in[- ]person)\b/i;
// "Willing to relocate to Austin?": the place is named (a capital letter after "to").
const RELOCATE_TO = /\b[Rr]elocat\w*\s+(to|into|near)\s+(the\s+)?[A-Z][a-z]/;

/** Does this question ask about getting to one place (a commute, a distance, days in its office)? */
export function isPlaceBound(question) {
  const q = String(question || "");
  return PLACE_BOUND.test(q) || RELOCATE_TO.test(q);
}

export function isCompanySpecific(question) {
  const q = String(question || "");
  return (COMPANY_SPECIFIC.test(q) || isPlaceBound(q)) && !EVERYDAY.test(q);
}

/**
 * The key a saved answer is stored under (spec 018): the question, or
 * "site|question" for one company's answer, or "essay|question" for an essay
 * offered with "Use saved answer". Saving and looking up use this one rule,
 * so a long question finds its answer again.
 */
export function answerKey(scope, site, questionKey) {
  const base = String(questionKey || "").slice(0, 200);
  const key = scope === "essay" ? `essay|${base}` : scope === "site" ? `${site}|${base}` : base;
  return key.slice(0, 255);
}

/**
 * The key the user's OWN answer to a personal question is kept under (spec
 * 060): work authorization, sponsorship, a conviction, health, an
 * accommodation — "@own:<the question>". Found again only by the very same
 * question (never a near wording, a kind or a meaning), on any site.
 */
export function ownKey(questionKey) {
  return answerKey("all", "", `@own:${String(questionKey || "")}`);
}

/** The keys of the user's own self-identification answers ("@sensitive_veteran"…, spec 060). */
export const ownSensitiveKey = (kind) => `@sensitive_${kind}`;

/** Is this a key of the user's own personal answers (never shown to an AI, never matched loosely)? */
export const isOwnKey = (key) => /^@(own:|sensitive_)/.test(String(key ?? ""));

/** A kept answer that is the user's own: never one Claude or an AI gave (spec 029's `source`). */
export const isUsersOwn = (answer) => !answer?.source || answer.source === "you";
