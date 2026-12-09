// What a veteran / disability choice means, for the profile's own sensitive
// answers (spec 052: resolve.js sensitivePick). PURE. A "not" these can't
// read is unknown, never the positive (spec 060 review). The kept-answer
// mapper has its own, closed-world reading: classify/optionMatch.js.
import { DECLINE } from "./profileKeys.js";

// A "not" (or "non", "never", "no", "without") the patterns below don't know
// how to read: the meaning is unknown, never the positive one ("I have never
// had a disability" is not "had a disability").
const ANY_NEGATION = /\b(not|non|never|no|without|do not|cannot)\b|\b\w+n['’]t\b/;

// "I identify as a veteran", "I am a veteran", "I served…": says veteran, whatever comes after.
const AFFIRMS_VETERAN = /\b(identify as|am|was|i['’]m) (a |an )?(u\.?s\.? )?(military )?veteran\b|\bi (have )?served\b|^\s*veteran\b/;
const NOT_PROTECTED = /\b(not|non)[\s-]?(a |an )?protected\b/;
const NOT_VETERAN = /\b(not|never been) (a |an )?(u\.?s\.? )?(military )?veteran\b|\bnon-?veteran\b|\bnever served\b|\b(did|have|has) not serve\w*\b|\bno military\b|^\s*no\b(?! longer\b)/;

/** What a veteran-status answer means: protected, not protected (either way), not a veteran, a veteran not protected, a veteran (unsaid), or "". */
export function veteranMeaning(text) {
  const t = String(text || "").toLowerCase();
  if (DECLINE.test(t)) return "decline";
  // A veteran who says they are not a protected one ("I identify as a
  // veteran, just not a protected veteran"): its own meaning, never the
  // "not a protected veteran" a non-veteran picks.
  const unprotected = NOT_PROTECTED.exec(t);
  if (unprotected) {
    const before = t.slice(0, unprotected.index);
    if (AFFIRMS_VETERAN.test(before) && !NOT_VETERAN.test(before)) return "veteran_not_protected";
    return "not_protected";
  }
  if (NOT_VETERAN.test(t)) return "not_veteran";
  if (ANY_NEGATION.test(t)) return "";
  if (/\bprotected veteran|\bclassifications? of protected\b|\bidentify as (one or more|a protected)\b/.test(t)) return "protected";
  if (/\bveteran\b|^\s*yes\b/.test(t)) return "veteran";
  return "";
}

const NO_DISABILITY =
  /\b(do not|don['’]?t|does not|did not) (currently |now )?have (a |any )?disabilit|\b(have|has) (not|never) had (a |any )?disabilit|\bnever had (a |any )?disabilit|\bno disabilit|\bwithout (a |any )?disabilit|\bnot disabled\b|\bnon-?disabled\b|^\s*no\b(?! longer\b)/;

/** What a disability answer means: has one, has none, or "". */
export function disabilityMeaning(text) {
  const t = String(text || "").toLowerCase();
  if (DECLINE.test(t)) return "decline";
  if (NO_DISABILITY.test(t)) return "has_not";
  if (ANY_NEGATION.test(t)) return "";
  if (/\b(have|had) a disability\b|\bdisabled\b|^\s*yes\b/.test(t)) return "has";
  return "";
}
