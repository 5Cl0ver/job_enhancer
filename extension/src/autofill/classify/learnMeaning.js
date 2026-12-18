// Learning by meaning (spec 057 J3). PURE (no DOM): unit-tested in
// test/learn-meaning-057.spec.js and scored by `npm run score` (learning).
//
// What the user answers on one site is kept under what the question MEANS
// (the meaning library), so another site asking it in other words gets it:
// "4) Are you comfortable lifting 50 lbs?" and "Can you lift up to 50 pounds?"
// are one question, "@m:lift_weight#50". Never:
//   - a legal fact (authorization, sponsorship, citizenship, age): those are
//     the profile's, saved there, never a loose answer;
//   - a question about one company, the user's identity, money, self-ID, a
//     conviction: not in LEARNABLE below;
//   - a question turned around ("Have you ever FAILED a drug test?") or
//     another number ("75 pounds" is not "50 pounds": the numbers are part
//     of the key).
// A box the user typed a profile fact into ("Best number to reach you" ←
// their phone) is taught as that fact's box, for that site (factFor).
import { readMeaning } from "./meaningLibrary.js";
import { cleanQuestion } from "./question.js";
import { plainQuestion } from "./plainQuestion.js";
import { qualifierOf, yesNo } from "./answers.js";

/**
 * Meanings whose answer is the user's and the same wherever it's asked the
 * plain way. (A background check, a drug test and a driver's licence are
 * kinds, kinds.js, under the same template rule: plainQuestion.js.)
 */
export const LEARNABLE = new Set(["lift_weight", "physical_requirements", "willing_travel"]);

// Only a box with choices: a text box never gets a Yes or No from learning.
const BOXES = new Set(["radio", "select", "combobox", "buttons"]);

const WORD_NUMBERS = { ten: 10, fifteen: 15, twenty: 20, "twenty-five": 25, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, "seventy-five": 75, eighty: 80, ninety: 90, hundred: 100 };

/** The numbers a question names ("50 lbs", "25%", "fifty pounds"), sorted. */
export function numbersIn(text) {
  let t = String(text ?? "").toLowerCase();
  const out = new Set((t.match(/\d+(?:\.\d+)?/g) || []).map((n) => String(Number(n))));
  // Longest first: "seventy-five" is 75, never 70 too.
  for (const [w, n] of Object.entries(WORD_NUMBERS).sort(([a], [b]) => b.length - a.length)) {
    const re = new RegExp(`\\b${w}\\b`, "g");
    if (re.test(t)) {
      out.add(String(n));
      t = t.replace(re, " ");
    }
  }
  return [...out].sort((a, b) => Number(a) - Number(b));
}

/**
 * The key a question's answer is kept under by meaning, or null. Only a
 * question that matches one of plainQuestion.js's templates word for word,
 * in a box with choices; its number and unit are part of the key.
 * @param {string} question
 * @param {string} [kind] the box's kind
 * @returns {string|null} "@m:<meaning>" plus "#<detail>" ("#50lb", "#25%")
 */
export function meaningKeyFor(question, kind = "") {
  if (!BOXES.has(kind)) return null;
  const p = plainQuestion(question);
  if (!p || !LEARNABLE.has(p.id)) return null;
  return `@m:${p.id}${p.detail ? `#${p.detail}` : ""}`;
}

// The library's legal facts (and a conviction): the profile's, or the user's
// each time — never kept as a loose answer, in any country or wording.
const LEGAL_MEANINGS = new Set(["over_18", "work_auth_status", "citizenship_country", "citizen_or_resident", "citizen", "based_in_country", "work_unrestricted", "work_authorized", "needs_sponsorship", "criminal_record"]);

/** Does this question ask a legal fact (authorization, sponsorship, citizenship, age, a conviction)? */
export function isLegalQuestion(question, kind = "") {
  const m = readMeaning(question, kind);
  return !!m && LEGAL_MEANINGS.has(m.id);
}

// Health, disability, accommodation, limits: the user's each time (spec 057 J3
// review). Only the plain essential-functions question is kept.
const HEALTH = /\bmedical\w*|\bdisab\w*|\binjur\w*|\bhealth\w*|\baccommodat\w*|\bpregnan\w*|\billness\w*|\bimpairment\w*|\blimitations?\b|\brestrictions?\b|\bconditions?\b|\bmedication\w*|\bsurger\w*|\bdoctor\w*|\bphysician\w*|\bbrace\w*|\bexams?\b|\bexamination\w*|\bmedical clearance\b|\brespirator\w*|\bfit[- ]test\w*|\brecover\w*/i;

/** Does this question ask about health, a disability, an accommodation or a limit? */
export function isHealthQuestion(question) {
  const q = cleanQuestion(question);
  return HEALTH.test(q) && plainQuestion(q)?.id !== "physical_requirements";
}

/**
 * Two things asked at once, joined by "and" / "or", each a different meaning
 * ("Are you willing to travel and relocate?"): no one answer is the user's
 * for both, so it's theirs (spec 057 J3 review).
 */
export function isCompoundQuestion(question, kind = "") {
  const q = cleanQuestion(question);
  if (!/\b(and|or)\b/i.test(q)) return false;
  const parts = q.split(/\s*,?\s*\b(?:and|or)\b\s*/i).filter((p) => /\w{3}/.test(p));
  if (parts.length < 2) return false;
  // Each part read on its own, the asking words carried over ("…willing to travel" / "relocate").
  const ask = (/^\W*(?:are|can|will|would|do|have|is) you\b[^?]*?\b(?:to|be)\b/i.exec(parts[0]) || [""])[0];
  const ids = new Set();
  for (const p of parts) {
    const m = readMeaning(/^\W*(?:are|can|will|would|do|have|is)\b/i.test(p) ? p : `${ask} ${p}`, kind);
    if (m && TASKS.has(m.id)) ids.add(m.id);
  }
  if (ids.size >= 2) return true;
  // Two asks joined by "and" (089: "Are you a commutable distance … AND able
  // to commit to being in office 5 times per week?"): a one-part answer never
  // answers both, even when both parts read as the same meaning. ("Willing
  // and able to…" is one ask; a legal fact keeps its own careful reading.)
  if (isLegalQuestion(q, kind)) return false;
  if (SECOND_ASK.test(q)) return true;
  const ands = q.split(/\s*,?\s*\band\b\s*/i).filter((p) => /\w{3}/.test(p));
  if (ands.length < 2) return false;
  const asked = ands.filter((p) => {
    const m = readMeaning(/^\W*(?:are|can|will|would|do|have|is)\b/i.test(p) ? p : `${ask} ${p}`, kind);
    return m && TASKS.has(m.id);
  });
  return asked.length >= 2;
}

// "… and (are you) able to …": a second ask after "and" — never "willing and able to".
const SECOND_ASK = /(?<!\b(?:willing|able|ready|prepared|available|comfortable|open)\s)\band\s+(?:(?:are|can|will|would|do) you\s+)?(?:also\s+)?(?:able|willing|available|prepared|ready|comfortable|open) to\b/i;

// What a user agrees to do (never a legal fact: sponsorship and authorization
// in one question have their own careful reading, sponsorship.js).
const TASKS = new Set(["willing_travel", "willing_relocate", "lift_weight", "physical_requirements", "background_check", "drug_test", "drivers_license", "shift_work", "on_site", "remote_preference"]);

/** Is this a key kept by meaning? */
export const isMeaningKey = (key) => String(key ?? "").startsWith("@m:");

/**
 * The answer as a meaning keeps it: a Yes or No said any way ("Yes, I can
 * travel") is "Yes" / "No", so any site's choices find it; anything else as it is.
 */
export function meaningAnswer(answer) {
  const a = String(answer ?? "").trim();
  const yn = yesNo(a);
  // A Yes keeps how it was said (spec 057 J3 review): "Yes, with assistance" is never a plain Yes.
  const how = yn === "yes" ? qualifierOf(a) : "";
  if (how) return how === "with" ? "Yes, with assistance" : "Yes, without assistance";
  return yn === "yes" ? "Yes" : yn === "no" ? "No" : a;
}

// Profile facts whose value says which fact it is (never a Yes, a state, a
// number of years): typed into an unknown box, that box is that fact's.
const FACT_KEYS = ["email", "phone", "address_line1", "postal_code", "linkedin_url", "github_url", "portfolio_url", "current_company", "current_title", "school"];

const loose = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const digits = (s) => String(s ?? "").replace(/\D/g, "");

/**
 * The ONE profile fact a typed value is, or null (none, or several alike).
 * @param {string} value what the user typed
 * @param {Record<string, string[]>} values the profile's values (profileValues)
 */
export function factFor(value, values) {
  const v = loose(value);
  if (v.length < 4 || v.length > 200) return null;
  const hits = FACT_KEYS.filter((k) => {
    const have = (values?.[k] || []).map(String).filter(Boolean);
    if (k === "phone") return digits(v).length >= 7 && /^[\d\s()+.-]+$/.test(v) && have.some((p) => digits(p).replace(/^1(?=\d{10}$)/, "") === digits(v).replace(/^1(?=\d{10}$)/, ""));
    return have.some((h) => loose(h) === v);
  });
  return hits.length === 1 ? hits[0] : null;
}
