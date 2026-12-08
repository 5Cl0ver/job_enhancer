// A plain question (spec 057 J3 review). PURE (no DOM): unit-tested in
// test/learn-meaning-057.spec.js and scored by `npm run score` (learning).
//
// An answer is reused on another site by its meaning ONLY for a question that
// matches one of the templates below COMPLETELY:
//   <ask> <the meaning's own core words> <an allowed tail>?
// e.g. "Can you lift up to 50 lbs?", "Are you willing to undergo a background
// check if required?". Any word left over — "with one arm", "overhead",
// "to client sites", "including THC", "and relocate", "today", a lead-in, a
// note, a second sentence — and it's another question: never keyed, never
// filled from what was learned. This is a list of what IS the question, not
// a list of words that aren't.
import { cleanQuestion } from "./question.js";

const ASK = "(?:are you able to|are you willing to|can you|will you be able to|would you be willing to)";
// Only these may follow the core words; nothing else.
const TAIL = "(?: (?:if required|if needed|as needed|as part of the hiring process|for this role|of the job|for the job))?";
const WORD_NUMBERS = { ten: 10, fifteen: 15, twenty: 20, "twenty-five": 25, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, "seventy-five": 75, eighty: 80, ninety: 90, hundred: 100 };
const N = `(\\d{1,3}|${Object.keys(WORD_NUMBERS).sort((a, b) => b.length - a.length).join("|")})`;
const num = (n) => String(WORD_NUMBERS[n] ?? Number(n));
const NOTE = /\b(?:please\s+note|note|important|disclaimer|warning)\s*[:\u2013\u2014-]/i;

/**
 * The templates: the meaning, its pattern (over the normalized question) and
 * its key's detail from the match.
 * @type {Array<{id: string, re: RegExp, detail?: (m: RegExpMatchArray) => string}>}
 */
const TEMPLATES = [
  {
    id: "lift_weight",
    re: new RegExp(`^(?:${ASK} lift|are you comfortable lifting) (?:up to )?${N} ?(lbs?|pounds?|kg|kgs|kilograms?)${TAIL}$`),
    detail: (m) => `${num(m[1])}${/^k/.test(m[2]) ? "kg" : "lb"}`,
  },
  {
    id: "willing_travel",
    re: new RegExp(`^${ASK} travel (?:up to )?${N} ?(?:%|percent)(?: of the time)?${TAIL}$`),
    detail: (m) => `${num(m[1])}%`,
  },
  { id: "background_check", re: new RegExp(`^${ASK} (?:submit to|undergo|take) a (?:pre-employment )?background (?:check|screening)${TAIL}$`) },
  { id: "drug_test", re: new RegExp(`^${ASK} (?:submit to|undergo|take) a (?:pre-employment )?drug (?:test|screen|screening)${TAIL}$`) },
  {
    id: "physical_requirements",
    re: new RegExp(`^${ASK} perform the essential functions of (?:this|the) (?:job|role|position),? with or without (?:reasonable )?accommodations?$`),
  },
  { id: "drivers_license", re: /^do you (?:hold|have) a valid driver's license$/ },
];

/** The question as the templates read it: lower case, one spacing, no end mark. */
export function plainForm(text) {
  return cleanQuestion(text)
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\blicence\b/g, "license")
    .replace(/\bdrivers'?\s+license\b/g, "driver's license")
    .replace(/\s+/g, " ")
    // "lbs." is the unit, not the end of a sentence.
    .replace(/\b(lbs?|kgs?)\./g, "$1")
    .replace(/\s*[?.]\s*$/, "")
    .trim();
}

/**
 * The meaning a question asks plainly, with its detail ("50lb", "25%"), or
 * null when it isn't one of the templates word for word.
 * @param {string} text
 * @returns {{id: string, detail: string} | null}
 */
export function plainQuestion(text) {
  // A note or a warning with it ("Note: we test for THC") is part of what's asked.
  if (NOTE.test(String(text ?? ""))) return null;
  const raw = cleanQuestion(text);
  // One question, ending in its question mark (or a period: "Can you lift 50
  // lbs."): nothing before or after it.
  if (!raw || raw.length > 160 || !/[?.]$/.test(raw) || (raw.match(/\?/g) || []).length > 1) return null;
  const q = plainForm(raw);
  if (/[.!;:]/.test(q.replace(/\bpre-employment\b/g, ""))) return null;
  for (const t of TEMPLATES) {
    const m = q.match(t.re);
    if (m) return { id: t.id, detail: t.detail ? t.detail(m) : "" };
  }
  return null;
}
