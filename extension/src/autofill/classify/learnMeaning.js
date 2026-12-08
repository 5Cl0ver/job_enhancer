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
import { cleanQuestion, plainAsk, plainEssential } from "./question.js";
import { yesNo } from "./answers.js";

/**
 * Meanings whose answer is the user's and the same wherever it's asked the
 * plain way. (A background check, a drug test and a driver's licence are
 * kinds, kinds.js, under the same plain-ask rule.)
 */
export const LEARNABLE = new Set(["lift_weight", "physical_requirements", "willing_travel"]);

// Only a box with choices: a text box never gets a Yes or No from learning.
const BOXES = new Set(["radio", "select", "combobox", "buttons"]);

const WORD_NUMBERS = { ten: 10, fifteen: 15, twenty: 20, "twenty-five": 25, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, "seventy-five": 75, eighty: 80, ninety: 90, hundred: 100 };
const NUMBER = `(\\d+(?:\\.\\d+)?|${Object.keys(WORD_NUMBERS).sort((a, b) => b.length - a.length).join("|")})`;
const asNumber = (n) => String(WORD_NUMBERS[n.toLowerCase()] ?? Number(n));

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

// A weight with its unit: "50 lbs" / "fifty pounds" → 50lb, "20 kg" → 20kg.
const WEIGHT = new RegExp(`\\b${NUMBER}\\s*-?\\s*(lbs?|pounds?|kgs?|kilograms?|kilos?)\\b`, "gi");
// Words that make lifting another task (or another load).
const LIFT_OTHER = /\boverhead\b|\babove (your )?(head|shoulders?)\b|\brepeated\w*|\bladders?\b|\bfrequent\w*|\bcontinuous\w*|\bconstant\w*|\bper (day|hour|shift)\b|\bdaily\b|\bregular\w*|\boccasional\w*|\bthroughout\b|\bcarry\w*|\bpush\w*|\bpull\w*|\bfloor\b|\bteam\b|\bassist\w*|\bhelp\b/i;
// Kinds of travel that are other questions: part of the key.
const TRAVEL_KINDS = [
  ["international", /\binternational\w*|\boverseas\b|\babroad\b/i],
  ["overnight", /\bovernight\b|\bnights? away\b/i],
  ["domestic", /\bdomestic\w*/i],
  ["air", /\bair\b|\bfly\w*|\bflights?\b/i],
];

/**
 * The key a question's answer is kept under by meaning, or null. Only a
 * question asked the plain way about the user (question.js plainAsk), in a
 * box with choices; its numbers (with their units) and kind of task are
 * part of the key.
 * @param {string} question
 * @param {string} [kind] the box's kind
 * @returns {string|null} "@m:<meaning>" plus "#<details>"
 */
export function meaningKeyFor(question, kind = "") {
  if (!BOXES.has(kind)) return null;
  const q = cleanQuestion(question);
  if (!q || q.length > 200) return null;
  const m = readMeaning(q, kind);
  if (!m || !m.user || m.stop || m.confidence < 0.9 || !LEARNABLE.has(m.id)) return null;
  if (m.id === "physical_requirements") return plainEssential(q) ? "@m:physical_requirements" : null;
  if (!plainAsk(q)) return null;
  if (m.id === "lift_weight") {
    if (LIFT_OTHER.test(q)) return null;
    const weights = [...q.matchAll(WEIGHT)].map(([, n, u]) => `${asNumber(n)}${/^k/i.test(u) ? "kg" : "lb"}`);
    // Every number a weight with its unit, else not this question's key.
    if (!weights.length || weights.length !== numbersIn(q).length) return null;
    return `@m:lift_weight#${[...new Set(weights)].sort().join(",")}`;
  }
  // Travel: its share (a percent, or none named) and its kind.
  const pcts = [...q.matchAll(new RegExp(`\\b${NUMBER}\\s*(%|percent)`, "gi"))].map(([, n]) => `${asNumber(n)}%`);
  if (pcts.length !== numbersIn(q).length) return null;
  const kinds = TRAVEL_KINDS.filter(([, re]) => re.test(q)).map(([k]) => k);
  const detail = [...pcts, ...kinds];
  return `@m:willing_travel${detail.length ? `#${detail.join(",")}` : ""}`;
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
const HEALTH = /\bmedical\w*|\bdisab\w*|\binjur\w*|\bhealth\w*|\baccommodat\w*|\bpregnan\w*|\billness\w*|\bimpairment\w*|\blimitations?\b|\brestrictions?\b|\bconditions?\b|\bmedication\w*/i;

/** Does this question ask about health, a disability, an accommodation or a limit? */
export function isHealthQuestion(question) {
  const q = cleanQuestion(question);
  return HEALTH.test(q) && !plainEssential(q);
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
