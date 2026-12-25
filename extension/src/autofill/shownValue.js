// What the side panel may draw, and what it may take (spec 093).
//
// The panel shows values the background hands it: a review row, a saved
// answer, the answer Job Catcher would give. Before 093 it drew whatever it
// was handed: the page's reader was the only check. This is the panel's own:
// a value that must never be kept is drawn as dots, whatever path it came by;
// and a number typed into the panel's own box is refused as it is typed.
// PURE: unit-tested in test/ssn-093.spec.js.
import { neverKeep } from "./classify/secrets.js";

export const MASKED = "••••";
export const SSN_SAY = "That looks like a Social Security number. Job Catcher never keeps or fills one.";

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
  // With no question at all, only the number's own shape decides: a phone
  // number in a list is still drawn.
  return (words.some(Boolean) ? neverKeep(v, ...words) : neverKeep(v, "phone")) ? MASKED : v;
}

/** Why something typed in the panel is refused, in plain words ("" when it is fine). */
export function typedRefusal(value, ...words) {
  const v = String(value ?? "").trim();
  if (!v) return "";
  return (words.some(Boolean) ? neverKeep(v, ...words) : neverKeep(v, "phone")) ? SSN_SAY : "";
}
