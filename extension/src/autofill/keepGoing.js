// "Keep going" (spec 085 B2): after Super autofill fills a step and nothing
// on it is left for the user, Job Catcher presses the page's OWN Next /
// Continue / Save and continue, waits for the next step, and that step fills
// by itself as before (keep filling). It stops, and the panel says why, at:
//
//   - the user working on the page since the fill (a key, typing, a press or
//     a move into a box: never Job Catcher's own writes), or the focused box
//     typed in since the fill ("Paused: you're working on this page");
//   - a box that needs the user (a card, a "check this", a suggestion, a
//     required box still empty, listed or not, Chrome's typing waiting, an
//     upload going);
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
// A Continue the page says agrees ("By clicking Continue, you agree to…") or
// one in a cookie / consent banner is never pressed either.
// It runs only when the user chose "The whole application" (085: `je_step_mode`,
// stepMode.js); One page at a time (the default) uses `nextPageState` below
// and presses only on the user's own Next page press.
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
// A press the page says agrees to something (review blocker): "By clicking
// Continue, you agree to our Terms", "By continuing you accept…", "You agree
// to the terms by clicking Next". The button's own words say only "Continue".
const AGREES = "(?:agree|accept|consent|acknowledg|certif|authori[sz]|attest|declare|confirm)";
const BY_PRESSING = "\\bby (?:clicking|pressing|tapping|hitting|selecting|choosing|continuing|proceeding)\\b";
const PRESS_AGREES = new RegExp(`${BY_PRESSING}[^.!?]{0,80}?\\b${AGREES}|\\b${AGREES}[^.!?]{0,80}?${BY_PRESSING}`, "i");
// A cookie, consent or site banner: its Continue is never the step's.
const BANNER = /cookie|consent|gdpr|banner/i;
// Boxes a person fills: a form holding one is an application form.
const FILL_BOX = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea';
const NOT_TEXT = /^(?:SCRIPT|STYLE|TEMPLATE|NOSCRIPT|SVG)$/i;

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

/** In a cookie, consent or site banner (its id, class or name says so). */
function inBanner(el) {
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const said = `${n.id || ""} ${n.getAttribute("class") || ""} ${n.getAttribute("aria-label") || ""} ${n.getAttribute("role") === "banner" ? "banner" : ""}`;
    if (BANNER.test(said)) return true;
  }
  return false;
}

/** The words a person sees in `root`: hidden parts, other pop-ups and code left out. */
function shownText(root, el) {
  const out = [];
  const view = root.ownerDocument?.defaultView;
  const walk = (n) => {
    if (n.nodeType === 3) return void out.push(n.nodeValue);
    if (n.nodeType !== 1 || NOT_TEXT.test(n.tagName) || /^JEC-UI-/i.test(n.tagName)) return;
    if (n.hidden || n.getAttribute("aria-hidden") === "true" || n.hasAttribute("inert")) return;
    if (n !== root && n.matches?.(MODALS) && n !== el.closest(MODALS) && !n.contains(el)) return;
    const s = view?.getComputedStyle?.(n);
    if (s && (s.display === "none" || s.visibility === "hidden")) return;
    for (const c of n.childNodes) walk(c);
  };
  walk(root);
  return out.join(" ").replace(/\s+/g, " ");
}

/**
 * Does the page tie pressing `el` to agreeing (review blocker)? Read where
 * such a sentence sits: the button's form, pop-up and section, the few boxes
 * around it (a footer outside the form), and what aria-describedby names.
 */
function pressAgrees(el) {
  const doc = el.ownerDocument;
  const roots = new Set([el.form, el.closest("form"), el.closest(MODALS), el.closest('section, fieldset, footer, [role="form"], [role="region"]')]);
  let n = el.parentElement;
  for (let i = 0; i < 3 && n && n !== doc?.body && n !== doc?.documentElement; i++, n = n.parentElement) roots.add(n);
  for (const id of String(el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean)) roots.add(doc?.getElementById?.(id));
  for (const root of roots) if (root && PRESS_AGREES.test(shownText(root, el))) return true;
  return false;
}

/** The form or pop-up a button belongs to (two copies of a label must share it). */
const homeOf = (el) => el.form || el.closest("form") || el.closest(MODALS) || null;

/** The forms on show that hold a box to fill (a search form never counts). */
function applicationForms(root) {
  const forms = [];
  for (const f of root?.querySelectorAll?.("form") || []) {
    if (f.matches('[role="search"], form[action*="search" i]')) continue;
    if ([...f.querySelectorAll(FILL_BOX)].some(shown)) forms.push(f);
  }
  return forms;
}

/** A button Keep going may press, and its plain label; null when it may not. */
function stepButton(el, scope) {
  if (el.disabled || el.getAttribute("aria-disabled") === "true" || el.hasAttribute("aria-haspopup") || el.type === "reset") return null;
  // Job Catcher's own on-page UI, a search box's button, a list's paging.
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) if (/^JEC-UI-/i.test(n.tagName)) return null;
  // A cookie, consent or site banner's button (its Continue accepts a policy).
  if (inBanner(el)) return null;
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
  // The page says this press agrees to something: never pressed.
  if (pressAgrees(el)) return null;
  return label;
}

/**
 * The page's own button to the next step, or null when there isn't exactly
 * one (two different step buttons: unsure). When the application has a form
 * with a step button in it, a button outside every such form is not the
 * step's. The same label twice (Taleo's top and bottom Save and Continue) is
 * one, the last pressed, only when both sit in the same form or pop-up;
 * anywhere else it is two buttons: unsure.
 * @param {Document} doc
 * @param {{scope?: Element|null}} [opts] the pop-up holding the form, when one is open
 * @returns {Element|null}
 */
export function pickStepButton(doc, { scope = null } = {}) {
  let found = [];
  for (const el of (scope || doc)?.querySelectorAll?.(BUTTONS) || []) {
    const label = stepButton(el, scope);
    if (label) found.push({ el, label });
  }
  const forms = applicationForms(scope || doc);
  const inForm = found.filter((b) => forms.includes(b.el.form || b.el.closest("form")));
  if (inForm.length) found = inForm;
  const byLabel = new Map();
  for (const b of found) byLabel.set(b.label, [...(byLabel.get(b.label) || []), b.el]);
  if (byLabel.size !== 1) return null;
  const copies = [...byLabel.values()][0];
  const home = homeOf(copies[0]);
  if (copies.length > 1 && (!home || copies.some((el) => homeOf(el) !== home))) return null;
  return copies[copies.length - 1];
}

// A résumé state that went fine (session.js putResume): anything else is the user's to look at.
const RESUME_OK = new Set(["attached", "no_box"]);

// ---- A required box left empty, listed or not (085 B2 review) ---------------
// The session lists the boxes it understood; a required box it didn't (an
// unknown widget, a box with no question) must stop the press too: pressing
// Next over it only brings the page's error, or worse.
const REQ_BOXES =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea, [role="combobox"], [role="textbox"], [role="listbox"], [role="radiogroup"], [role="spinbutton"], [contenteditable="true"]';
const NATIVE_BOX = "input, select, textarea";
// What a custom list shows before a choice: "Select One", "Choose…", "--".
const PLACEHOLDER = /^(?:(?:please )?(?:select|choose|pick)(?: one| an option| an answer)?(?:\.\.\.|…)?|none selected|-+|—|…|\.\.\.|)$/i;

/** The page marks it required: the attribute, aria-required, or a "*" in its own label. */
function isRequired(el) {
  if (el.required === true || el.hasAttribute("required") || el.getAttribute("aria-required") === "true") return true;
  const doc = el.ownerDocument;
  const labels = [];
  try {
    labels.push(...(el.labels || []));
  } catch {
    /* no labels for this kind */
  }
  if (el.id && doc) labels.push(...doc.querySelectorAll(`label[for="${String(el.id).replace(/["\\]/g, "\\$&")}"]`));
  for (const id of String(el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean)) labels.push(doc?.getElementById?.(id));
  return labels.some((l) => l && /\*/.test(l.textContent || ""));
}

/** A tick box or radio drawn as its label (the real one hidden by the page's style): its label shows. */
function labelShown(el) {
  if (!/^(?:checkbox|radio)$/i.test(String(el.type || ""))) return false;
  try {
    return [...(el.labels || [])].some((l) => shown(l));
  } catch {
    return false;
  }
}

/** Is a required box still without an answer? */
function stillEmpty(el, root) {
  const tag = el.tagName;
  if (tag === "INPUT") {
    const type = String(el.type || "").toLowerCase();
    if (type === "checkbox") return !el.checked;
    if (type === "radio") {
      if (!el.name) return !el.checked;
      const group = (el.form || root).querySelectorAll(`input[type="radio"]`);
      return ![...group].some((r) => r.name === el.name && r.checked);
    }
    if (type === "file") return !(el.files && el.files.length);
    return !String(el.value ?? "").trim();
  }
  if (tag === "TEXTAREA") return !String(el.value ?? "").trim();
  if (tag === "SELECT") {
    const opt = el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
    return !opt || opt.disabled || el.value === "" || (PLACEHOLDER.test(String(opt.textContent || "").trim()) && !opt.value);
  }
  const role = el.getAttribute("role");
  if (role === "radiogroup" || role === "listbox") {
    return !el.querySelector('[aria-checked="true"], [aria-selected="true"], input:checked');
  }
  const said = el.getAttribute("aria-valuetext") || el.getAttribute("aria-valuenow") || el.getAttribute("value") || el.textContent || "";
  return PLACEHOLDER.test(String(said).replace(/\s+/g, " ").trim().replace(/\s*\*$/, ""));
}

/**
 * The first shown, required box on the step that is still empty, whether
 * Job Catcher listed it or not; null when every required box has an answer.
 * Looked for in the open pop-up when one is the form, else in the
 * application's forms (the whole page when it has none); a search form, a
 * banner, another pop-up and Job Catcher's own UI never count.
 * @param {Document} doc
 * @param {{scope?: Element|null}} [opts]
 * @returns {Element|null}
 */
export function emptyRequiredBox(doc, { scope = null } = {}) {
  return emptyRequiredBoxes(doc, { scope, first: true })[0] || null;
}

/**
 * Every shown, required box on the step still empty (emptyRequiredBox's
 * rules): "2 boxes need you first" counts them (085, One page at a time).
 * @param {Document} doc
 * @param {{scope?: Element|null, first?: boolean}} [opts] `first`: stop at the first
 * @returns {Element[]}
 */
export function emptyRequiredBoxes(doc, { scope = null, first = false } = {}) {
  const out = [];
  const forms = scope ? [] : applicationForms(doc);
  const roots = scope ? [scope] : forms.length ? forms : [doc];
  for (const root of roots) {
    for (const el of root.querySelectorAll?.(REQ_BOXES) || []) {
      if (el.disabled || el.getAttribute("aria-disabled") === "true" || el.readOnly) continue;
      // A wrapper around a real box: the real box inside is the one looked at.
      if (!el.matches(NATIVE_BOX) && el.querySelector(NATIVE_BOX)) continue;
      if (!scope && el.closest(MODALS)) continue;
      if (el.closest('[role="search"], form[role="search"], form[action*="search" i], nav, [role="navigation"]')) continue;
      let ours = false;
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) if (/^JEC-UI-/i.test(n.tagName)) ours = true;
      if (ours || inBanner(el)) continue;
      if (!isRequired(el) || !(shown(el) || labelShown(el))) continue;
      if (!stillEmpty(el, root)) continue;
      // A radio group is one box, however many radios it has.
      if (el.type === "radio" && el.name && out.some((o) => o.type === "radio" && o.name === el.name)) continue;
      out.push(el);
      if (first) return out;
    }
  }
  return out;
}

// ---- The user working on the page (085 B2 review) ---------------------------
// About a second after a fill, Keep going looks at the step; the user may by
// then be typing in a box Job Catcher left empty but didn't list. Any trusted
// key, typing, press or move into a box since the fill started (never Job
// Catcher's own writes or keys) means the page is the user's: nothing is
// pressed, and the panel says so ("user_busy").

/** The events a page script hands to `createUserWatch().note`. */
export const USER_EVENTS = ["keydown", "pointerdown", "input", "change", "paste", "drop", "focusin"];
const CONTROL = 'input, textarea, select, [role="combobox"], [role="textbox"], [role="listbox"], [role="radiogroup"], [role="radio"], [role="checkbox"], [role="option"], [role="spinbutton"], [contenteditable="true"], [contenteditable=""], button[aria-haspopup]';
/** A focus that follows the user's own key or press this soon is theirs; any other is the page's (autofocus). */
const LEAD_MS = 600;

const controlFor = (node) => (node && node.nodeType === 1 ? node.closest?.(CONTROL) || null : null);
/** A press on the page's bare background or scrollbar (html, body): not work on the form. */
const bare = (node) => !node || node.nodeType !== 1 || /^(?:HTML|BODY)$/i.test(node.tagName);

/**
 * Watches what the USER does on the page.
 * @param {{now?: () => number, ours?: (e: Event, target: any) => boolean}} [opts]
 *   `ours`: true for an event Job Catcher caused (its writes, Chrome's keys it sent).
 */
export function createUserWatch({ now = () => Date.now(), ours = () => false } = {}) {
  let lastAt = 0;
  let leadAt = 0;
  return {
    /** @param {Event} e one of USER_EVENTS, as the page saw it */
    note(e) {
      if (!e || e.isTrusted !== true) return;
      const target = e.composedPath?.()[0] || e.target;
      for (let n = target; n && n.nodeType === 1; n = n.parentElement) if (/^JEC-UI-/i.test(n.tagName)) return;
      if (ours(e, target)) return;
      const t = now();
      switch (e.type) {
        case "keydown":
          leadAt = t;
          // A key in a box, or one that types anywhere (a widget listening on the page).
          if (controlFor(target) || String(e.key || "").length === 1) lastAt = t;
          return;
        case "pointerdown":
          leadAt = t;
          if (!bare(target)) lastAt = t;
          return;
        case "focusin":
          if (controlFor(target) && t - leadAt <= LEAD_MS) lastAt = t;
          return;
        default:
          // input, change, paste, drop: the user changing something.
          lastAt = t;
      }
    },
    /** Did the user work on the page at or after `t`? */
    since(t) {
      return lastAt > 0 && lastAt >= t;
    },
  };
}

/** The box with the focus now, through shadow roots; null when it isn't a box. */
function focusedBox(doc) {
  let a = doc?.activeElement || null;
  for (let i = 0; i < 20 && a?.shadowRoot?.activeElement; i++) a = a.shadowRoot.activeElement;
  return controlFor(a);
}

/**
 * What each box on the page holds now (at the fill's end), to tell later
 * whether the focused one was typed in since.
 * @param {Document} doc
 * @param {(el: Element) => string} valueOf
 * @returns {Map<Element, string>}
 */
export function snapshotBoxes(doc, valueOf) {
  const snap = new Map();
  for (const el of doc?.querySelectorAll?.(CONTROL) || []) {
    try {
      snap.set(el, valueOf(el));
    } catch {
      /* a box gone mid-way */
    }
  }
  return snap;
}

/**
 * Is the box with the focus one whose content changed since the fill (the
 * user typing in it, even when no event was seen)? A box drawn since the fill
 * counts when it holds something Job Catcher didn't write there.
 * @param {Document} doc
 * @param {Map<Element, string>|null} snap from snapshotBoxes at the fill's end
 * @param {{valueOf: (el: Element) => string, written?: (el: Element) => (string|undefined)}} how
 */
export function typingInFocus(doc, snap, { valueOf, written = () => undefined }) {
  const box = focusedBox(doc);
  if (!box) return false;
  let v;
  try {
    v = valueOf(box);
  } catch {
    return false;
  }
  if (snap?.has(box)) return v !== snap.get(box);
  return String(v ?? "").trim() !== "" && v !== written(box);
}

/**
 * After a step filled: press (and which button), or stop and why.
 * Stops, in this order: user_busy, sign_in, review, error, needs_you, limit, no_change, unsure.
 * @param {{
 *   doc: Document, url: string,
 *   report: object,            session.report(): need_you, check, suggestions, typing…
 *   presence?: object,         session.presence(): signup, password
 *   uploading?: boolean,       a file still going up
 *   fields?: Array<{el?: Element}>, the step's boxes, for their own errors
 *   otherNeeds?: number,       what the tab's OTHER frames still have for the user
 *   stepsDone?: number, pressedThisStep?: boolean, scope?: Element|null, stepName?: string,
 *   userBusy?: boolean,        the user worked on the page since the fill (createUserWatch / typingInFocus)
 * }} at
 * @returns {{press: Element} | {stop: "user_busy"|"sign_in"|"review"|"error"|"needs_you"|"limit"|"no_change"|"unsure"}}
 */
export function decideAfterFill({ doc, url, report = {}, presence = {}, uploading = false, fields = [], otherNeeds = 0, stepsDone = 0, pressedThisStep = false, scope = null, stepName = "", userBusy = false }) {
  // The user is at work on this page: it is theirs, nothing is pressed.
  if (userBusy) return { stop: "user_busy" };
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
  // A required box still empty that Job Catcher didn't list (an unknown widget, a box with no question).
  if (emptyRequiredBox(doc, { scope })) return { stop: "needs_you" };
  if (stepsDone >= MAX_STEPS) return { stop: "limit" };
  if (pressedThisStep) return { stop: "no_change" };
  const press = pickStepButton(doc, { scope });
  return press ? { press } : { stop: "unsure" };
}

/**
 * One page at a time (085, the owner's 2026-12-16 request): after a step
 * filled, may the panel show its "Next page" button, and if not, why? The
 * SAME checks as Keep going (decideAfterFill: every required box answered,
 * nothing flagged, the user not at work on the page, not a review, sign-in,
 * CAPTCHA or error page) and the SAME button picker (pickStepButton: never
 * Submit, Apply, agree, sign, certify; never a Continue the page says agrees).
 * No step limit and no "pressed once" rule: each press is the user's own.
 *
 *   null                         not a step of a multi-step application (no
 *                                clear step button): nothing shown
 *   {ready: true, press}         show "Next page"; `press` is the page's own
 *                                Next / Continue (never sent to the panel)
 *   {ready: false, why, need?}   say why instead ("2 boxes need you first")
 *   {review: true}               the review page: the user presses Submit
 *
 * @param {Parameters<typeof decideAfterFill>[0] & {moved?: boolean}} at
 *   `moved`: this step was reached by a Next page press (so a last step with
 *   only Submit on it is the review, and a page with no Next says why)
 * @returns {null | {ready: true, press: Element} | {ready: false, why: string, need?: number} | {review: true}}
 */
export function nextPageState(at) {
  const { doc, stepName = "", scope = null, moved = false } = at;
  const d = decideAfterFill({ ...at, stepsDone: 0, pressedThisStep: false });
  if (d.press) return { ready: true, press: d.press };
  if (d.stop === "review") return moved || isReviewPage(doc, stepName) ? { review: true } : null;
  // Only a page with its own step button is a step of a multi-step application.
  if (!pickStepButton(doc, { scope })) return moved && d.stop !== "unsure" ? { ready: false, why: d.stop } : null;
  if (d.stop !== "needs_you") return { ready: false, why: d.stop };
  const report = at.report || {};
  const n = (list) => (Array.isArray(list) ? list.length : 0);
  let need = n(report.need_you) + n(report.check) + n(report.suggestions) + (report.typing || 0) + (report.rule_conflicts || 0) + (at.otherNeeds || 0);
  if (report.resume != null && !RESUME_OK.has(report.resume)) need += 1;
  if (!need && !at.uploading) need = emptyRequiredBoxes(doc, { scope }).length;
  return { ready: false, why: "needs_you", ...(need ? { need } : {}) };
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
