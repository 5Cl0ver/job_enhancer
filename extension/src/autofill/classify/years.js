// "How many years of experience…?" (spec 052). PURE (no DOM): unit-tested in
// test/fill-answers-052.spec.js.
//
// The years the résumé's dated jobs add up to (the app's one years value,
// spec 050 C: jobs at the same time counted once) answer a question about
// work experience in all. Years WITH something ("…with Salesforce?", "years
// of Python experience") are the user's: the total is never put there.

// A question about years of experience, however it's worded.
const YEARS = /\bhow many (full |total )?years\b[^?]*\b(experience|worked|working)\b|\byears? of\b[^?]*\bexperience\b|\bexperience\b[^?]*\bin years\b|\byears(\s+of)?\s+experience\b/i;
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

/** The subject with its commas and slashes kept ("help desk , desktop support , or similar roles"): the kinds of work it lists, for `resumeYearsOf`. */
export function yearsSubjectList(question) {
  const q = String(question || "").replace(/\s+/g, " ").trim();
  if (!YEARS.test(q) || NOT_EXPERIENCE.test(q)) return null;
  return q
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N}#+.\-,/& ]+/gu, " ")
    .replace(/[,/&]/g, " , ")
    .split(/\s+/)
    .map((w) => (w === "," ? w : w.replace(/^[.-]+|[.-]+$/g, "")))
    .filter((w) => w && !GENERAL.has(w.toLowerCase()))
    .join(" ");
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

// "at least one year", "two or more years" (091 climb 2): a number in words, right before its years.
const WORD_YEARS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const WORD_YEARS_RE = /\b(one|two|three|four|five|six|seven|eight|nine|ten)\b(?=\s*\+?\s*(?:full\s+)?(?:years?|yrs?)\b)/gi;
const inDigits = (q) => String(q || "").replace(WORD_YEARS_RE, (w) => String(WORD_YEARS[w.toLowerCase()]));

/** The fewest whole years asked for, or null when it isn't sure. */
export function yearsThreshold(question) {
  const q = inDigits(question).replace(/\s+/g, " ");
  if (RANGE.test(q) || PREFERRED.test(q)) return null;
  if ((q.match(/\d+/g) || []).length !== 1) return null;
  const m = PLUS.exec(q) || AT_LEAST.exec(q) || OR_MORE.exec(q);
  if (m) return Number(m[1]);
  const more = MORE_THAN.exec(q);
  return more ? Number(more[1]) + 1 : null;
}

/** The question's words with the threshold taken out ("Do you have years of experience?"). */
export function withoutThreshold(question) {
  return inDigits(question)
    .replace(/\b(?:at least|a minimum of|minimum of|more than|over)\b/gi, " ")
    .replace(/\b\d{1,2}\s*\+?/g, " ")
    .replace(/\b(?:or more|and above|and over|or longer)\b/gi, " ");
}

// ── Years in the résumé's own kind of work (091 climb 2) ───────────────────
// "At least one year of desktop support experience?", "How many years in help
// desk, desktop support or similar roles?": years WITH something stay the
// user's, but when the résumé's own jobs say that something (a job's title,
// or the phrase in its description), the years of those jobs are one tap
// away on a card. Never written by itself.

// Words of a subject that name no kind of work.
const FILLER = new Set([
  "similar", "related", "relevant", "other", "comparable", "equivalent", "role", "roles", "position", "positions", "job", "jobs",
  "experience", "work", "working", "worked", "field", "environment", "setting", "capacity", "professional", "industry", "area",
  "a", "an", "the", "in", "as", "with", "of", "for", "to", "at", "on", "providing", "doing", "any", "some", "least", "direct", "hands-on", "prior", "previous",
]);
const words = (t) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}#+ ]+/gu, " ").split(/\s+/).filter(Boolean);
const singular = (w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** The kinds of work a subject names: "help desk, desktop support, or similar technical support roles" → [["help","desk"],["desktop","support"],["technical","support"]]. */
function kindsIn(subject) {
  return String(subject || "")
    .split(/\s*(?:,|\/|\bor\b|\band\b|&)\s*/i)
    .map((part) => words(part).filter((w) => !FILLER.has(w)).map(singular))
    .filter((k) => k.length && k.join("").length >= 3);
}

const hasPhrase = (text, kind) => {
  const t = words(text).map(singular);
  for (let i = 0; i + kind.length <= t.length; i++) if (kind.every((w, j) => t[i + j] === w)) return true;
  return false;
};

const monthOf = (y, m, dflt) => (Number.isFinite(Number(y)) && Number(y) > 1900 ? Number(y) * 12 + (Number(m) >= 1 && Number(m) <= 12 ? Number(m) - 1 : dflt) : null);

/**
 * The whole years the résumé's jobs of this kind add up to (months worked at
 * the same time counted once), with the first such job's title, or null when
 * no dated job is of that kind. A phrase of two words or more may be in a
 * job's title or description; a single word only in a title.
 * @param {string} subject what the question asks years of
 * @param {{work?: Array<object>}} history the résumé's jobs
 * @param {Date} [now]
 * @returns {{years: number, title: string}|null}
 */
export function resumeYearsOf(subject, history, now = new Date()) {
  const kinds = kindsIn(subject);
  if (!kinds.length) return null;
  const months = new Set();
  let title = "";
  const thisMonth = now.getFullYear() * 12 + now.getMonth();
  for (const job of history?.work || []) {
    const fits = kinds.some((k) => hasPhrase(job?.title, k) || (k.length >= 2 && hasPhrase(job?.description, k)));
    if (!fits) continue;
    const from = monthOf(job.start_year, job.start_month, 0);
    const to = job.current || (job.end_year == null && job.end_month == null) ? thisMonth : monthOf(job.end_year, job.end_month, 11);
    if (from == null || to == null || to < from || from > thisMonth) continue;
    for (let m = from; m <= Math.min(to, thisMonth); m++) months.add(m);
    if (!title) title = String(job.title || "").trim();
  }
  if (!months.size) return null;
  return { years: Math.floor(months.size / 12), title };
}
