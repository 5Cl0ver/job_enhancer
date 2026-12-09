// A kept answer, mapped to THIS page's choices (spec 060). PURE (no DOM):
// unit-tested in test/option-match-060.spec.js.
//
// The user answered a question once ("I am not a protected veteran", chosen
// from that site's list); another site asks it with other choices ("No" /
// "Yes" / "I don't wish to answer"). `mapKeptAnswer` returns the ONE choice
// here that means what the user said — or null. Never a guess: two choices
// that could both be it, a choice that says the opposite, a "prefer not to
// say" for an answer that wasn't one — all null, and the box is the user's
// ("None of the choices matched your saved answer").
//
// Tried in order:
//   1. a veteran / disability / gender list: by what each choice MEANS, only;
//   2. the same words (case, punctuation and a bracketed aside apart);
//   3. "prefer not to say", however a site words it — only for such an answer;
//   4. Yes / No: the one choice that says the same Yes or No ("No" ↔ "No, I do
//      not…", or the "not" one of a pair like "Hispanic or Latino" / "Not
//      Hispanic or Latino"); never across;
//   5. one choice that starts with the answer (or the other way round), the
//      same name spaced or joined, or one clearly closest in words.
import { isPlaceholderOption, matchOption, pivotConflict, qualifierOf, yesNo } from "./answers.js";
import { DECLINE } from "./profileKeys.js";

/** How many choices are kept with an answer, and how long each may be. */
export const MAX_OPTIONS = 40;
export const MAX_OPTION_CHARS = 120;

/** A list's choices as kept with an answer: real ones only, bounded. */
export function keptOptions(labels) {
  const out = [];
  for (const l of labels || []) {
    const t = String(l ?? "").replace(/\s+/g, " ").trim();
    if (!t || isPlaceholderOption(t) || out.includes(t.slice(0, MAX_OPTION_CHARS))) continue;
    out.push(t.slice(0, MAX_OPTION_CHARS));
    if (out.length >= MAX_OPTIONS) break;
  }
  return out;
}

const clean = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9+ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
// "White (Not Hispanic or Latino)" is "White": a bracketed aside apart.
const core = (s) => clean(String(s ?? "").replace(/\([^)]*\)/g, " ")) || clean(s);
const squash = (s) => clean(s).replace(/ /g, "");

// A choice that declines to answer, said about answering ("I do not wish to
// relocate" is an answer, never a decline).
const ABOUT_ANSWERING = /\b(answer|say|disclose|identify|specify|respond|decline|declared|undeclared|prefer not|choose not|rather not)\b/i;

/** Does this choice (or answer) decline to answer? */
export function isDecline(text) {
  const t = String(text ?? "");
  return DECLINE.test(t) && ABOUT_ANSWERING.test(t);
}

// ---- What a choice means, for the lists where wording differs most ----------

// A "not" (or "non", "never", "no", "without") the patterns below don't know
// how to read: the meaning is unknown, never the positive one ("I have never
// had a disability" is not "had a disability").
const ANY_NEGATION = /\b(not|non|never|no|without|do not|cannot)\b|\b\w+n['’]t\b/;

// "I identify as a veteran", "I am a veteran", "I served…": says veteran, whatever comes after.
const AFFIRMS_VETERAN = /\b(identify as|am|was|i['’]m) (a |an )?(u\.?s\.? )?(military )?veteran\b|\bi (have )?served\b|^\s*veteran\b/;
const NOT_PROTECTED = /\b(not|non)[\s-]?(a |an )?protected\b/;
const NOT_VETERAN = /\b(not|never been) (a |an )?(u\.?s\.? )?(military )?veteran\b|\bnon-?veteran\b|\bnever served\b|\b(did|have|has) not serve\w*\b|\bno military\b|^\s*no\b(?! longer\b)/;

/** What a veteran-status answer means: protected, not protected (either way), not a veteran, a veteran not protected, a veteran (unsaid), or "". */
export function veteranMeaning(text) {
  const t = String(text || "").toLowerCase();
  if (DECLINE.test(t)) return "decline";
  // A veteran who says they are not a protected one ("I identify as a
  // veteran, just not a protected veteran"): its own meaning, never the
  // "not a protected veteran" a non-veteran picks.
  const unprotected = NOT_PROTECTED.exec(t);
  if (unprotected) {
    const before = t.slice(0, unprotected.index);
    if (AFFIRMS_VETERAN.test(before) && !NOT_VETERAN.test(before)) return "veteran_not_protected";
    return "not_protected";
  }
  if (NOT_VETERAN.test(t)) return "not_veteran";
  if (ANY_NEGATION.test(t)) return "";
  if (/\bprotected veteran|\bclassifications? of protected\b|\bidentify as (one or more|a protected)\b/.test(t)) return "protected";
  if (/\bveteran\b|^\s*yes\b/.test(t)) return "veteran";
  return "";
}

const NO_DISABILITY =
  /\b(do not|don['’]?t|does not|did not) (currently |now )?have (a |any )?disabilit|\b(have|has) (not|never) had (a |any )?disabilit|\bnever had (a |any )?disabilit|\bno disabilit|\bwithout (a |any )?disabilit|\bnot disabled\b|\bnon-?disabled\b|^\s*no\b(?! longer\b)/;

/** What a disability answer means: has one, has none, or "". */
export function disabilityMeaning(text) {
  const t = String(text || "").toLowerCase();
  if (DECLINE.test(t)) return "decline";
  if (NO_DISABILITY.test(t)) return "has_not";
  if (ANY_NEGATION.test(t)) return "";
  if (/\b(have|had) a disability\b|\bdisabled\b|^\s*yes\b/.test(t)) return "has";
  return "";
}

/** What a gender answer means ("Male" is "Man"), or "". */
export function genderMeaning(text) {
  const t = clean(text);
  if (DECLINE.test(String(text || ""))) return "decline";
  if (/^(non ?binary|nonbinary)\b/.test(t)) return "nonbinary";
  if (/^(male|man|m)$|^(male|man)\b(?! to\b)/.test(t)) return "male";
  if (/^(female|woman|f)$|^(female|woman)\b(?! to\b)/.test(t)) return "female";
  return "";
}

// A bare "Yes" / "No" says what its question asks: "Are you a protected
// veteran?" — No is "not a protected veteran", never "not a veteran".
const BARE = /^\W*(yes|no)\W*$/i;
const ASKS_PROTECTED = /\bprotected\b/i;
const ASKS_EITHER = /\bveterans? (and\/or|or)\b|\bor (a |an )?veteran\b/i;

function veteranSays(label, question) {
  const m = veteranMeaning(label);
  if (!BARE.test(String(label ?? "")) || !ASKS_PROTECTED.test(String(question ?? ""))) return m;
  if (m === "not_veteran") return "not_protected";
  return m === "veteran" && !ASKS_EITHER.test(String(question)) ? "protected" : m;
}

const KIND_MEANINGS = {
  veteran: veteranSays,
  disability: (label) => disabilityMeaning(label),
  gender: (label) => genderMeaning(label),
};

// What an answer also says, when a list has no choice for it exactly: someone
// who is not a veteran is not a protected veteran; a protected veteran is a
// veteran. Never the other way round.
const IMPLIES = { not_veteran: "not_protected", protected: "veteran" };

/** Kinds whose choices are matched by meaning only (never by shared words). */
export const MEANING_KINDS = Object.keys(KIND_MEANINGS);

/**
 * Can this answer be read as an answer of its kind ("I am not a protected
 * veteran": yes; "Army", a branch of service: no)? A kind with no meanings
 * to read (race) takes any answer.
 */
export function readsAsKind(kind, answer, question = "") {
  const says = KIND_MEANINGS[kind];
  return !says || !!says(answer, question);
}

// ---- Yes / No -------------------------------------------------------------

const NEGATION = /\b(not|non|never|no|cannot|without)\b|\b(can|don|doesn|won|isn|aren|haven|didn) ?t\b/;
const stripNegation = (s) => clean(s).replace(/\b(do|does|did|will|would|am|is|are|have|has) (not|n t)\b/g, " ").replace(/\b(not|non|never|no|cannot|without)\b|\b(can|don|doesn|won|isn|aren|haven|didn) ?t\b/g, " ").replace(/\b(do|does|did|will|would|am|is|are|have|has|a|an|the)\b/g, " ").replace(/\s+/g, " ").trim();
const negated = (s) => NEGATION.test(clean(s));

/**
 * Two choices that are one statement and its "not" ("I am a veteran" / "I am
 * not a veteran", "Hispanic or Latino" / "Not Hispanic or Latino"):
 * {yes, no} as indexes into `labels`, or null.
 */
function statementPair(labels, idx) {
  if (idx.length !== 2) return null;
  const [a, b] = idx;
  const na = negated(labels[a]);
  const nb = negated(labels[b]);
  if (na === nb) return null;
  const sa = stripNegation(labels[a]);
  const sb = stripNegation(labels[b]);
  if (!sa || sa !== sb) return null;
  return na ? { yes: b, no: a } : { yes: a, no: b };
}

// A Yes or No that isn't a plain one: "No, but…", "No longer employed", "No preference", "Yes, unless…", "N/A".
const HEDGED = /\b(but|however|longer|preference|unless|except|n a)\b/;

// Words that make a longer choice another answer: "Bachelor's Degree in
// progress", "Some High School", "Full-time only", "…with…", "…but…", "…not…".
const ANOTHER_ANSWER = /^(in|progress|some|only|with|without|but|not|no|partial|partially|incomplete|except|unless|pending|expected)$/;

/**
 * Does one wording add words that make it another answer than the other?
 * A qualifier above, or the other's own word turned around ("Agree to
 * disagree" for "Agree").
 */
function addsAnotherAnswer(aWords, bWords) {
  const extra = [...aWords.filter((w) => !bWords.includes(w)), ...bWords.filter((w) => !aWords.includes(w))];
  const all = [...aWords, ...bWords].filter((w) => w.length >= 4);
  return extra.some((w) => ANOTHER_ANSWER.test(w) || all.some((o) => o !== w && new RegExp(`^(dis|un|non|in|im|ir|il|not)${o}$`).test(w)));
}

// Said in so many words: "Yes", "No, I do not…" (never read from "I am…").
const startsYesNo = (s) => /^\W*(yes|no)\b/i.test(String(s ?? ""));

/**
 * "yes" / "no" for a kept answer: said in so many words, or the "not" one
 * (or its pair) of the list it was chosen from. Anything else: null — a
 * sentence like "I am employed" is never read as a Yes.
 */
function keptYesNo(kept) {
  if (startsYesNo(kept.answer)) return yesNo(kept.answer);
  const from = (kept.options || []).map(String).filter((l) => l.trim() && !isPlaceholderOption(l) && !isDecline(l));
  const pair = statementPair(from, from.map((_, i) => i));
  if (!pair) return null;
  const mine = core(kept.answer);
  return core(from[pair.yes]) === mine ? "yes" : core(from[pair.no]) === mine ? "no" : null;
}

function wordOverlap(a, b) {
  const x = new Set(a.filter((t) => t.length > 2));
  const y = new Set(b.filter((t) => t.length > 2));
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / new Set([...x, ...y]).size;
}

const one = (hits) => (hits.length === 1 ? hits[0] : -1);

/**
 * The page's choice that means the kept answer, or null.
 * @param {{answer: string, options?: string[], question?: string}} kept
 *   the answer, the list it was chosen from (if kept) and its question
 * @param {{options: Array<{label: string, value?: string}|string>, question?: string, kind?: string}} page
 *   `kind`: "veteran" | "disability" | "gender" | … (profileKeys.js sensitiveKind), or ""
 * @returns {{index: number, label: string, tier: "meaning"|"exact"|"decline"|"yes_no"|"close"} | null}
 */
export function mapKeptAnswer(kept, page) {
  const answer = String(kept?.answer ?? "").trim();
  const options = (page?.options || []).map((o) => (typeof o === "string" ? { label: o } : { label: String(o?.label ?? ""), value: o?.value }));
  if (!answer || !options.length) return null;
  const labels = options.map((o) => o.label);
  const usable = labels.map((l, i) => (l.trim() && !isPlaceholderOption(l) ? i : -1)).filter((i) => i >= 0);
  const hit = (index, tier) => (index >= 0 ? { index, label: labels[index], tier } : null);
  const declining = isDecline(answer);

  // 1) A list read by meaning: the one choice that says it, else the one it implies.
  const says = KIND_MEANINGS[page?.kind || ""];
  if (says) {
    const want = says(answer, kept?.question || "");
    if (want) {
      const meant = (m) => usable.filter((i) => says(labels[i], page?.question || "") === m);
      // "Not a protected veteran" is said by a non-veteran and by a veteran
      // who isn't protected: a list that tells the two apart is the user's.
      if (want === "not_protected" && (meant("not_veteran").length || meant("veteran_not_protected").length)) return null;
      const same = meant(want);
      if (same.length) return hit(one(same), "meaning");
      return IMPLIES[want] ? hit(one(meant(IMPLIES[want])), "meaning") : null;
    }
  }

  // The same way of saying Yes: "Yes, with assistance" is never a plain "Yes".
  const how = qualifierOf(answer);
  const fits = (i) => qualifierOf(labels[i]) === how && isDecline(labels[i]) === declining;

  // 2) The same words.
  const exact = matchOption(answer, options, { strict: true });
  if (exact >= 0 && fits(exact)) return hit(exact, "exact");
  const mine = core(answer);
  const sameCore = usable.filter((i) => fits(i) && core(labels[i]) === mine);
  if (sameCore.length) return hit(one(sameCore), "exact");

  // 3) "Prefer not to say": only for an answer that said so; any other answer never lands on one.
  if (declining) return hit(one(usable.filter((i) => isDecline(labels[i]))), "decline");
  const open = usable.filter((i) => !isDecline(labels[i]));

  // 4) Yes / No, never across.
  const want = keptYesNo(kept || {});
  if (want) {
    // Choices that say Yes / No in so many words: the one that says the same —
    // bare, or with a plain restatement ("No, I do not"); never one that adds
    // a "but" ("No, but I will in the future") or is another answer
    // altogether ("No longer employed", "No preference").
    const explicit = open.filter((i) => startsYesNo(labels[i]));
    if (explicit.length) {
      const same = explicit.filter((i) => yesNo(labels[i]) === want && qualifierOf(labels[i]) === how);
      return same.length === 1 && !HEDGED.test(clean(labels[same[0]])) ? hit(same[0], "yes_no") : null;
    }
    // A statement and its "not": for a plain Yes / No, or an answer that is that statement.
    const pair = how ? null : statementPair(labels, open);
    const about = pair && (startsYesNo(answer) || wordOverlap(stripNegation(answer).split(" "), stripNegation(labels[pair.yes]).split(" ")) >= 0.6);
    if (about) return hit(pair[want], "yes_no");
    // A bare Yes or No is never matched by its letters ("No" is not "None").
    if (startsYesNo(answer)) return null;
  }

  // 5) One choice that is clearly it. Never one that differs by a "not", a number or a country.
  const words = mine.split(" ").filter(Boolean);
  const near = open.filter(
    (i) =>
      fits(i) &&
      !pivotConflict(words, core(labels[i]).split(" ").filter(Boolean)) &&
      !pivotConflict(clean(answer).split(" "), clean(labels[i]).split(" ")) &&
      !addsAnotherAnswer(words, core(labels[i]).split(" ").filter(Boolean)),
  );
  const boundary = (long, short) => short.length >= 3 && long.startsWith(short) && (long.length === short.length || long[short.length] === " ");
  const starts = near.filter((i) => boundary(clean(labels[i]), clean(answer)) || boundary(clean(answer), clean(labels[i])));
  if (starts.length) return hit(one(starts), "close");
  const joined = squash(answer);
  if (joined.length >= 3) {
    const sameName = near.filter((i) => squash(labels[i]) === joined);
    if (sameName.length) return hit(one(sameName), "close");
  }
  const scored = near.map((i) => ({ i, score: wordOverlap(words, core(labels[i]).split(" ")) })).sort((a, b) => b.score - a.score);
  // Clearly ahead of the next one, or it's a guess.
  if (scored.length && scored[0].score >= 0.6 && (scored.length === 1 || scored[0].score - scored[1].score >= 0.2)) return hit(scored[0].i, "close");
  return null;
}

/** For a list whose choices show only when opened: (choices) → index or -1. */
export function keptPick(kept, page = {}) {
  return (opts) => mapKeptAnswer(kept, { ...page, options: opts })?.index ?? -1;
}

/** Why a box is left when no choice matched, in plain words (the panel shows it). */
export function noMatchNote(answer) {
  const a = String(answer ?? "").replace(/\s+/g, " ").trim();
  return `None of the choices matched your saved answer “${a.length > 80 ? `${a.slice(0, 79)}…` : a}”.`;
}
