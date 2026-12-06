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

// A site's "you'll be signed out soon" warning (iCIMS' "You will be logged out
// in 60 seconds due to inactivity.", spec 054): it says nothing about a
// Submit, so it never counts as a failed one. That sentence alone is taken out.
const TIMEOUT_WARNING = /[^.!?]*\b(?:inactiv(?:e|ity)|(?:will|are about to) be (?:logged|signed) out|(?:log|sign)(?:ging)? you out|session (?:will|is about to) (?:expire|end|time ?out)|are you still (?:there|working)|keep me (?:logged|signed) in)\b[^.!?]*[.!?]?/gi;

/** A page's text without its inactivity / sign-out warnings. */
export function withoutTimeoutWarnings(text) {
  return String(text || "").replace(TIMEOUT_WARNING, " ").replace(/\s+/g, " ").trim();
}

/** The failure the page shows (its alert, else failure words in its text), never a sign-out warning; "" if none. */
export function failureIn({ alert = "", errorText = "" }) {
  return tidy(withoutTimeoutWarnings(alert)) || submitErrorIn(withoutTimeoutWarnings(errorText));
}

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
 * press. `{kind: "sent", words, sure}` once a confirmation shows that wasn't
 * there before (`sure`: its words say "application"/"applied"; "Thank you
 * for your submission" could be a job-alert or talent-community form's, so
 * it only ever asks); `{kind: "error", error}` once a new error shows and no
 * confirmation; null while nothing new is said. A confirmation always wins
 * over an error (a "Something went wrong? Contact us" footer).
 * `text`: where a confirmation is read (the page's prominent parts, see
 * prominentText); `errorText`: where an error is (the whole page).
 * @param {{text: string, errorText?: string, alert?: string, before?: {words?: string, error?: string}}} now
 */
export function submitOutcome({ text, errorText = text, alert = "", before = {} }) {
  const words = confirmationIn(text);
  if (words && words !== (before.words || "")) return { kind: "sent", words, sure: /\bappl(?:y|ied|ying|ication)/i.test(words) };
  const error = failureIn({ alert, errorText });
  if (error && error !== (before.error || "")) return { kind: "error", error };
  return null;
}

// Where a site puts "your application was sent": a dialog, a live or status
// region, the page's main headings. Never the whole page (a description's
// "once your application has been received…").
// Spec 053, from real pages saved for test/real: Lever's thanks page says it
// in an h3 marked data-qa="msg-submit-success" ("Application submitted!");
// Jobvite's in its page message's header ("Application Sent!") and, after a
// second Submit, its page error's ("You've already applied!").
const SITE_SAID = "[data-qa='msg-submit-success'], .jv-page-message-header, .jv-page-error-header";
const PROMINENT = `[role='dialog'], [role='alertdialog'], dialog[open], [aria-live]:not([aria-live='off']), [role='status'], [role='alert'], h1, h2, ${SITE_SAID}`;
const HEADING = /^(?:H[1-3]|P)$/;

/**
 * Every element matching `sel` in `root` and in the open shadow roots inside
 * it (spec 053: LinkedIn draws its Easy Apply dialog inside shadow roots).
 * Bounded: at most `max` matches, shadow roots `depth` deep.
 */
export function queryDeep(root, sel, max = 80, depth = 4) {
  const out = [];
  const walk = (node, d) => {
    for (const el of node?.querySelectorAll?.(sel) || []) {
      out.push(el);
      if (out.length >= max) return;
    }
    if (d >= depth) return;
    for (const host of node?.querySelectorAll?.("*") || []) {
      if (!host.shadowRoot) continue;
      walk(host.shadowRoot, d + 1);
      if (out.length >= max) return;
    }
  };
  walk(root, 0);
  return out;
}

/** The words of a page's prominent parts, as a person sees them. */
export function prominentText(doc, read) {
  const parts = [];
  for (const el of queryDeep(doc, PROMINENT)) {
    // A heading inside a dialog is read with its dialog.
    if (HEADING.test(el.tagName) && el.parentElement?.closest?.(PROMINENT)) continue;
    const t = read(el);
    if (t && /\S/.test(t)) parts.push(t);
    if (parts.length >= 40) break;
  }
  return parts.join(" · ");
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
