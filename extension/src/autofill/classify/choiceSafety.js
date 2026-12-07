// Choice questions where a wrong answer is worse than a blank one (spec 052).
// PURE (no DOM): unit-tested in test/fill-answers-052.spec.js.
//
// - Relatives, a board seat, a conflict of interest, a government official, a
//   past application here: never guessed Yes from another question.
// - Work authorization and sponsorship: only into a plain Yes / No list, and
//   never for a country the profile doesn't name.
import { yesNo, isPlaceholderOption } from "./answers.js";
import { formerEmployerQuestion } from "./formerEmployer.js";
import { cleanQuestion } from "./question.js";

// About people the user knows here, or ties that may be a conflict of interest.
const TIES =
  /\b(relatives?|family( members?)?|friends?|spouse|partner|in-laws?|household|related to|relationship (with|to))\b[^?]{0,120}\b(work|works|working|worked|employ\w*|board|director|officer|manager|staff|here|company|organi[sz]ation)\b|\bconflicts? of interest\b|\bboard (of directors|member|seat)\b|\bmember of (the|its|our) board\b|\b(government|public) (official|officer|employee)\b|\bpolitically exposed\b/i;
// A past application or interview here ("Have you applied to us before?").
const APPLIED_BEFORE = /\b(previously|ever|already|before|in the past)\b[^?]{0,60}\b(applied|interviewed)\b|\b(applied|interviewed)\b[^?]{0,60}\b(before|previously|in the past)\b/i;

/**
 * A relatives / board / conflict-of-interest question, or one about working
 * or applying here before (never "Have you previously worked in retail?").
 */
export function isTiesQuestion(question) {
  const q = String(question || "");
  return TIES.test(q) || APPLIED_BEFORE.test(q) || !!formerEmployerQuestion(q);
}

// ---- Work authorization: which country --------------------------------------

const COUNTRIES = [
  // Never a bare "America": Latin, South, Central and North America aren't it (spec 057 review).
  ["united states", /\b[Uu]nited [Ss]tates\b|\b[Aa]merican (citizen|national)s?\b|\bU\.S\.(A\.)?|\b(US|USA)\b/],
  ["canada", /\bcanad(a|ian)\b/i],
  ["united kingdom", /\bunited kingdom\b|\bbritain\b|\b(UK|U\.K\.)\b|\bengland\b/i],
  ["germany", /\bgerman(y)?\b/i],
  ["france", /\bfrance\b/i],
  ["ireland", /\bireland\b/i],
  ["netherlands", /\bnetherlands\b|\bholland\b/i],
  ["spain", /\bspain\b/i],
  ["italy", /\bital(y|ian)\b/i],
  ["india", /\bindia\b/i],
  ["australia", /\baustralia\b/i],
  ["mexico", /\bmexico\b/i],
  ["japan", /\bjapan\b/i],
  ["china", /\bchina\b/i],
  ["singapore", /\bsingapore\b/i],
  ["brazil", /\bbrazil\b/i],
  ["poland", /\bpoland\b/i],
  ["switzerland", /\bswitzerland\b/i],
  ["sweden", /\bsweden\b/i],
  ["european union", /\beuropean union\b|\b(EU|EEA)\b/],
];

/** The countries a text names (case kept: "US" the country is never "us"). */
export function countriesIn(text) {
  const t = String(text || "").replace(/\([^)]*\)/g, " ");
  return COUNTRIES.filter(([, re]) => re.test(t)).map(([name]) => name);
}

/**
 * A work-authorization question about a country other than the profile's
 * ("Can you legally work in Canada?" for someone authorized in the United
 * States): the profile's Yes says nothing about it. False when the question
 * names no country ("…in the country of this job") or the profile has none.
 */
export function otherCountry(question, profileCountry) {
  // The question itself: never a country its "Note: …" names (spec 057).
  const asked = countriesIn(cleanQuestion(question));
  const mine = countriesIn(profileCountry)[0] || "";
  if (!asked.length || !mine) return false;
  return !asked.includes(mine);
}

/**
 * Is this a plain Yes / No list: exactly one choice that means yes and one
 * that means no? ("Yes", "No, I will need sponsorship", "Prefer not to say"
 * is fine.) A list whose choices say neither, or two of one, is the user's.
 * `options` unknown (a list drawn only when opened): true, the writer still
 * matches only a single yes or no.
 */
export function plainYesNo(options) {
  const labels = (options || []).map((o) => String(o?.label ?? "")).filter((l) => l.trim() && !isPlaceholderOption(l));
  if (!labels.length) return !(options || []).length;
  const said = labels.map(yesNo);
  return said.filter((s) => s === "yes").length === 1 && said.filter((s) => s === "no").length === 1;
}
