// What the side panel may draw, and what it may take (spec 093).
//
// The panel shows values the background hands it: a review row, a saved
// answer, the answer Job Catcher would give. Before 093 it drew whatever it
// was handed: the page's reader was the only check. This is the panel's own:
// a value that must never be kept is drawn as dots, whatever path it came by;
// and a number typed into the panel's own box is refused as it is typed.
// PURE: unit-tested in test/ssn-093.spec.js.
import { neverKeep, secretAnswer } from "./classify/secrets.js";
import { isSsnValue } from "./classify/ssn.js";

export const MASKED = "••••";
export const SSN_SAY = "That looks like a Social Security number. Job Catcher never keeps or fills one.";
// The question asks for something private (a password, a card, a licence
// number) and the answer is an ordinary one: said as what it is.
export const PRIVATE_SAY = "That box asks for something private. Job Catcher never keeps it.";

/** Which of the two lines fits: the answer itself looks like the number, or only its question is private. */
const sayFor = (value) => (isSsnValue(value) ? SSN_SAY : PRIVATE_SAY);

/**
 * Why a saved answer is refused, in plain words ("" when it may be kept):
 * what "Save for next time" and an edit of a saved answer say (spec 093).
 * @param {{question_key?: string, question_text?: string, answer?: *}} item
 */
export function answerRefusal(item) {
  if (!secretAnswer(item)) return "";
  return sayFor(item?.answer);
}

/**
 * A value as the panel may draw it: dots when it is a Social Security number
 * (nine digits count unless the question clearly asks for a phone, a ZIP,
 * pay) or when its question asks for a secret.
 * @param {*} value
 * @param {...string} words  the question it answers, when the panel knows it
 */
export function shownValue(value, ...words) {
  const v = String(value ?? "");
  if (!v) return v;
  // With no question at all nothing says "a phone": nine digits are dots
  // here too (dots hide nothing the user needs; the page still shows it).
  return (words.some(Boolean) ? neverKeep(v, ...words) : neverKeep(v)) ? MASKED : v;
}

/** Why something typed in the panel is refused, in plain words ("" when it is fine). */
export function typedRefusal(value, ...words) {
  const v = String(value ?? "").trim();
  if (!v) return "";
  if (!words.some(Boolean)) return neverKeep(v, "phone") ? SSN_SAY : "";
  return neverKeep(v, ...words) ? sayFor(v) : "";
}
