// "Keep going" (spec 085 B2): after Super autofill fills a step and nothing
// on it is left for the user, Job Catcher presses the page's OWN Next /
// Continue / Save and continue, waits for the next step, and that step fills
// by itself as before (keep filling). It stops, and the panel says why, at:
//
//   - a box that needs the user (a card, a "check this", a suggestion, a
//     required box still empty, Chrome's typing waiting, an upload going);
//   - the review page, or any page showing the final Submit;
//   - an error the page shows;
//   - a sign-in, account or CAPTCHA page;
//   - a press that didn't move the page (each step is pressed at most once),
//     or MAX_STEPS steps in one run;
//   - no clear step button (when unsure, nothing is pressed).
//
// It NEVER presses Submit, Apply, Send, Finish, anything that agrees,
// accepts, signs, certifies or confirms, a sign-in, an account button or a
// CAPTCHA: only a button whose WHOLE label is a step word passes, and every
// word of the never list is checked on its label, aria-label, title and value.
// The setting is off unless the user switches it on (`je_keep_going`).
//
// PURE (DOM in, a decision out; the press, the clock and the storage are
// handed in): unit-tested in test/keep-going-085.spec.js. Wired in
// autofill.entry.js (`goOn`) and background/keepGoing.js (the tab's run).
import { buttonLabel, plainLabel } from "./capture.js";
import { errorOnPage, finalSubmitButton } from "./applyPage.js";
import { boxError, finalSubmitShown } from "./stepSheet.js";
import { isReviewPage } from "./review.js";
import { sameStep } from "./pageStep.js";
import { AGREEMENT_OPTION } from "./classify/profileKeys.js";
import { detectCheck } from "../bot/checks.js";

/** At most this many presses in one run (a run: one application, one tab). */
export const MAX_STEPS = 12;
/** How long a press may take to show the next step before it counts as "didn't move". */
export const WAIT_MS = 8000;
const TICK_MS = 250;
/** A run left this long ago is over (keep filling's own limit, background KEEP_MS). */
export const RUN_MS = 2 * 60 * 60 * 1000;

// The step words, as the WHOLE label (after capture.plainLabel: lower case,
// "&" said "and", arrows off): "Next", "Next step", "Continue", "Save and
// continue", "Continue to next step", "Proceed".
const STEP_WORDS =
  /^(?:next(?: step| page| section)?|continue(?: to (?:the )?next(?: step| page| section)?)?|save and (?:continue|next|proceed)(?: to (?:the )?next(?: step| page| section)?)?|proceed(?: to (?:the )?next(?: step| page| section)?)?|go to (?:the )?next(?: step| page| section)?)$/;
// Never pressed, wherever the word shows (label, aria-label, title, value).
const NEVER =
  /\b(?:submit|apply|send|finish|complete|agree|accept|sign|certify|understand|confirm|acknowledg|authori[sz]|consent|declare|attest|register|create|account|log ?in|log ?on|pay|purchase|buy|order|withdraw|delete|remove|cancel|back|previous|prev|upload|add|search|verify|review|quit|exit|draft)/i;
const BUTTONS = 'button, [role="button"], input[type="submit"], input[type="button"]';
// An alert that says something went wrong (never "Profile imported" or "You're all set").
const ERRORISH =
  /\berror|\brequired\b|\b(?:in)?valid\b|\bplease (?:enter|select|choose|fill|correct|fix|complete|provide|answer)\b|\bmust\b|\bproblem\b|\bfail(?:ed|ure)?\b|\bcould ?n[o'’]?t\b|\bunable\b|\bwent wrong\b|\bmissing\b|\bincorrect\b|\btry again\b/i;
// Pop-ups: a button in one counts only when the pop-up is the form on show.
const MODALS = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], mat-dialog-container, sdf-dialog, sdf-modal';
const SECRET_BOX = "input[type='password'], input[autocomplete='one-time-code']";

/** Shown to the user: not hidden by an attribute or a style, its own or a parent's. */
function shown(el) {
  if (typeof el.checkVisibility === "function") return el.checkVisibility();
  const view = el.ownerDocument?.defaultView;
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    if (n.hidden || n.getAttribute?.("aria-hidden") === "true" || n.hasAttribute?.("inert")) return false;
    const s = view?.getComputedStyle?.(n);
    if (s && (s.display === "none" || s.visibility === "hidden")) return false;
  }
  return true;
}

/** Every word the button says about itself: shown words, aria-label, title, value. */
function allWords(el) {
  const shownWords = el.tagName === "INPUT" ? el.value : el.textContent;
  return [shownWords, el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("value")].map((s) => String(s || "").replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** A button Keep going may press, and its plain label; null when it may not. */
function stepButton(el, scope) {
  if (el.disabled || el.getAttribute("aria-disabled") === "true" || el.hasAttribute("aria-haspopup") || el.type === "reset") return null;
  // Job Catcher's own on-page UI, a search box's button, a list's paging.
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) if (/^JEC-UI-/i.test(n.tagName)) return null;
  if (el.closest('[role="search"], form[role="search"], form[action*="search" i], nav, [role="navigation"]')) return null;
  // A pop-up's button only when the pop-up is the form on show (and none other).
  const modal = el.closest(MODALS);
  if (scope ? !scope.contains(el) : !!modal) return null;
  // A sign-in or verification form's button (a password or code box shown in it).
  const form = el.form || el.closest("form");
  if (form && [...form.querySelectorAll(SECRET_BOX)].some(shown)) return null;
  const label = plainLabel(buttonLabel(el));
  if (!label || label.length > 48 || !STEP_WORDS.test(label)) return null;
  const words = allWords(el);
  if (words.some((w) => NEVER.test(w) || AGREEMENT_OPTION.test(w))) return null;
  if (finalSubmitButton(el)) return null;
  if (!shown(el)) return null;
  return label;
}

/**
 * The page's own button to the next step, or null when there isn't exactly
 * one (two different step buttons: unsure). The same label twice (Taleo's
 * top and bottom Save and Continue) is one: the last is pressed.
 * @param {Document} doc
 * @param {{scope?: Element|null}} [opts] the pop-up holding the form, when one is open
 * @returns {Element|null}
 */
export function pickStepButton(doc, { scope = null } = {}) {
  const found = new Map();
  for (const el of (scope || doc)?.querySelectorAll?.(BUTTONS) || []) {
    const label = stepButton(el, scope);
    if (label) found.set(label, el);
  }
  return found.size === 1 ? [...found.values()][0] : null;
}

// A résumé state that went fine (session.js putResume): anything else is the user's to look at.
const RESUME_OK = new Set(["attached", "no_box"]);

/**
 * After a step filled: press (and which button), or stop and why.
 * Stops, in this order: sign_in, review, error, needs_you, limit, no_change, unsure.
 * @param {{
 *   doc: Document, url: string,
 *   report: object,            session.report(): need_you, check, suggestions, typing…
 *   presence?: object,         session.presence(): signup, password
 *   uploading?: boolean,       a file still going up
 *   fields?: Array<{el?: Element}>, the step's boxes, for their own errors
 *   otherNeeds?: number,       what the tab's OTHER frames still have for the user
 *   stepsDone?: number, pressedThisStep?: boolean, scope?: Element|null, stepName?: string,
 * }} at
 * @returns {{press: Element} | {stop: "sign_in"|"review"|"error"|"needs_you"|"limit"|"no_change"|"unsure"}}
 */
export function decideAfterFill({ doc, url, report = {}, presence = {}, uploading = false, fields = [], otherNeeds = 0, stepsDone = 0, pressedThisStep = false, scope = null, stepName = "" }) {
  if (detectCheck(doc, url) || presence?.signup || presence?.password || report?.signup) return { stop: "sign_in" };
  if (isReviewPage(doc, stepName) || finalSubmitShown(doc)) return { stop: "review" };
  let boxErr = false;
  for (const f of fields || []) {
    try {
      if (boxError(f)) boxErr = true;
    } catch {
      /* a box gone mid-way */
    }
    if (boxErr) break;
  }
  if (boxErr || ERRORISH.test(errorOnPage(doc))) return { stop: "error" };
  const n = (list) => (Array.isArray(list) ? list.length : 0);
  const waiting =
    n(report.need_you) + n(report.check) + n(report.suggestions) + (report.typing || 0) + (report.rule_conflicts || 0) + (otherNeeds || 0) > 0 ||
    (report.resume != null && !RESUME_OK.has(report.resume)) ||
    uploading;
  if (waiting) return { stop: "needs_you" };
  if (stepsDone >= MAX_STEPS) return { stop: "limit" };
  if (pressedThisStep) return { stop: "no_change" };
  const press = pickStepButton(doc, { scope });
  return press ? { press } : { stop: "unsure" };
}

/**
 * Press once, then wait for the next step: another address or step name
 * (pageStep.sameStep), or other questions on show (a step drawn in place
 * with no name). "no_change" when neither happens within `timeoutMs`; the
 * button is never pressed a second time.
 * @returns {Promise<"moved"|"no_change">}
 */
export async function pressAndWait({ el, press, readStep, fingerprint, wait, now, timeoutMs = WAIT_MS }) {
  const before = readStep();
  const fpBefore = fingerprint();
  try {
    press(el);
  } catch {
    return "no_change";
  }
  const end = now() + timeoutMs;
  while (now() < end) {
    await wait(TICK_MS);
    if (!sameStep(before, readStep())) return "moved";
    const fp = fingerprint();
    if (fp && fp !== fpBefore) return "moved";
  }
  return "no_change";
}

/**
 * One step's key for the tab's run: a short hash of its address, the site's
 * step name and its questions (never the words themselves). A page that
 * loads again at the same step has the same key.
 */
export function stepKeyOf(step, fingerprint = "") {
  const text = `${step?.href || ""}\u0000${step?.name || ""}\u0000${fingerprint || ""}`;
  let a = 0x811c9dc5;
  let b = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = (Math.imul(b, 31) + c) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/**
 * The tab's run as the background keeps it (survives page loads: Taleo,
 * iCIMS): claim a press on `step`. Each step once, MAX_STEPS in all; another
 * application (`same` false) or a run left over RUN_MS ago starts afresh.
 * @param {{steps: number, pressed: string[], at: number} | null} held
 * @param {{same: boolean, step: string, now: number}} at
 * @returns {{ok: boolean, stop?: "no_change"|"limit", steps: number, held: object}}
 */
export function claimStep(held, { same, step, now }) {
  const run = held && same && now - (held.at || 0) < RUN_MS ? held : { steps: 0, pressed: [], at: now };
  if (run.pressed.includes(step)) return { ok: false, stop: "no_change", steps: run.steps, held: run };
  if (run.steps >= MAX_STEPS) return { ok: false, stop: "limit", steps: run.steps, held: run };
  const next = { steps: run.steps + 1, pressed: [...run.pressed, step].slice(-MAX_STEPS * 2), at: now, pressedAt: now };
  return { ok: true, steps: next.steps, held: next };
}

/** Is a step of this run already pressed (for the decision before the claim)? */
export function runState(held, { same, step, now }) {
  const run = held && same && now - (held.at || 0) < RUN_MS ? held : null;
  return { steps: run?.steps || 0, pressed: !!run?.pressed?.includes(step), justPressed: !!run?.pressedAt && now - run.pressedAt < 30_000 };
}
