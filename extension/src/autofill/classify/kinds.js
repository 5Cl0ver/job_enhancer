// Question kinds (spec 044, research R4): what a question MEANS, whatever
// each site calls it. "How did you hear about us?", "Source Type" and "How
// did you learn of this job?" are one kind, so an answer given on one site
// is found on every other. PURE (no DOM): unit-tested in test/trust-044.spec.js.
//
// A kind is the key a learned answer is kept under ("@how_heard"), the same
// key the profile's own answer has when it holds one.
import { cleanQuestion } from "./question.js";
import { plainQuestion } from "./plainQuestion.js";

/**
 * "How did you hear about us?", however it's worded (also used by profileKeys).
 * Never the box under it that is only for some answers (091: "If you selected
 * Other please tell us how you learned about this job." was filled with the
 * profile's usual source on a live page): that one is the user's.
 */
export const HEARD_ABOUT =
  /^(?!\W*if\b[^?.]{0,60}\b(?:other|selected|chose|chosen|picked|answered|referr\w*|job board|applicable)\b)[\s\S]*?(?:how did you (first )?(hear|find|learn|come across)|\bhow you (first )?(heard|found|learned|came across) (about )?(this|the|our|us)\b|where did you (first )?(hear|find|see|learn|come across)|\bwhere (you )?(first )?(heard|found|saw|learned|came across) (about )?(this|the|our|us)\b|source of (this )?(application|referral)|^\W*(referral |recruit(ment|ing) |job |candidate |applicant )?source( type)?(\W+(required|optional))?\W*$|^\W*how (you )?heard\W*$)/i;

// Ordered: the FIRST match wins. `choice`: only a box with choices (a Yes/No
// list, a dropdown) is this kind — a text box with these words is something
// else ("Driver's License Number" is private, "Referred by" is a name).
const KINDS = [
  { kind: "how_heard", re: HEARD_ABOUT },
  {
    kind: "referred_by_employee",
    choice: true,
    re: /\b(were|was|are) you referred\b|referred (to (this|the) (job|position|role) )?by (a |an )?(current |present )?(employee|staff|team member|associate)|employee referral\b/i,
    // Only by someone who works here: never a recruiter or a staffing agency.
    also: /\b(employees?|staff( members?)?|team members?|associates?)\b/i,
  },
  // 21+ is never implied by 18+: its own kind, answered only by the user.
  { kind: "over_21", re: /\b(21|twenty[\s-]?one)\s*(years)?\s*(of age|old)?\s*(or|and)\s*(older|over|above)|at least (21|twenty[\s-]?one)\b|over (the age of )?(21|twenty[\s-]?one)\b|age of (21|twenty[\s-]?one)\b/i },
  { kind: "over_18", re: /\b(18|eighteen)\s*(years)?\s*(of age|old)?\s*(or|and)\s*(older|over|above)|at least (18|eighteen)\b|over (the age of )?(18|eighteen)\b|age of (18|eighteen)\b|\b(legal|minimum) (working )?age\b/i },
  { kind: "background_check", choice: true, re: /background (check|screen(ing)?|investigation)/i },
  { kind: "drug_test", choice: true, re: /drug (test|screen)/i },
  { kind: "license", choice: true, re: /(valid|current|have an?)\s+(us |state[- ]issued )?driver'?s?\s*licen[cs]e\b(?!\s*(number|no\b|#|state|class|expir))/i },
  {
    kind: "years_experience",
    re: /^\W*(total |how many )?years of (relevant |professional |total |work |industry )?experience\W*$|^\W*how many years of (relevant |professional |total |work )?experience do you have\W*$/i,
  },
  { kind: "education_level", re: /highest (level of )?(education|schooling)|education(al)? level|level of education|highest degree/i },
  { kind: "languages", re: /what languages?|languages? (do you|you) (speak|know)|languages? spoken|which languages?|^\W*languages?\W*$/i },
];

/**
 * The kind a question is, or "". `kind`: the box's kind (choice-only kinds
 * need a box with choices).
 */
export function questionKind(question, kind = "") {
  // No number in front, no "Note: …" after (spec 057).
  const q = cleanQuestion(question);
  if (!q) return "";
  const choice = ["radio", "select", "combobox", "buttons"].includes(kind);
  for (const k of KINDS) {
    if (k.choice && !choice) continue;
    if (!k.re.test(q) || (k.also && !k.also.test(q))) continue;
    // The opposite question ("Are you UNDER 18?", "Have you ever FAILED a
    // background check?", "a SUSPENDED license"): a Yes would be a lie — the
    // user's to answer, never a kind (spec 044 review).
    if (k.kind !== "how_heard" && OPPOSITE.test(q)) return "";
    // A standing answer (a background check, a drug test, a licence) is reused only
    // for a question that IS its template word for word (plainQuestion.js, spec 057 J3 review):
    // never "anything we should know", consent, "would it reveal…", a licence from elsewhere.
    if (PLAIN_ONLY.has(k.kind) && plainQuestion(question)?.id !== PLAIN_ONLY.get(k.kind)) return "";
    return k.kind;
  }
  return "";
}

// Words that turn a screening question around (spec 044 review).
const OPPOSITE =
  /\bunder\b|\byounger than\b|\bless than\b|\bnot (yet )?(18|21|eighteen|twenty)|\bfail(s|ed|ing|ure)?\b|\bpositive\b|\brefus(e|ed|al)\b|\bsuspen(d|ded|sion)\b|\brevok(e|ed)|\brevocation\b|\bconvict(ed|ion)?\b|\bever been\b|\bdenied\b|\bdeclin(e|ed)\b|\bdisqualif|\bviolat|\bdui\b|\bdwi\b|\bcriminal\b|\barrest/i;

// Kinds whose answer is one standing answer, used only for a plain ask.
const PLAIN_ONLY = new Map([["background_check", "background_check"], ["drug_test", "drug_test"], ["license", "drivers_license"]]);

/** Kinds answered Yes/No. */
export const YES_NO_KINDS = new Set(["referred_by_employee", "over_18", "over_21", "background_check", "drug_test", "license"]);

/** Kinds kept as standing answers (Autofill memory), stored as "@kind" answers. */
export const STANDING_KINDS = ["background_check", "drug_test", "years_experience", "education_level", "license", "languages"];

// ---- What a user means ----------------------------------------------------

// The category a site puts before a source ("Internet - LinkedIn",
// "Social Media: LinkedIn", "Job Board > Indeed") and a site's own extras
// ("LinkedIn Job Board", "Indeed.com").
const PREFIX = /^.*\s[-–—:>|/]\s*/;
const SUFFIX = /(\.com|\s+(jobs?|job board|website|site|ad|posting|careers?))$/i;

/**
 * The user's meaning of a picked choice, kept instead of one site's wording:
 * "Internet - LinkedIn" → "LinkedIn", "Indeed.com" → "Indeed". Only for a
 * question about where they heard of the job; any other answer as it is.
 */
export function meaningOf(kind, answer) {
  const a = String(answer ?? "").trim();
  if (kind !== "how_heard" || !a) return a;
  const tail = a.replace(PREFIX, "").replace(SUFFIX, "").trim();
  return tail.length >= 2 ? tail : a;
}

// ---- Junk -------------------------------------------------------------------

// A page's own words that are never a question or an answer: loading and
// empty-list messages, a résumé's page-break line or footer, cut-off text.
const JUNK = [
  /\bno (results?|options?|matches|location|items?)( found)?\b/i,
  /\bloading\b(\.\.\.|…)?\s*$/i,
  /^\s*(loading|searching|please wait)\b/i,
  /\btry (entering|typing|searching) (a |another )?different\b/i,
  /\(\s*cont(inued|'d|\.)?\s*\)/i,
  /\bpage \d+ (of|\/) \d+\b/i,
  /^\s*\d+\s*(of|\/)\s*\d+\s*$/,
  /(\.\.\.|…)\s*$/,
  /\b(sign in|log ?in|skip to (main )?content|back to (top|search|jobs)|cookie|accept all)\b\s*$/i,
];

/** Junk text a page shows (never saved as a question or an answer). */
export function isJunk(text) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return true;
  // A question cut off mid-word ("…employment may begin. N").
  if (/[.?!]\s+[A-Za-z]$/.test(t)) return true;
  return JUNK.some((re) => re.test(t));
}
