// "How many years of experience…?" (spec 052). PURE (no DOM): unit-tested in
// test/fill-answers-052.spec.js.
//
// The years the résumé's dated jobs add up to (the app's one years value,
// spec 050 C: jobs at the same time counted once) answer a question about
// work experience in all. Years WITH something ("…with Salesforce?", "years
// of Python experience") are the user's: the total is never put there.

// A question about years of experience, however it's worded.
const YEARS = /\bhow many (full |total )?years\b[^?]*\b(experience|worked|working)\b|\byears of\b[^?]*\bexperience\b|\bexperience\b[^?]*\bin years\b|\byears(\s+of)?\s+experience\b/i;
// Never a question about the user's age, a job they hold, a gap, or school.
const NOT_EXPERIENCE = /\bold\b|\bage\b|\bgap\b|\bat (this|your current|the) (company|employer|job)\b|\bin (your )?current (role|position|job)\b|\bschool|\bdegree\b|\bresiden/i;
// Words that say nothing about WHAT the experience is in.
const GENERAL = new Set([
  "", "work", "working", "professional", "total", "overall", "paid", "full", "time",
  "full-time", "fulltime", "job", "career", "employment", "of", "the", "your", "you", "do", "have",
  "how", "many", "years", "year", "experience", "in", "with", "a", "an", "all", "total", "combined", "general",
]);

/** The words a years question asks about ("Salesforce"), "" for experience in all, or null when it isn't one. */
export function yearsSubject(question) {
  const q = String(question || "").replace(/\s+/g, " ").trim();
  if (!YEARS.test(q) || NOT_EXPERIENCE.test(q)) return null;
  const words = q
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N}#+.\- ]+/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, ""))
    .filter((w) => w && !GENERAL.has(w.toLowerCase()));
  return words.join(" ");
}

/** A whole number of years ("5"), or null. */
export function yearsValue(years) {
  if (years == null || years === "") return null;
  const n = Number(years);
  return Number.isFinite(n) && n >= 0 ? String(Math.floor(n)) : null;
}

/**
 * The choice a number of years falls in ("1-3 years", "5+", "Less than 1
 * year", "More than 10"), or -1. Only a choice whose range is plain.
 * @param {number} n
 * @param {Array<{label: string}>} options
 */
export function yearsOption(n, options) {
  const hits = [];
  (options || []).forEach((o, i) => {
    const l = String(o?.label || "").toLowerCase().replace(/,/g, "");
    let m;
    let lo = null;
    let hi = null;
    // Whole years, both ends counted: "1-3" is 1, 2 or 3; "more than 5" is 6 and up.
    if ((m = /^\D*(\d+)\s*(?:-|–|—|to)\s*(\d+)\b/.exec(l))) [lo, hi] = [Number(m[1]), Number(m[2])];
    else if ((m = /^\D*(\d+)\s*\+|^\D*at least\s*(\d+)|(\d+)\s*(?:years?)?\s*(?:or more|and (?:above|over|up))/.exec(l))) [lo, hi] = [Number(m[1] ?? m[2] ?? m[3]), Infinity];
    else if ((m = /^\D*(?:more than|over)\s*(\d+)/.exec(l))) [lo, hi] = [Number(m[1]) + 1, Infinity];
    else if ((m = /(?:less than|under|fewer than)\s*(\d+)/.exec(l))) [lo, hi] = [0, Number(m[1]) - 1];
    else if ((m = /^\D*(\d+)\s*(?:years?)?\s*$/.exec(l))) [lo, hi] = [Number(m[1]), Number(m[1])];
    else if (/^\s*(none|no experience)\b/.test(l)) [lo, hi] = [0, 0];
    if (lo == null) return;
    if (n >= lo && n <= hi) hits.push(i);
  });
  return hits.length === 1 ? hits[0] : -1;
}

// "Do you have 2+ years…?", "at least 5 years", "more than 3 years" (spec
// 090 FR-107): the fewest whole years a yes/no question asks for, or null.
// Never a range ("2-5 years"), never "preferred" (not a must), never more
// than one number.
const RANGE = /\b\d{1,2}\s*(?:-|–|—|to)\s*\d{1,2}\b/;
const PREFERRED = /\bprefer/i;
const PLUS = /\b(\d{1,2})\s*\+\s*(?:years?|yrs?)\b/i;
const AT_LEAST = /\b(?:at least|a minimum of|minimum of|min\.?)\s+(\d{1,2})\s*(?:full\s+)?(?:years?|yrs?)\b/i;
const OR_MORE = /\b(\d{1,2})\s*(?:years?|yrs?)\s+(?:or more|and above|and over|or longer|minimum)\b/i;
const MORE_THAN = /\b(?:more than|over)\s+(\d{1,2})\s*(?:years?|yrs?)\b/i;

/** The fewest whole years asked for, or null when it isn't sure. */
export function yearsThreshold(question) {
  const q = String(question || "").replace(/\s+/g, " ");
  if (RANGE.test(q) || PREFERRED.test(q)) return null;
  if ((q.match(/\d+/g) || []).length !== 1) return null;
  const m = PLUS.exec(q) || AT_LEAST.exec(q) || OR_MORE.exec(q);
  if (m) return Number(m[1]);
  const more = MORE_THAN.exec(q);
  return more ? Number(more[1]) + 1 : null;
}

/** The question's words with the threshold taken out ("Do you have years of experience?"). */
export function withoutThreshold(question) {
  return String(question || "")
    .replace(/\b(?:at least|a minimum of|minimum of|more than|over)\b/gi, " ")
    .replace(/\b\d{1,2}\s*\+?/g, " ")
    .replace(/\b(?:or more|and above|and over|or longer)\b/gi, " ");
}
