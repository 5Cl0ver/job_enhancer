// Spec 087 PR 3b: the veto subset on today's default path (Path L).
// PURE (no DOM, no chrome.*): unit-tested in test/path-l-section-087.spec.js.
//
// The Path L eval (995 question pairs, research.md) found wrong fills where a
// box's words say it is NOT the plain profile fact its key names:
//   start_unit      a date in a "how soon" box, "2 weeks" in a date box
//   home_phone      the main (mobile) number in a "Home Phone" box, and a
//                   home number saved as the main phone
//   app_links       the personal site in an "App Store links of your apps" box
//   signature_name  a typed signature ("type your legal name to certify")
//                   kept as the name
//   one_level       the degree or a kept highest level in a yes/no about ONE
//                   level ("Have you completed: Master's Degree?")
// A vetoed fill is never written: it becomes a card (the value offered when
// it is the user's own and fits the box) or nothing. A vetoed box is never
// learned from. Every older rule stays as it was; this only says no.

import { cleanQuestion } from "./question.js";
import { fieldGuard } from "./profileKeys.js";

/** The box's own words (its name or id when it has no question). */
function words(field) {
  const q = cleanQuestion(field?.question || "");
  if (q) return q;
  return [field?.hints?.name, field?.hints?.id].filter(Boolean).join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ");
}

// ---- Home phone -------------------------------------------------------------

const HOME = /\bhome\b/i;
const MOBILE = /\b(mobile|cell(ular)?|cellphone)\b/i;

/** A box for the home line only ("Home Phone Number"), never "Home or mobile". */
function homeLine(field) {
  const w = words(field);
  return HOME.test(w) && !MOBILE.test(w) && !/\bor\b|\//i.test(w);
}

/** The profile's phone is a home phone (profileValues' phone_type words). */
function homeProfile(values) {
  return /^home/i.test(String(values?.phone_type?.[0] ?? ""));
}

// ---- Links to apps ----------------------------------------------------------

// Links to the apps the user shipped, not their personal site.
const APP_LINKS = /\b(app\s*store|play\s*store|google\s*play)\b|\bapps?\b|\bapp\(s\)/i;

// ---- Start date -------------------------------------------------------------

// A duration is asked ("How soon could you start?", "Notice period").
const ASKS_DURATION = /\bhow (soon|long|quickly)\b|\bnotice\b|\bhow much time\b/i;
// A calendar date is asked ("Date Available", "Earliest start date").
const ASKS_DATE = /\bdate\b/i;
const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i;

/** Does this value read as a calendar date ("01/15/2026", "2026-01-15", "Jan 15")? */
export function isDateValue(value) {
  const v = String(value ?? "").trim();
  return /^\d{1,4}[/.-]\d{1,2}([/.-]\d{1,4})?$/.test(v) || MONTH.test(v);
}

/** "date" | "duration" | "" — what a start box asks for, by its words. */
function startUnit(field) {
  const w = words(field);
  if (ASKS_DURATION.test(w)) return "duration";
  if (ASKS_DATE.test(w) || field?.kind === "date") return "date";
  return "";
}

// A date widget (a date input, a picker, a date asked in parts) turns a notice
// period into the date it means and marks it "check this" (widgets.js, 072
// D2b, 085): only a box typed as text would get "2 weeks" as it is.
function dateWidget(field) {
  return field?.kind === "date" || field?.kind === "month" || !!field?.parts || !!field?.typedDate;
}

// ---- Highest level vs one level ---------------------------------------------

const LEVEL = /\b(high school|ged|associate'?s?|bachelor'?s?|master'?s?|doctor(ate|al)?|ph\.?\s?d|mba|diploma)\b/i;
const YES_NO_START = /^\W*(have|has|do|does|did|are|is|were|was|will|would|can)\b/i;
const HIGHEST = /\bhighest\b|\blevel of education\b|\beducation(al)? level\b/i;

/**
 * A yes/no about ONE level ("Have you completed the following level of
 * education: Bachelor's Degree?", "Do you have a Bachelor's degree?") — never
 * a level pick ("What is your highest level of education?").
 */
export function oneLevelYesNo(field) {
  const w = words(field);
  if (!LEVEL.test(w)) return false;
  const labels = (field?.options || []).map((o) => String(o?.label ?? "").trim()).filter(Boolean);
  const yesNoChoices = labels.length > 0 && labels.every((l) => /^(yes|no)\b/i.test(l));
  if (labels.length && !yesNoChoices) return false;
  if (yesNoChoices) return true;
  return YES_NO_START.test(w) && !(HIGHEST.test(w) && !/\bfollowing level\b/i.test(w));
}

// ---- The vetoes -------------------------------------------------------------

const NAME_KEYS = new Set(["full_name", "first_name", "last_name", "preferred_name"]);
const SIGN_WORDS = /\bcertif|\battest|\bsignature\b|\bsign(ed)? (here|below)\b|\btrue,? (complete|and|&)/i;

/**
 * Why this box must not keep a typed value as the profile's `key`, or null.
 * `known`: the profile's values (profileValues), for the phone's type.
 */
export function learnVeto(field, key, known = {}) {
  if (NAME_KEYS.has(key) && (fieldGuard(field) === "consent" || SIGN_WORDS.test(words(field)))) return "signature_name";
  if (key === "phone" && homeLine(field) && !homeProfile(known)) return "home_phone";
  if (key === "portfolio_url" && APP_LINKS.test(words(field))) return "app_links";
  if (key === "degree" && oneLevelYesNo(field)) return "one_level";
  return null;
}

/**
 * Why this decided fill must not be written, or null.
 * @param {object} field the box
 * @param {{values?: Array, key?: string, learnKey?: string}} d resolve's decision
 * @param {{values?: Record<string, string[]>}} copy
 */
export function fillVeto(field, d, copy) {
  if (!Array.isArray(d?.values) || !d.values.length) return null;
  const key = d.key || "";
  const first = d.values[0];
  if (NAME_KEYS.has(key) && (fieldGuard(field) === "consent" || SIGN_WORDS.test(words(field)))) return "signature_name";
  if (key === "phone" && homeLine(field) && !homeProfile(copy?.values)) return "home_phone";
  if (key === "portfolio_url" && APP_LINKS.test(words(field))) return "app_links";
  if (key === "start_date" && typeof first === "string") {
    const unit = startUnit(field);
    if (unit === "duration" && isDateValue(first)) return "start_unit";
    if (unit === "date" && !isDateValue(first) && !dateWidget(field)) return "start_unit";
  }
  if ((key === "degree" || d.learnKey === "@education_level" || d.learnKey === "@degree") && oneLevelYesNo(field)) return "one_level";
  return null;
}

/** What the card says for each veto. */
export const VETO_NOTES = {
  signature_name: "A signature: yours to type.",
  home_phone: "This asks for a home phone. Your saved number is your main one: use it only if it is also your home line.",
  app_links: "This asks for links to apps you made, not your website.",
  start_unit: "Your saved start date doesn't fit how this asks (a date vs. how soon). Yours to answer.",
  one_level: "This asks about one level of education: yours to answer.",
};

/** May the vetoed value still be offered on the card (it is the user's own, and could fit)? */
export const OFFER_AFTER_VETO = new Set(["home_phone", "app_links"]);
