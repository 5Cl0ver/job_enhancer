// One owner guard (spec 091 FR-104). PURE: no chrome.*, no DOM; unit-tested
// in test/not-mine-091.spec.js.
//
// A personal detail (the user's own name, email, phone, address, links) is
// never put in a box whose label names ANOTHER owner or thing: a company,
// an employer, a school, a manager, a reference, a store, an office, a
// licence's state, "where you studied", or a box meant for one country only
// ("Home Address CEP (Brazil Only)"). The app's matcher has exclusions like
// these per rule; today's path (classify/profileKeys.js) reads a label by
// one key word and had none, so a box the matcher declined was filled anyway:
//   "Company website" → my website, "Manager's LinkedIn" → my LinkedIn,
//   "Work email" → my email, "Country where you studied" → my country,
//   "Zip code of the store you are applying to" → my zip.
// A box left empty is right; a wrong fill never is.
import { PERSONAL } from "./jobHistory.js";

// Someone or something else the box is about.
const OTHER_OWNER =
  /\b(?:compan(?:y|ies)(?:'s|’s)?|employer(?:'s|’s)?|organi[sz]ation(?:'s|’s)?|business(?:'s|’s)?|school(?:'s|’s)?|university|college|institution|manager(?:'s|’s)?|supervisor(?:'s|’s)?|recruiter(?:'s|’s)?|referr(?:er|al)(?:'s|’s)?|reference(?:'s|’s)?|emergency|spouse(?:'s|’s)?|partner(?:'s|’s)?|parent(?:'s|’s)?|guardian(?:'s|’s)?|(?<!app )(?<!play )store|branch|office|dealership|clinic|facility|licensure|licen[cs]e|client(?:'s|’s)?|customer(?:'s|’s)?)\b/i;
// The user's own, though it names a company or a job ("Current company",
// "Company email (if a current employee)" is still not theirs; "Your
// employer's city" is not either).
const WORK_LINE = /\bwork (?:e-?mail|phone|number|address|location)\b|\bbusiness (?:e-?mail|phone|address)\b/i;
const STUDIED = /\b(?:where|in which) (?:you|did you) (?:stud(?:y|ied)|graduate[d]?|attend(?:ed)?|work(?:ed)?)\b|\b(?:you|did you) (?:stud(?:y|ied)|graduate[d]?) in\b/i;
// A box for one place only: "(Brazil Only)", "(UK applicants only)".
const ONLY = /\((?:[^()]{0,40}\s)?only\)|\bonly (?:for|if) (?:applicants|candidates|you)\b|\b(?:applicants|candidates|residents) (?:in|from|of) [A-Z][^,.?]{1,30} only\b/i;
// The box asks where the JOB is, not where the person is.
const OF_THE_JOB = /\b(?:of|for) the (?:store|office|branch|location|site|position|job|role) (?:you(?:'re| are) )?(?:appl|interest)/i;
// Still the user's own: their home, their own contact line.
const MINE_ANYWAY = /^\W*(?:your |my )?(?:home|personal|mobile|cell|primary|current|permanent|mailing|residential)\b/i;

/**
 * Does this label ask for somebody or something else's detail, so the user's
 * own must not go in?
 * @param {string} question the box's label
 * @param {string|null} key today's profile key for the box
 */
export function notMine(question, key) {
  if (!key || !PERSONAL.has(key)) return false;
  const q = String(question || "").replace(/\s+/g, " ").trim();
  if (!q) return false;
  if (ONLY.test(q)) return true; // a box for another country's applicants
  if (WORK_LINE.test(q) || STUDIED.test(q) || OF_THE_JOB.test(q)) return true;
  if (MINE_ANYWAY.test(q)) return false;
  return OTHER_OWNER.test(q);
}
