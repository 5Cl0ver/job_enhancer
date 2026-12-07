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
import { yesNo } from "./answers.js";

/**
 * Meanings whose answer is the user's and the same wherever it's asked.
 * (Not: years with a skill, a degree by name, shifts, on-site days, clearance
 * held vs obtainable — one id, different questions.)
 */
export const LEARNABLE = new Set(["lift_weight", "physical_requirements", "willing_travel", "background_check", "drug_test", "drivers_license"]);

// Only a box with an answer to choose or type (a lone tick box attests to
// something: it keeps its own rules, resolve.js yesNoBox).
const BOXES = new Set(["radio", "select", "combobox", "buttons", "text"]);

// Words that turn the question around or ask about the past: never one key
// with the plain question. ("with or without accommodation" is the plain one.)
const TURNED =
  /\bnot\b|n['’]t\b|\bnever\b|\bunable\b|\bunwilling\b|\bwithout\b|\bfail\w*|\brefus\w*|\bpositive\b|\bsuspen\w*|\brevok\w*|\brevocation\b|\bdenied\b|\bdecline\w*|\bever\b|\bunder\b|\bviolat\w*|\bdui\b|\bdwi\b|\bconvict\w*|\bexpired?\b|\bpass(ed)?\b|\bhad\b|\bundergone\b|\b(last|past)\b|\bprevious\w*|\brecent\w*/i;
// A licence's details are other questions (its number, state, class, a CDL).
const LICENSE_DETAIL = /\b(number|no\.?|#|state|class|expir\w*|issu\w*|cdl|commercial|endorse\w*)\b/i;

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
 * The key a question's answer is kept under by meaning, or null.
 * @param {string} question
 * @param {string} [kind] the box's kind
 * @returns {string|null} "@m:<meaning>" plus "#<numbers>" when it names any
 */
export function meaningKeyFor(question, kind = "") {
  if (kind && !BOXES.has(kind)) return null;
  const q = cleanQuestion(question);
  if (!q || q.length > 300) return null;
  const m = readMeaning(q, kind);
  if (!m || !m.user || m.stop || m.confidence < 0.9 || !LEARNABLE.has(m.id)) return null;
  if (TURNED.test(q.replace(/\bwith or without\b/gi, " "))) return null;
  if (m.id === "drivers_license" && LICENSE_DETAIL.test(q)) return null;
  const nums = numbersIn(q);
  return `@m:${m.id}${nums.length ? `#${nums.join(",")}` : ""}`;
}

// The library's legal facts (and a conviction): the profile's, or the user's
// each time — never kept as a loose answer, in any country or wording.
const LEGAL_MEANINGS = new Set(["over_18", "work_auth_status", "citizenship_country", "citizen_or_resident", "citizen", "based_in_country", "work_unrestricted", "work_authorized", "needs_sponsorship", "criminal_record"]);

/** Does this question ask a legal fact (authorization, sponsorship, citizenship, age, a conviction)? */
export function isLegalQuestion(question, kind = "") {
  const m = readMeaning(question, kind);
  return !!m && LEGAL_MEANINGS.has(m.id);
}

/** Is this a key kept by meaning? */
export const isMeaningKey = (key) => String(key ?? "").startsWith("@m:");

/**
 * The answer as a meaning keeps it: a Yes or No said any way ("Yes, I can
 * travel") is "Yes" / "No", so any site's choices find it; anything else as it is.
 */
export function meaningAnswer(answer) {
  const a = String(answer ?? "").trim();
  const yn = yesNo(a);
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
