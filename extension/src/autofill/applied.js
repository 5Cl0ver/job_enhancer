// Applied tracking on any site (spec 052): after the user's own Submit, did
// the site say the application was sent, or show an error? PURE (text in,
// a verdict out): unit-tested in test/applied-tracking-052.spec.js.
//
// Job Catcher never submits. A job moves to Applied by itself only when the
// user pressed a final Submit in this tab AND the site then said so in its
// own words ("Your application has been sent", "Successfully applied to…").
// An error instead ("Unable to authenticate request") never marks it.
import { confirmationIn } from "./applyPage.js";

/** A Submit press counts for a confirmation this long (the next page too). */
export const SUBMIT_FRESH_MS = 10 * 60_000;

// What sites say when a send failed. Short and specific: never a lone
// "error" (a form's "Errors: none", a field's help text).
const FAILED =
  /unable to (?:authenticate|process|submit|complete|send)(?: (?:your|the|this))?(?: request| application| submission)?|something went wrong|an (?:unexpected |unknown |internal )?error (?:has )?occurred|we (?:couldn['’]t|could not|were unable to|are unable to) (?:submit|process|send|complete|save) (?:your|the|this)|(?:submission|application) (?:failed|could not be (?:submitted|sent|completed))|your session (?:has )?(?:expired|timed out)|request (?:failed|could not be completed)|please try again later/i;

/** The failure's own words in a text, or "": short, no emails or long numbers. */
export function submitErrorIn(text) {
  const m = String(text || "")
    .replace(/\s+/g, " ")
    .match(FAILED);
  return m ? tidy(m[0]) : "";
}

const tidy = (s) =>
  String(s || "")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "…")
    .replace(/\d[\d\s().-]{5,}\d/g, "…")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

/**
 * After a Submit press: what the page says now, against what it said at the
 * press. `{kind: "sent", words}` once a confirmation shows that wasn't there
 * before; `{kind: "error", error}` once a new error shows and no
 * confirmation; null while nothing new is said. A confirmation always wins
 * over an error (a "Something went wrong? Contact us" footer).
 * @param {{text: string, alert?: string, before?: {words?: string, error?: string}}} now
 */
export function submitOutcome({ text, alert = "", before = {} }) {
  const words = confirmationIn(text);
  if (words && words !== (before.words || "")) return { kind: "sent", words };
  const error = tidy(alert) || submitErrorIn(text);
  if (error && error !== (before.error || "")) return { kind: "error", error };
  return null;
}

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * Does the confirmation (or the page's title) name this job? "Successfully
 * Applied to Data Analyst (R-1001)" names "Data Analyst". Whole words only:
 * "Analyst" is never found inside "Analysts".
 */
export function namesJob(text, title) {
  const t = norm(title);
  return !!t && ` ${norm(text)} `.includes(` ${t} `);
}
