// Write a value into a field the way a person would, so the page's own code
// (React, Vue, Workday...) registers it — then READ IT BACK. A field counts as
// filled only when the page holds the value (spec 015, FR-003).
//
// Each kind has: write(field, candidates) → {ok, actual, reason?},
// read(field), snapshot(field), restore(field, snap) (for Undo).
// DOM only; happy-dom covers the simple kinds (test/fill-engine.spec.js), the
// browser lab covers the rest (e2e/autofill-*.spec.js).
import { placeLevel, shownChoice, fitChoice, twinChoices, twinSelect } from "./fitChoice.js";
import { isPlaceholderOption, matchOption } from "./classify/answers.js";
import { countryForms, stateForms, untouchableChoice } from "./classify/profileKeys.js";
import { PROMPT_BOX, allElements, comboBox, isListTrigger, textOf } from "./scan.js";
import { CHIP, CHIP_LIST, CHOSEN, EMPTY_LIST, OPTION, monthOf, pickerFormat, pickerText, reactDatepicker, reactSelect, searchBoxOpen, select2Chosen, select2Source, swappable, typedDate } from "./drivers/index.js";
import { CLOSING as RC_CLOSING, DISABLED as RC_DISABLED, OPTION as RC_OPTION, POPUP as RC_POPUP, SEARCH as RC_SEARCH, CHOSEN as RC_CHOSEN } from "./drivers/rcSelect.js";
import { LEAF, OPTION_BODY, POPUPS, workdayList } from "./drivers/workdayList.js";
import { secretField } from "./classify/secrets.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9+@.]+/g, " ")
    .trim();

// ---- Job Catcher writing ----------------------------------------------------
// While Job Catcher writes into the page (and a moment after), what the page
// does is Job Catcher's doing — even TRUSTED events: moving focus fires a real
// blur/focusout on the box before. The page script asks `writingNow()` before
// taking anything as the user's own edit, and compares with what Job Catcher
// last left in a box (`writtenValue`), so its fills and Undos never count.

let writes = 0;
let quietUntil = 0;
const lastShown = new WeakMap();

/** Is Job Catcher writing into the page right now (or just was)? */
export function writingNow() {
  return writes > 0 || Date.now() < quietUntil;
}

/** What Job Catcher last left in a box (its fill or its Undo), as `shownValue` reads it. */
export function writtenValue(el) {
  return lastShown.get(el);
}

/** What a box shows, the same way for every kind ("Yes"/"No" for a tick box). */
export function shownValue(el) {
  if (!el) return "";
  // Ant Design's search box shows its choice beside it (Dayforce, spec 041).
  if (el.matches?.(RC_SEARCH)) {
    return (comboBox(el).querySelector?.(RC_CHOSEN)?.textContent || "").trim();
  }
  if (el.type === "checkbox" || el.type === "radio") return el.checked ? "Yes" : "No";
  // A drawn tick box or choice (085 B1: role=checkbox / switch / option, a radio not drawn as a button).
  if (drawnChoice(el)) return isOn(el) ? "Yes" : "No";
  if (el.tagName === "BUTTON" || el.isContentEditable) return (el.textContent || "").trim();
  const own = String(el.value ?? "").trim();
  // 091 FR-201: a drawn list's search box (react-select: Greenhouse, Ashby)
  // holds only what is being typed; the choice shows beside it. With nothing
  // typed, what the box shows IS that choice, so a pick the user makes is
  // seen as theirs (and learned) like any typed answer.
  if (!own && el.tagName === "INPUT" && el.getAttribute?.("role") === "combobox") return drawnChoiceText(el);
  return own;
}

/** The choice a drawn list shows beside its (empty) search box, or "". */
function drawnChoiceText(el) {
  const control = el.closest?.(reactSelect.box);
  if (!control || control === el) return "";
  const one = control.querySelector(reactSelect.chosen);
  if (one) return (one.textContent || "").trim();
  const many = [...control.querySelectorAll(reactSelect.many)].map((n) => (n.textContent || "").trim()).filter(Boolean);
  return many.join(", ");
}

/** Run a write as Job Catcher's (field: the box it writes; its result is remembered). */
export async function asWriter(field, fn) {
  writes++;
  try {
    return await fn();
  } finally {
    writes--;
    quietUntil = Date.now() + 150;
    for (const el of [field?.el, ...(field?.options || []).map((o) => o.el)]) {
      if (el?.isConnected) lastShown.set(el, shownValue(el));
    }
  }
}

// ---- Events ---------------------------------------------------------------

/** The window an element belongs to (its event classes and prototypes). */
const win = (el) => el?.ownerDocument?.defaultView || globalThis;

/** Fire an event built from the element's own window's classes. */
export function fire(el, kind, type, opts = {}) {
  const W = win(el);
  const C = W[kind] || W.Event || Event;
  return el.dispatchEvent(new C(type, { bubbles: true, cancelable: true, composed: true, ...opts }));
}

function nativeSetter(el) {
  const W = win(el);
  const proto =
    el.tagName === "TEXTAREA"
      ? W.HTMLTextAreaElement?.prototype
      : el.tagName === "SELECT"
        ? W.HTMLSelectElement?.prototype
        : W.HTMLInputElement?.prototype;
  return proto && Object.getOwnPropertyDescriptor(proto, "value")?.set;
}

/** Set a value through the native setter (frameworks track the property),
 *  then fire what typing fires, so the page's state updates. */
export function setNativeValue(el, value, { blur = true } = {}) {
  try {
    el.focus?.({ preventScroll: true });
  } catch {
    /* not focusable */
  }
  const setter = nativeSetter(el);
  if (setter) setter.call(el, value);
  else el.value = value;
  fire(el, "Event", "input");
  fire(el, "Event", "change");
  if (blur) {
    fire(el, "FocusEvent", "blur", { bubbles: false });
    fire(el, "FocusEvent", "focusout");
  }
}

/** A real-looking click: pointer + mouse down/up, then click. */
export function pointerClick(el) {
  // `detail: 1` is one real click. A list that opens only for a counted
  // click (BambooHR's State list checks `event.detail >= 1`, 091 FR-801)
  // ignored the old `detail: 0`, which is what a keyboard "click" sends.
  const opts = { button: 0, detail: 1 };
  const P = win(el).PointerEvent ? "PointerEvent" : "MouseEvent";
  fire(el, P, "pointerdown", opts);
  fire(el, "MouseEvent", "mousedown", opts);
  fire(el, P, "pointerup", opts);
  fire(el, "MouseEvent", "mouseup", opts);
  fire(el, "MouseEvent", "click", opts);
}

/**
 * A list's row clicked as a person does (090 FR-401): the mouse moves onto
 * it first (pointer and mouse over / enter / move), so a list that picks its
 * highlighted row picks THIS one, never the row a mouse left behind. Only
 * for list rows: anything else keeps `pointerClick`.
 */
export function optionClick(el) {
  const P = win(el).PointerEvent ? "PointerEvent" : "MouseEvent";
  fire(el, P, "pointerover", {});
  fire(el, P, "pointerenter", { bubbles: false });
  fire(el, "MouseEvent", "mouseover", {});
  fire(el, "MouseEvent", "mouseenter", { bubbles: false });
  fire(el, P, "pointermove", {});
  fire(el, "MouseEvent", "mousemove", {});
  pointerClick(el);
}

// The legacy key numbers pages still read (spec 054: Workday's search
// prompts and month/year boxes answered only to Enter / ArrowUp WITH its
// keyCode, so a skill or school was never searched and dates never took).
const KEY_CODES = { Enter: 13, Escape: 27, Tab: 9, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Backspace: 8 };

function key(el, k) {
  const code = KEY_CODES[k] || 0;
  const opts = { key: k, code: k, ...(code ? { keyCode: code, which: code } : {}) };
  fire(el, "KeyboardEvent", "keydown", opts);
  fire(el, "KeyboardEvent", "keyup", opts);
}

const digits = (s) => String(s ?? "").replace(/\D/g, "");
/**
 * Loosely the same: one says the other, or part of it. Good for telling a
 * choice by the words a list shows it in ("Washington (WA)") and for "did
 * the page take anything of this" — NEVER proof that a typed box holds an
 * answer: that is `holdsText` (spec 060).
 */
export const same = (actual, wanted) => {
  const a = norm(actual);
  const w = norm(wanted);
  if (!a) return false;
  // A phone box that shows "(555) 010-4477" for "555-010-4477".
  const ad = digits(actual);
  if (ad.length >= 7 && ad === digits(wanted)) return true;
  return a === w || a.includes(w) || (a.length >= 3 && w.includes(a));
};

// ---- Filled means filled (spec 060) ----------------------------------------
// A typed box holds an answer only when it holds exactly that answer. The
// ways a site may write the same answer differently are named here, one by
// one, each with a test (test/truth-060.spec.js); part of an answer, or an
// answer with more around it, is never the answer.

/** Spaces as a page keeps them: trimmed, runs (line breaks, no-break spaces) as one. */
const tidy = (s) => String(s ?? "").replace(/[\s\u00a0]+/g, " ").trim();

const PHONE_LIKE = /^[\d\s()+.-]+$/;
// A box that asks for a phone number: by its autocomplete, its name or its label.
const PHONE_WORD = /\b(?:phone|mobile|cell(?:ular)?|tel(?:ephone)?)\b/i;
// (Read in the question only: a placeholder's "Type here" says nothing.)
const NOT_PHONE_WORD = /\b(?:ext(?:ension)?|bill|allowance|stipend|reimburse\w*)\b/i;
function phoneBox(field) {
  const el = field?.el;
  if (/^tel/i.test(String(el?.getAttribute?.("autocomplete") || "").trim().split(/\s+/).pop() || "")) return true;
  const says = [field?.question, field?.label, el?.getAttribute?.("name"), el?.id, el?.getAttribute?.("aria-label"), el?.getAttribute?.("placeholder")].map((t) => String(t || "").replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2")).join(" | ");
  return PHONE_WORD.test(says) && !NOT_PHONE_WORD.test(String(field?.question || ""));
}
/** The same phone number in the site's own layout: "(555) 010-4477" for "555-010-4477". */
export function samePhoneDigits(actual, wanted) {
  if (!PHONE_LIKE.test(tidy(wanted)) || !PHONE_LIKE.test(tidy(actual))) return false;
  const a = digits(actual);
  return a.length >= 7 && a === digits(wanted);
}

/** The same amount with the site's own grouping: "95,000" or "$95,000.00" for "95000". */
export function sameNumber(actual, wanted) {
  const num = (s) => {
    const m = /^[$€£]?\s*(\d[\d,]*)(\.\d+)?$/.exec(tidy(s));
    return m ? Number(m[1].replace(/,/g, "") + (m[2] || "")) : null;
  };
  const a = num(actual);
  const w = num(wanted);
  return a !== null && w !== null && a === w;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** A date's parts however it's written, or null. `sure`: which number is the month is certain. */
function dateParts(s) {
  const t = tidy(s).toLowerCase();
  let m = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/.exec(t);
  if (m) return { y: +m[1], md: [+m[2], m[3] ? +m[3] : 0], sure: true };
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (m) return { y: +m[3], md: [+m[1], +m[2]], sure: false };
  m = /^(\d{1,2})[-/.](\d{4})$/.exec(t);
  if (m) return { y: +m[2], md: [+m[1], 0], sure: true };
  m = /^([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(t);
  if (m && MONTHS.includes(m[1])) return { y: +m[3], md: [MONTHS.indexOf(m[1]) + 1, +m[2]], sure: true };
  m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3})[a-z]*\.?,? (\d{4})$/.exec(t);
  if (m && MONTHS.includes(m[2])) return { y: +m[3], md: [MONTHS.indexOf(m[2]) + 1, +m[1]], sure: true };
  m = /^([a-z]{3})[a-z]*\.?,? (\d{4})$/.exec(t);
  if (m && MONTHS.includes(m[1])) return { y: +m[2], md: [MONTHS.indexOf(m[1]) + 1, 0], sure: true };
  return null;
}

/** The same date in the site's own format: "12/08/2026" or "Dec 8, 2026" for "2026-12-08". */
export function sameDate(actual, wanted) {
  const a = dateParts(actual);
  const w = dateParts(wanted);
  if (!a || !w || a.y !== w.y) return false;
  const eq = (x, y) => x[0] === y[0] && x[1] === y[1];
  if (eq(a.md, w.md)) return true;
  // Day and month the other way round ("08/12/2026"), when one side's order isn't certain.
  return (!a.sure || !w.sure) && eq(a.md, [w.md[1], w.md[0]]);
}

/** The same address, whatever its case. */
const sameEmail = (actual, wanted) => /^\S+@\S+\.\S+$/.test(tidy(wanted)) && tidy(actual).toLowerCase() === tidy(wanted).toLowerCase();

/**
 * Does a typed box hold this answer, exactly? Spaces at the ends and runs
 * of spaces aside; a phone, an amount or a date in the site's own layout
 * and an email in any case are the same answer. A site's maximum length
 * cuts the answer: the box must hold exactly that cut. Anything else —
 * part of the answer, the answer with more around it, another case — is
 * not it.
 * @param {{maxLength?: number}} [opts]
 */
export function holdsText(actual, wanted, { maxLength = 0 } = {}) {
  const a = tidy(actual);
  let w = tidy(wanted);
  if (!a || !w) return false;
  if (maxLength > 0 && String(wanted).length > maxLength) w = tidy(cutTo(wanted, maxLength));
  return a === w || samePhoneDigits(a, w) || sameNumber(a, w) || sameDate(a, w) || sameEmail(a, w);
}

/** An answer cut to a box's maximum length, as `writeText` types it (a phone keeps its last digits). */
function cutTo(value, max) {
  let v = String(value);
  if (max && v.length > max && /^[\d\s()+.-]+$/.test(v)) v = v.replace(/\D/g, "").slice(-max);
  return max ? v.slice(0, max) : v;
}

/** A choice's shown words are this very choice's: case and spaces aside, nothing else. */
export const sameChoice = (actual, label) => tidy(actual) !== "" && tidy(actual).toLowerCase() === tidy(label).toLowerCase();

/**
 * Can a person see this node? Not hidden (itself or by a parent), not
 * `display: none`, `visibility: hidden` or fully see-through. The browser's
 * own check where it has one; the computed style otherwise.
 */
function onShow(n) {
  if (n.closest?.('[hidden], [aria-hidden="true"]')) return false;
  if (typeof n.checkVisibility === "function") {
    try {
      if (!n.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    } catch {
      /* an older browser's checkVisibility: the styles below */
    }
  }
  // (Also where checkVisibility is missing or knows less: the styles themselves.)
  const view = n.ownerDocument?.defaultView;
  for (let p = n; p && p.nodeType === 1; p = p.parentElement) {
    // (Its own style attribute when the document has no window to compute one.)
    const s = view?.getComputedStyle?.(p) || p.style;
    if (s && (s.display === "none" || s.visibility === "hidden" || s.opacity === "0")) return false;
  }
  return true;
}

// Boxes made of several choices: their group (a fieldset, a radiogroup) is theirs alone.
const GROUP_KINDS = new Set(["radio", "buttons", "checkbox_list", "checkbox"]);
const CONTROLS_IN = "input:not([type=hidden]), select, textarea, [role=combobox], [contenteditable=true]";

/** The message on show among the elements `ids` name ("" when none). */
function errorText(el, ids, { anyText }) {
  const doc = el.ownerDocument;
  const root = el.getRootNode?.() || doc;
  for (const id of String(ids || "").split(/\s+/).filter(Boolean)) {
    const n = root.getElementById?.(id) || doc.getElementById(id);
    if (!n || !onShow(n)) continue;
    const text = tidy(n.textContent);
    if (!text) continue;
    const marked = n.getAttribute("role") === "alert" || /error|invalid/i.test(`${n.id} ${n.getAttribute("class") || ""}`);
    if (anyText || marked) return text;
  }
  return "";
}

/**
 * Does the site flag this box as not valid (spec 060)? `aria-invalid="true"`
 * on the box, one of its choices or — for a box made of choices (radios,
 * buttons, a checkbox list) — its group; or an error message on show that
 * the page ties to it (aria-errormessage; aria-describedby when the text it
 * points at is marked as an error). A typed box or a list inside a fieldset
 * is never blamed for a flag on the fieldset (that may be another box's),
 * nor for one on a wrapper it shares with other boxes. The site's own
 * message comes back with it, cut to 120 characters ("" when it shows none).
 * @returns {{invalid: boolean, message: string}}
 */
export function siteInvalid(field) {
  const el = field?.el;
  if (!el?.getAttribute) return { invalid: false, message: "" };
  const choices = GROUP_KINDS.has(field.kind);
  const group = choices ? el.closest?.('[role="radiogroup"], [role="group"], fieldset') || null : null;
  // Its own wrapper only: one holding other boxes too says nothing about this one.
  const mark = field.mark && (choices || field.mark.querySelectorAll?.(CONTROLS_IN).length <= 1) ? field.mark : null;
  const boxes = [...new Set([el, ...(field.options || []).map((o) => o.el), mark, group])].filter((n) => n?.getAttribute);
  const flagged = boxes.some((n) => n.getAttribute("aria-invalid") === "true");
  let message = "";
  for (const n of boxes) {
    message = errorText(n, n.getAttribute("aria-errormessage"), { anyText: true }) || errorText(n, n.getAttribute("aria-describedby"), { anyText: false });
    if (message) break;
  }
  if (!flagged && !message) return { invalid: false, message: "" };
  return { invalid: true, message: message.length > 120 ? `${message.slice(0, 119)}…` : message };
}

// ---- Text, text areas, editable boxes ------------------------------------

function writeText(field, [value]) {
  const el = field.el;
  if (field.kind === "editable") {
    el.focus();
    try {
      el.ownerDocument.execCommand("selectAll");
      if (!el.ownerDocument.execCommand("insertText", false, value)) throw new Error("no execCommand");
    } catch {
      el.textContent = value;
      fire(el, "InputEvent", "input", { data: value });
    }
  } else {
    // What the box held before: put back when the answer doesn't stick (085 E W5).
    const before = el.value ?? "";
    // Respect a field's max length (a phone box that takes 10 digits...).
    // A numbers-only box drops a phone's brackets, spaces and dashes, and
    // with them most of the number (091): it gets the digits alone.
    // Only a box that asks for a phone (091 review): a pay "75000.00", a
    // range "50000-60000" or a ZIP+4 in a numbers-only box is never run
    // together into another number.
    const digitsOnly = el.type === "number" && phoneBox(field) && PHONE_LIKE.test(tidy(value)) && digits(value).length >= 7;
    const v = cutTo(digitsOnly ? digits(value) : value, field.hints?.maxLength || 0);
    setNativeValue(el, v);
    // A page that drops a value set by script and keeps only typing (ADP's
    // sign-up and Personal Information boxes, spec 054: "The page didn't
    // take it"): typed in the way the browser types, then left.
    // Never typed into a code, password or card box (spec 055's check).
    const typable = !secretField(field);
    if (typable && !same(readField(field), v)) typeInto(el, v);
    // Still dropped (ADP's guest "Tell us about yourself", spec 056: set and
    // typed values both emptied, keys typed by hand kept): the only thing
    // a person's typing sends that the two ways above don't is its keys, so
    // it's typed key by key.
    // Only a short one-line value in a plain input box; else it stays "rejected".
    if (typable && el.tagName === "INPUT" && v.length <= TYPE_KEYS_MAX && !same(readField(field), v)) typeKeys(el, v);
    // Read back (085 E W5): the box doesn't hold the answer, or a phone holds
    // other digits around it (a picker's "+46" before it, the number twice):
    // the write didn't stick, so the box gets back what it held before and
    // the answer is the user's ("didn't stick"), never left garbled.
    const held = textHeld(field, value);
    if (!held.ok && readField(field) !== before) setNativeValue(el, before);
    return held;
  }
  return textHeld(field, value);
}

/**
 * A phone answer the box shows with other digits around it: the number twice
 * ("+465035550142(503) 555-0142") or another country's code before it
 * ("+46 503 555 0142"). The US "+1" a box adds in front is the same number.
 */
export function garbledPhone(actual, wanted) {
  if (!PHONE_LIKE.test(tidy(wanted))) return false;
  const a = digits(actual);
  const w = digits(wanted);
  // The national number read as an international one (085-E round 3,
  // Channable: the box put "+" before "5035550142" and read "+50…" as
  // another country): the same digits, but a code now in front that the
  // answer never had.
  if (a === w && w.length <= 10 && /^\s*\+/.test(String(actual ?? "")) && !/^\s*\+/.test(String(wanted ?? ""))) return true;
  // Part of the number (091, a fresh live page: a numbers-only box kept
  // "142" of "(503) 555-0142"): never the number. The same number without
  // the +1 the answer wrote in front still is.
  if (w.length >= 10 && a.length > 0 && a.length < w.length && w.includes(a) && w !== `1${a}`) return true;
  const i = w.length >= 7 ? a.lastIndexOf(w) : -1;
  if (i < 0 || a.length === w.length) return false;
  const rest = a.slice(0, i) + a.slice(i + w.length);
  return rest !== "1";
}

/** Does a typed box hold the answer now? {ok, actual, changed?}: the one check for every way it's written. */
function textHeld(field, value) {
  const actual = readField(field);
  // A rich-text box drops paragraph breaks from its text: compare without
  // any spacing at all, so a letter pasted whole counts as taken (spec 031).
  const squash = (s) => String(s ?? "").replace(/\s+/g, "").toLowerCase();
  const kept = field.kind === "editable" && squash(value).length > 0 && squash(actual) === squash(value);
  // A phone the box now reads as another number (085-E round 3: the same
  // digits under a code it put in front itself): never "filled".
  if (field.kind !== "editable" && garbledPhone(actual, cutTo(value, field.hints?.maxLength || 0))) return { ok: false, actual };
  // Filled means filled (spec 060): the box holds exactly the answer (cut to
  // the site's maximum length when it has one), never just "something".
  if (kept || holdsText(actual, value, { maxLength: field.kind === "editable" ? 0 : field.hints?.maxLength || 0 })) return { ok: true, actual };
  // A phone with other digits around it (085 E W5): not this answer.
  if (garbledPhone(actual, cutTo(value, field.hints?.maxLength || 0))) return { ok: false, actual };
  // Taken, but written another way by the site (another case, more around
  // it, part of it): it stays in the box and is the user's to check.
  if (same(actual, value)) return { ok: true, actual, changed: true };
  return { ok: false, actual };
}

/** Longest value typed key by key (a name, an email): a long answer never is. */
const TYPE_KEYS_MAX = 100;

/** A box Job Catcher may type into: never a password, a one-time code, or a locked box. */
function typableBox(el) {
  if (!el || el.readOnly || el.disabled || el.type === "password") return false;
  const ac = el.getAttribute?.("autocomplete") || "";
  return !/one-time-code|current-password|new-password|\bcc-(number|csc)\b/i.test(ac);
}

/**
 * Put text in a box the way the browser's own typing does (one insertText
 * edit: the page gets its usual beforeinput / input), then change and leave.
 * Only for a box that dropped a value set by script; never in a password box.
 */
export function typeInto(el, text) {
  if (!typableBox(el)) return false;
  const doc = el.ownerDocument;
  try {
    el.focus?.({ preventScroll: true });
    el.select?.();
    if (!doc.execCommand("insertText", false, text)) return false;
  } catch {
    return false;
  }
  fire(el, "Event", "change");
  fire(el, "FocusEvent", "blur", { bubbles: false });
  fire(el, "FocusEvent", "focusout");
  return true;
}

/**
 * Type text one key at a time, as a person does: keydown, keypress, the
 * character (the browser's own insertText edit), keyup — then change and
 * leave. A key the page refuses (its keydown cancelled) isn't typed. Only
 * for a box that dropped both other ways; never in a password box.
 */
export function typeKeys(el, text) {
  if (!typableBox(el) || el.tagName !== "INPUT" || String(text).length > TYPE_KEYS_MAX) return false;
  const doc = el.ownerDocument;
  try {
    el.focus?.({ preventScroll: true });
    el.select?.();
    // Start from empty, as select-and-type would.
    if (el.value && !doc.execCommand("delete")) setNativeValue(el, "", { blur: false });
  } catch {
    return false;
  }
  for (const ch of String(text)) {
    const code = ch.charCodeAt(0);
    const upper = ch.toUpperCase().charCodeAt(0);
    const keyCode = /[a-z]/i.test(ch) ? upper : /\d/.test(ch) ? code : 0;
    const opts = { key: ch, ...(keyCode ? { keyCode, which: keyCode } : {}) };
    if (!fire(el, "KeyboardEvent", "keydown", opts)) continue;
    fire(el, "KeyboardEvent", "keypress", { key: ch, charCode: code, keyCode: code, which: code });
    let typed = false;
    try {
      typed = doc.execCommand("insertText", false, ch);
    } catch {
      typed = false;
    }
    if (!typed) {
      const setter = nativeSetter(el);
      if (setter) setter.call(el, `${el.value}${ch}`);
      else el.value = `${el.value}${ch}`;
      fire(el, "InputEvent", "input", { data: ch, inputType: "insertText" });
    }
    fire(el, "KeyboardEvent", "keyup", opts);
  }
  fire(el, "Event", "change");
  fire(el, "FocusEvent", "blur", { bubbles: false });
  fire(el, "FocusEvent", "focusout");
  return true;
}

// ---- The write ladder (071 A) ----------------------------------------------
// A box is written in rungs, each tried only when the one before didn't
// stick (session.js climbs it, once per rung):
//   1 "set"    each kind's own writer above (the native setter and the
//              events a framework listens to; a text box's own fallbacks);
//   2 "typed"  typed like a person: focus, empty it, then per character
//              keydown → beforeinput → the character → input → keyup, then
//              change and leave — for a box the page keeps only when it saw
//              each key (a masked box, Workday's month / year parts);
//   3 "trusted" (071 B) keys and clicks the page can't tell from a
//              person's (isTrusted), sent by Chrome itself through the
//              "debugger" permission, after the user's yes (background/trusted.js): a
//              click into the box, select-all + delete, the answer typed key
//              by key; a list opened with a click, its exact choice clicked.
//              Only in this frame when it's the top one or the same site's
//              (a cross-site frame's place on screen can't be known here).
// The same strict check follows every rung; a box the site only flags as not
// valid is never climbed (it holds the answer: typing it again changes nothing).

/** Kinds the typed rung can write: one-line boxes, text areas, Workday's date parts. */
export const TYPED_KINDS = new Set(["text", "textarea", "spin"]);
/** Longest answer typed key by key (a letter-length text area is the most). */
const TYPED_MAX = 4000;
/** Rung 3's kinds: the typed ones, and lists. */
export const TRUSTED_KINDS = new Set([...TYPED_KINDS, "combobox", "buttons"]);
/** Can rung 3 write this box: a kind above, or a date picker typed into (072 D2b). */
export const trustedKind = (field) => TRUSTED_KINDS.has(field?.kind) || pickerDate(field);

/**
 * Rung 2: type the answer like a person, then the same check as rung 1.
 * Never in a password, code or card box, never a box that can't be typed in.
 * @returns {Promise<{ok: boolean, actual?: string, changed?: boolean, reason?: string}>}
 */
export function typeLikePerson(field, [value]) {
  return asWriter(field, () => typeLikePersonNow(field, value));
}

async function typeLikePersonNow(field, value) {
  const el = field.el;
  const setter = nativeSetter(el);
  if (!TYPED_KINDS.has(field.kind) || !setter || !typableBox(el) || secretField(field) || value == null || String(value).length > TYPED_MAX) return { ok: false, reason: "rejected" };
  const spin = field.kind === "spin";
  const n = Number.parseInt(String(value).trim(), 10);
  if (spin && !Number.isFinite(n)) return { ok: false, reason: "no_data" };
  const text = spin ? String(value).trim() : cutTo(value, field.hints?.maxLength || 0);
  try {
    el.focus?.({ preventScroll: true });
    el.select?.();
  } catch {
    /* not focusable */
  }
  // Emptied, as select-all and Delete would.
  if (el.value !== "") {
    setter.call(el, "");
    fire(el, "InputEvent", "input", { inputType: "deleteContentBackward" });
  }
  for (const ch of String(text)) {
    const code = ch.charCodeAt(0);
    const keyCode = /[a-z]/i.test(ch) ? ch.toUpperCase().charCodeAt(0) : /\d/.test(ch) ? code : 0;
    const opts = { key: ch, ...(keyCode ? { keyCode, which: keyCode } : {}) };
    // A key the page takes over (its keydown or beforeinput cancelled) is the page's to put in.
    if (fire(el, "KeyboardEvent", "keydown", opts) && fire(el, "InputEvent", "beforeinput", { data: ch, inputType: "insertText" })) {
      setter.call(el, `${el.value}${ch}`);
      fire(el, "InputEvent", "input", { data: ch, inputType: "insertText" });
    }
    fire(el, "KeyboardEvent", "keyup", opts);
  }
  fire(el, "Event", "change");
  fire(el, "FocusEvent", "blur", { bubbles: false });
  fire(el, "FocusEvent", "focusout");
  // Read once the page has drawn it, as rung 1 does.
  await sleep(40);
  return spin ? spinHeld(el, n) : textHeld(field, value);
}

// ---- Rung 3: Chrome's own keys and clicks (071 B) ---------------------------
// The content script never sends input itself: it asks the background
// (`driver.run`, set by autofill.entry.js), which sends it through Chrome's
// debugger protocol while one fill press runs. Here: which box, where it is on
// the screen, and that it really is the one under the pointer / in focus —
// a click or a key never lands anywhere else:
//   - the box is scrolled into view at once and must sit still for two
//     frames; the element under the point must be the box (or a drawn part
//     of its own box), and in every same-site parent the point must land on
//     the frame itself (nothing drawn over it); never while the page is
//     pinch-zoomed;
//   - keys go one per request, each only while the box (and each parent's
//     frame) is the one in focus;
//   - a real click by the user elsewhere while it drives is stopped and ends
//     rung 3 for the press (`guardTrusted`);
//   - never a line break or a tab typed for real (in a one-line box a real
//     Enter submits the form): a one-line box gets spaces, a text area with
//     several lines is left to the rungs below;
//   - one box at a time (`chain`), and the background takes one request at a
//     time per tab.

/** The longest answer typed this way (a date part, a name, a short answer). */
export const TRUSTED_MAX = 300;
let driver = null;
let trustedUntil = 0;
/** What rung 3 is driving: {box, wrap, target} — the box, its list's control, what a click aims at. */
let driving = null;
let chain = Promise.resolve();

/** Set how rung 3 reaches the background: {run(ops) → Promise<{ok, reason?}>}; null: no rung 3. */
export function setTrustedDriver(d) {
  driver = d || null;
}

/** Are Chrome's own (trusted) keys and clicks being sent right now (or just were)? */
export function trustedNow() {
  return Date.now() < trustedUntil;
}

/** Is this trusted event Job Catcher's own (rung 3, on the box it's driving)?
 * The page script's "the user did this" listeners ask, as they ask `writingNow`
 * — an event anywhere else is still the user's. */
export function trustedFor(node) {
  if (!trustedNow() || !driving || !node) return false;
  return [driving.box, driving.wrap, driving.target].some((t) => t && within(t, node));
}

// Chrome's input stopped for this press: the user's Cancel on Chrome's bar
// ("refused"), it couldn't attach, or the user clicked elsewhere while it
// drove — no box tries it again until the next press.
let stopped = false;

/** Did rung 3 stop for this press (the user said no on Chrome's bar, or it couldn't start)? */
export function trustedStopped() {
  return stopped;
}

/** A new press: rung 3 may be tried again. */
export function resetTrusted() {
  stopped = false;
  driving = null;
}

/**
 * The capture guard (autofill.entry.js puts it on the window, first of all
 * listeners): while rung 3 drives, a trusted pointer press or click that isn't
 * on what it aims at is the user's own — stopped before the page sees it, and
 * rung 3 ends for this press.
 */
export function guardTrusted(e) {
  if (!e.isTrusted || !trustedNow() || !driving) return;
  const t = e.composedPath?.()[0] || e.target;
  const aim = driving.target || driving.box;
  if (aim && t && (within(aim, t) || hitsTarget(aim, t))) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  stopped = true;
}

async function drive(ops) {
  if (!driver || stopped) return { ok: false, reason: "failed" };
  trustedUntil = Date.now() + 60_000;
  let res;
  try {
    res = (await driver.run(ops)) || { ok: false, reason: "failed" };
  } catch {
    res = { ok: false, reason: "failed" };
  } finally {
    trustedUntil = Date.now() + 400;
  }
  if (!res.ok && res.reason !== "invalid") stopped = true;
  // The user clicked elsewhere while it drove (`guardTrusted`): over for this press.
  return stopped ? { ok: false, reason: res.reason || "refused" } : res;
}

/** This frame and each same-site frame above it, up to the tab: [{fe, parent}], or null inside another site's frame. */
function frameChain(w) {
  const out = [];
  try {
    for (let n = 0; w && w !== w.top && n < 10; n++) {
      const fe = w.frameElement;
      if (!fe) return null; // another site's frame
      out.push({ fe, parent: w.parent });
      w = w.parent;
    }
    return w && w === w.top ? out : null;
  } catch {
    return null;
  }
}

/** Can rung 3 reach this box: the top frame, or a frame of the same site? */
export function trustedReach(el) {
  return !!el?.isConnected && !!frameChain(win(el));
}

/**
 * A point of this frame in the tab's viewport — only when, in each parent,
 * the point lands on this frame's own element (no banner or pop-up of the
 * parent page over it). Null otherwise.
 */
export function pointInTab(el, x, y) {
  const links = frameChain(win(el));
  if (!links) return null;
  for (const { fe, parent } of links) {
    const r = fe.getBoundingClientRect();
    const cs = parent.getComputedStyle?.(fe) || {};
    x += r.left + fe.clientLeft + (Number.parseFloat(cs.paddingLeft) || 0);
    y += r.top + fe.clientTop + (Number.parseFloat(cs.paddingTop) || 0);
    if (parent.document && hitAt(parent.document, x, y) !== fe) return null;
  }
  return { x, y };
}

const FORM_CONTROL = "input:not([type=hidden]), select, textarea, button, a[href], [role=button], [role=combobox], [role=option], [contenteditable=true]";

/** Is `inner` inside `outer`, across shadow roots? */
function within(outer, inner) {
  for (let n = inner; n; n = n.parentNode || n.host) if (n === outer) return true;
  return false;
}

/** The element under a point of this frame, inside shadow roots too. */
function hitAt(doc, x, y) {
  let n = doc.elementFromPoint?.(x, y) || null;
  for (let i = 0; n?.shadowRoot && i < 10; i++) {
    const m = n.shadowRoot.elementFromPoint?.(x, y);
    if (!m || m === n) break;
    n = m;
  }
  return n;
}

/** Is the element under the point the target, or a part of its own box
 * (Workday draws a month box's number beside it) — never another control,
 * never a label that belongs to another control. */
export function hitsTarget(target, hit) {
  if (!hit) return false;
  if (within(target, hit)) return true;
  if (hit.matches?.(FORM_CONTROL)) return false;
  const label = hit.closest?.("label");
  const owner = label && (label.control || (label.htmlFor ? label.ownerDocument?.getElementById?.(label.htmlFor) : null));
  if (owner && owner !== target && !within(target, owner)) return false;
  // A drawn part beside the box: their nearest shared parent holds no other control.
  let box = target.parentElement;
  for (let i = 0; box && i < 3; i++, box = box.parentElement) {
    if (!within(box, hit)) continue;
    const controls = [...box.querySelectorAll(FORM_CONTROL)].filter((c) => c !== target && !within(target, c));
    return controls.length === 0;
  }
  return false;
}

/** The next drawn frame (or a moment, in a tab Chrome isn't drawing). */
function nextFrame(w) {
  return new Promise((r) => {
    let done = false;
    const go = () => {
      if (!done) {
        done = true;
        r();
      }
    };
    try {
      w.requestAnimationFrame?.(go);
    } catch {
      /* none */
    }
    setTimeout(go, 50);
  });
}

/** Where the element is once it has sat still for two frames; null while it still moves. */
async function stillRect(el) {
  const w = win(el);
  await nextFrame(w);
  await nextFrame(w);
  const a = el.getBoundingClientRect?.();
  await nextFrame(w);
  await nextFrame(w);
  const b = el.getBoundingClientRect?.();
  if (!a || !b) return null;
  return ["left", "top", "width", "height"].every((k) => Math.abs(a[k] - b[k]) < 0.5) ? b : null;
}

/** A trusted click in the middle of an element, once it's in view, still, and really the one there. */
async function trustedClick(el, { says = "" } = {}) {
  const w = win(el);
  // Pinch-zoomed: the page's numbers and the screen's don't match.
  const vv = w.top?.visualViewport;
  if (vv && Math.abs((vv.scale ?? 1) - 1) > 0.01) return false;
  try {
    el.scrollIntoView?.({ block: "center", inline: "nearest", behavior: "instant" });
  } catch {
    /* fine */
  }
  const r = await stillRect(el);
  if (!r || r.width < 1 || r.height < 1) return false;
  // A list row redrawn while it scrolled into view now says another choice (089): never clicked.
  if (says && !sameChoice(textOf(el), says)) return false;
  const lx = r.left + r.width / 2;
  const ly = r.top + r.height / 2;
  if (!hitsTarget(el, hitAt(el.ownerDocument, lx, ly))) return false;
  const p = pointInTab(el, lx, ly);
  if (!p) return false;
  const top = w.top;
  if (p.x < 0 || p.y < 0 || p.x >= (top.innerWidth || Infinity) || p.y >= (top.innerHeight || Infinity)) return false;
  if (driving) driving.target = el;
  return (await drive([{ op: "click", x: Math.round(p.x), y: Math.round(p.y) }])).ok;
}

/** The element in focus, inside shadow roots too. */
function focused(doc) {
  let a = doc.activeElement;
  for (let i = 0; a?.shadowRoot?.activeElement && i < 10; i++) a = a.shadowRoot.activeElement;
  return a;
}

/** Is `el` the box in focus — in its own document and, frame by frame, up to the tab? */
function inFocus(el) {
  if (focused(el.ownerDocument) !== el) return false;
  const links = frameChain(win(el));
  return !!links && links.every(({ fe, parent }) => parent.document?.activeElement === fe);
}

/** Make sure `el` is the box in focus (a trusted key goes wherever focus is). */
function focusOn(el) {
  if (!inFocus(el)) {
    try {
      el.focus?.({ preventScroll: true });
    } catch {
      /* not focusable */
    }
  }
  return inFocus(el);
}

/** Text that may be typed for real into this box: one line (spaces for line
 * breaks and tabs) — or null for a text area whose answer has several lines. */
function typedText(el, text) {
  const t = String(text ?? "");
  if (!/[\r\n\t]/.test(t)) return t;
  return el?.tagName === "TEXTAREA" ? null : t.replace(/\r\n|[\r\n\t]/g, " ");
}

/** Empty a box and type text into it with trusted keys, one key per request,
 * each only while the box is still the one in focus. */
async function trustedType(el, text) {
  const t = typedText(el, text);
  if (t == null || !focusOn(el)) return false;
  if (String(el.value ?? "") !== "" && !(await drive([{ op: "clear" }])).ok) return false;
  for (const ch of t) {
    // The page moved the focus mid-typing: the rest never goes anywhere else.
    if (!inFocus(el)) return false;
    if (!(await drive([{ op: "type", text: ch }])).ok) return false;
  }
  return true;
}

/** How a list is worked with Chrome's own input: a click opens it, keys search it, a click picks. */
const TRUSTED_IO = {
  open: async (field) => {
    const el = field.el;
    if (await trustedClick(el)) return true;
    // A box covered by its own drawn choice (react-select's chosen text): its control.
    const box = el.tagName === "INPUT" ? comboBox(el) : null;
    return !!box && box !== el && (await trustedClick(box));
  },
  key: async (el, k) => focusOn(el) && (await drive([{ op: "key", key: k }])).ok,
  type: (el, text) => trustedType(el, text),
  // A row is clicked only while it still says the choice it said when picked (089).
  click: (el) => trustedClick(el, { says: tidy(textOf(el)) }),
};

/**
 * Rung 3: the answer put in with Chrome's own keys and clicks, then the same
 * check as the rungs below. Typed boxes: clicked into, emptied, typed key by
 * key (a date part's digits as a person types them), left. Lists: opened with
 * a click, typed into to search when they search, and the ONE choice the
 * strict matcher picks clicked — never another, never a guess. One box at a
 * time, from the focus check to the last key.
 * @returns {Promise<{ok: boolean, actual?: string, changed?: boolean, reason?: string}>}
 */
export function writeTrusted(field, values) {
  const run = chain.then(() => asWriter(field, () => writeTrustedNow(field, values)));
  chain = run.catch(() => {});
  return run;
}

async function writeTrustedNow(field, values) {
  const el = field.el;
  if (!driver || stopped || !trustedKind(field) || secretField(field) || !trustedReach(el)) return { ok: false, reason: "rejected" };
  const wrap = el.tagName === "INPUT" ? comboBox(el) : null;
  driving = { box: el, wrap: wrap && wrap !== el ? wrap : null, target: null };
  // Attached first (Chrome's bar shows and moves the page), then measured.
  if (!(await drive([{ op: "attach" }])).ok) return { ok: false, reason: "rejected" };
  if (field.kind === "combobox") {
    if (!values?.length) return { ok: false, reason: "no_data" };
    return writeCombo(field, values, { io: TRUSTED_IO });
  }
  if (field.kind === "buttons") return trustedButtons(field, values);
  // A date picker takes the date typed as it shows one (072 D2b).
  const picker = pickerDate(field) ? pickerAnswer(field, values?.[0]) : null;
  if (picker && !picker.text) return { ok: false, reason: picker.reason, ...(picker.note ? { note: picker.note } : {}) };
  const value = picker ? picker.text : values?.[0];
  if (!typableBox(el) || value == null || field.place) return { ok: false, reason: "rejected" };
  const spin = field.kind === "spin";
  const n = Number.parseInt(String(value).trim(), 10);
  if (spin && !Number.isFinite(n)) return { ok: false, reason: "no_data" };
  const text = typedText(el, spin ? String(value).trim() : cutTo(value, field.hints?.maxLength || 0));
  if (text == null || !text.trim() || text.length > TRUSTED_MAX) return { ok: false, reason: "rejected" };
  // Clicked into, as a person does (Workday's date part takes focus on a
  // click); a box under something else is focused instead — never a click elsewhere.
  await trustedClick(el);
  if (stopped || !(await trustedType(el, text))) return { ok: false, reason: "rejected" };
  // Its calendar closed, as a person does: Escape.
  // (Only while its calendar shows: an Escape with none open could close a pop-up window.)
  if (picker && calendarOpen(el, field) && focusOn(el)) await drive([{ op: "key", key: "Escape" }]);
  // Left, as a person moving on: the page keeps (or drops) it on leaving.
  try {
    if (focused(el.ownerDocument) === el) el.blur?.();
  } catch {
    /* fine */
  }
  await sleep(60);
  if (picker) return pickerHeld(field, picker);
  return spin ? spinHeld(el, n) : textHeld(field, text === String(value) ? value : text);
}

/**
 * Rung 3 for pressable buttons (073: a Yes/No that takes only a person's
 * click): the ONE answer the strict matcher picks, clicked with Chrome's own
 * click — never one only the user chooses, never one already chosen (a
 * second press un-chooses it) — then read back as rung 1 reads it.
 */
async function trustedButtons(field, values) {
  const options = field.options || [];
  const i = firstMatch(values || [], options, { strictOnly: true });
  if (i < 0) return { ok: false, reason: "no_option" };
  if (!field.sensitiveOk && untouchableChoice(options[i].label, field.kind, field.question)) return { ok: false, reason: "consent" };
  const pick = options[i].el;
  if (!pressed(pick) && (stopped || !(await trustedClick(pick)))) return { ok: false, reason: "rejected" };
  await until(() => pressed(pick), CHOICE_SETTLE_MS);
  const actual = readField(field);
  return sameChoice(actual, options[i].label) ? { ok: true, actual } : { ok: false, reason: "rejected", actual };
}

// ---- Place boxes that suggest as you type (0.55.1) -------------------------
// Lever's "Current location", a Google Places box: the place is typed, then
// the suggestion that is it is picked. None shows: the typed words stay and
// the box is "check this" (`unsure`), never a guess at another place.

const SUGGEST_BOX = '.dropdown-results, [role="listbox"], .pac-container';
const SUGGESTION = '[role="option"], .pac-item, .dropdown-results > *';
export const SUGGEST_WAITS = { ms: 2500, stepMs: 80 };

/** The list a place box shows its suggestions in, or null. */
export function suggestBoxOf(input) {
  if (input?.tagName !== "INPUT") return null;
  const root = input.getRootNode?.() || input.ownerDocument;
  const ids = [input.getAttribute("aria-controls"), input.getAttribute("aria-owns")].flatMap((v) => String(v || "").split(/\s+/)).filter(Boolean);
  for (const id of ids) {
    const n = root.getElementById?.(id) || input.ownerDocument.getElementById(id);
    if (n) return n;
  }
  let n = input.parentElement;
  for (let i = 0; n && i < 3; i++, n = n.parentElement) {
    const box = n.querySelector(SUGGEST_BOX);
    if (box && !box.contains(input)) return box;
  }
  return null;
}

function suggestionsIn(box) {
  const scope = box.matches(SUGGEST_BOX) ? box.parentElement || box : box;
  return [...scope.querySelectorAll(SUGGESTION)].filter((el) => shown(el) && textOf(el));
}

/**
 * Does a suggestion name this place? Its own name first ("Maplewood" of
 * "Maplewood, OR"), and every region after it too, in any of its forms
 * ("OR" / "Oregon", "USA" / "United States") as whole words: never
 * "Maplewood, Maine" for Maplewood, OR. Null when there's no place name.
 */
export function placeMatcher(value) {
  const parts = String(value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const place = norm(parts[0] || "");
  if (!place) return null;
  const regions = parts.slice(1).map((p) => [...new Set([p, ...stateForms(p), ...countryForms(p)])].map(norm).filter(Boolean));
  return (text) => {
    // The suggestion's own place name is exactly it ("Harborview Heights" isn't Harborview).
    if (norm(String(text ?? "").split(",")[0]) !== place) return false;
    const words = ` ${norm(text)} `;
    return regions.every((forms) => forms.some((f) => words.includes(` ${f} `)));
  };
}

/**
 * Does a dropdown's choice name the user's place (053)? `candidates`: the
 * place's wordings ("Maplewood, OR", "Maplewood, Oregon", "Maplewood"). The
 * choice's own town name must be the town ("Maplewood Heights" isn't), its
 * wording aside ("Maplewood, OR", "Maplewood (OR)", "Maplewood OR").
 * When the place has a state, the choice must name that state too —
 * "Maplewood, Maine" is never Maplewood, OR — or be just the town's name.
 * With no state known, the town alone decides ("London, England, United
 * Kingdom" for London).
 */
export function placeFits(candidates) {
  const list = candidates.map((c) => String(c ?? "").trim()).filter(Boolean);
  const split = (c) => c.split(/[,()]/).map((s) => s.trim()).filter(Boolean);
  const withRegion = list.filter((c) => split(c).length > 1);
  const towns = [...new Set(list.map((c) => norm(split(c)[0] || "")).filter(Boolean))];
  // The choice's town part: before its first comma or bracket, a trailing
  // region word taken off ("Maplewood OR" → "maplewood").
  const regionWords = new Set(withRegion.flatMap((c) => split(c).slice(1).flatMap((p) => [p, ...stateForms(p), ...countryForms(p)])).map(norm));
  const townOf = (label) => {
    const first = norm(split(String(label ?? ""))[0] || "");
    if (towns.includes(first)) return first;
    const words = first.split(" ");
    for (let n = words.length - 1; n > 0; n--) {
      if (regionWords.has(words.slice(n).join(" ")) && towns.includes(words.slice(0, n).join(" "))) return words.slice(0, n).join(" ");
    }
    return "";
  };
  if (!withRegion.length) return (label) => !!townOf(label);
  const regions = withRegion.map((c) => split(c).slice(1).map((p) => [...new Set([p, ...stateForms(p), ...countryForms(p)])].map(norm).filter(Boolean)));
  return (label) => {
    const town = townOf(label);
    if (!town) return false;
    if (norm(label) === town) return true; // just the town's name
    const words = ` ${norm(label)} `;
    return regions.some((rs) => rs.every((forms) => forms.some((f) => words.includes(` ${f} `))));
  };
}

async function writeTypeahead(field, [value]) {
  const el = field.el;
  const box = suggestBoxOf(el);
  try {
    el.focus?.({ preventScroll: true });
  } catch {
    /* fine */
  }
  setNativeValue(el, String(value), { blur: false });
  // Some boxes search only when a key goes down (Lever's "Current location"
  // listens to keydown, never to input: with no key its search never ran and
  // the box emptied itself when left, 071 B). The last character's key, as
  // the last key a person typed would be — never Enter or an arrow.
  const last = String(value).slice(-1);
  if (last) {
    const code = /[a-z]/i.test(last) ? last.toUpperCase().charCodeAt(0) : /\d/.test(last) ? last.charCodeAt(0) : 0;
    const opts = { key: last, ...(code ? { keyCode: code, which: code } : {}) };
    fire(el, "KeyboardEvent", "keydown", opts);
    fire(el, "KeyboardEvent", "keyup", opts);
  }
  const fits = placeMatcher(value);
  let pick = null;
  const end = Date.now() + SUGGEST_WAITS.ms;
  while (fits && !pick && Date.now() < end) {
    await sleep(SUGGEST_WAITS.stepMs);
    pick = suggestionsIn(box).find((o) => fits(textOf(o))) || null;
  }
  if (pick) {
    pointerClick(pick);
    await sleep(SUGGEST_WAITS.stepMs);
    const actual = readField(field);
    if (actual.trim()) return { ok: true, actual };
  }
  fire(el, "FocusEvent", "blur", { bubbles: false });
  fire(el, "FocusEvent", "focusout");
  const actual = readField(field);
  return { ok: same(actual, value), actual, unsure: true };
}

// ---- Dates ---------------------------------------------------------------

function toDate(value, now = new Date()) {
  const s = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return new Date(`${s.slice(0, 10)}T12:00:00`);
  // A notice period ("2 weeks", "30 days", "1 month", "immediately") → the date.
  if (/^(immediately|asap|now|right away)$/i.test(s)) return now;
  const m = /^(\d+)\s*(day|week|month)s?\b/i.exec(s);
  if (m) {
    const d = new Date(now);
    const n = Number(m[1]);
    if (/day/i.test(m[2])) d.setDate(d.getDate() + n);
    else if (/week/i.test(m[2])) d.setDate(d.getDate() + 7 * n);
    else d.setMonth(d.getMonth() + n);
    return d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function writeDate(field, [value]) {
  const d = toDate(value);
  if (!d) return { ok: false, reason: "no_data" };
  const p2 = (n) => String(n).padStart(2, "0");
  const iso = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const v = field.kind === "month" ? iso.slice(0, 7) : iso;
  setNativeValue(field.el, v);
  const actual = readField(field);
  return { ok: actual === v, actual };
}

// ---- Any box, never seen before (085 B1) ----------------------------------
// With the answer matcher's switch on (scan.js `universal`). Each writer reads
// back what the page holds; one that doesn't hold returns not ok, and fillOne
// puts the box back (snapshot / restore below) and lists it for the user.

const TYPED_IN = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea";

/**
 * An input's own suggestion list (never a <datalist>): the one it points at
 * (aria-controls / aria-owns), or an empty one drawn in the wrapper that
 * holds this box alone. Never a list that already shows choices before
 * anything is typed (an always-open list elsewhere in the form).
 */
const NEVER_SEARCHED = new Set(["tel", "email", "url", "number"]);

/** Does another control say this list is its own (aria-controls / aria-owns)? */
function ownedByAnother(box, el) {
  if (!box.id) return false;
  const root = el.getRootNode?.() || el.ownerDocument;
  for (const o of root.querySelectorAll?.("[aria-controls], [aria-owns]") || []) {
    if (o === el) continue;
    const ids = `${o.getAttribute("aria-controls") || ""} ${o.getAttribute("aria-owns") || ""}`.split(/\s+/);
    if (ids.includes(box.id)) return true;
  }
  return false;
}

function ownSuggestions(el) {
  if (el?.tagName !== "INPUT" || el.hasAttribute("list")) return null;
  // 091 FR-810: a phone, email, link or number box is typed, never searched.
  // (A phone's country picker draws an empty list beside it: not the phone's.)
  if (NEVER_SEARCHED.has(String(el.getAttribute("type") || "").toLowerCase()) || /^(?:tel|email|url)/.test(String(el.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).pop() || "")) return null;
  const root = el.getRootNode?.() || el.ownerDocument;
  const ids = [el.getAttribute("aria-controls"), el.getAttribute("aria-owns")].flatMap((v) => String(v || "").split(/\s+/)).filter(Boolean);
  for (const id of ids) {
    const n = root.getElementById?.(id) || el.ownerDocument.getElementById(id);
    if (n && (n.matches(SUGGEST_BOX) || n.querySelector(SUGGEST_BOX))) return n;
  }
  let n = el.parentElement;
  for (let i = 0; n && i < 2; i++, n = n.parentElement) {
    if (n.matches("form, fieldset, body") || n.querySelectorAll(TYPED_IN).length > 1) break;
    const box = n.querySelector(SUGGEST_BOX);
    if (box && !box.contains(el) && !suggestionsIn(box).length && !ownedByAnother(box, el)) return box;
  }
  return null;
}

/**
 * A box that searches as you type and shows suggestions (a school, a
 * company, a skill: not only places). The answer is typed, and only a
 * suggestion that IS the answer (its words, case and spaces aside; else the
 * strict option match) is picked, then read back. Suggestions that show and
 * none of them the answer: what was typed is taken out, the box is the
 * user's ("no_option"). No suggestions at all: a plain box after all, its
 * typed answer read back like any other and marked to check.
 */
async function writeSuggestPick(field, candidates) {
  const el = field.el;
  const box = ownSuggestions(el);
  const value = String(candidates[0] ?? "");
  const before = new Set(suggestionsIn(box));
  try {
    el.focus?.({ preventScroll: true });
  } catch {
    /* fine */
  }
  setNativeValue(el, value, { blur: false });
  // Its search may run only when a key goes down (Lever's, 071 B): the last character's key.
  const last = value.slice(-1);
  if (last) {
    const code = /[a-z]/i.test(last) ? last.toUpperCase().charCodeAt(0) : /\d/.test(last) ? last.charCodeAt(0) : 0;
    const opts = { key: last, ...(code ? { keyCode: code, which: code } : {}) };
    fire(el, "KeyboardEvent", "keydown", opts);
    fire(el, "KeyboardEvent", "keyup", opts);
  }
  // Only suggestions this typing brought: never a choice that showed before.
  const fresh = () => suggestionsIn(box).filter((o) => !before.has(o));
  let options = [];
  const end = Date.now() + SUGGEST_WAITS.ms;
  while (!options.length && Date.now() < end) {
    await sleep(SUGGEST_WAITS.stepMs);
    options = fresh();
  }
  const leave = () => {
    fire(el, "FocusEvent", "blur", { bubbles: false });
    fire(el, "FocusEvent", "focusout");
  };
  if (!options.length) {
    leave();
    const held = textHeld(field, value);
    return held.ok ? { ...held, unsure: true } : held;
  }
  // The list as it settles (a search answers in steps): read once more.
  await sleep(SUGGEST_WAITS.stepMs);
  options = fresh().length ? fresh() : options;
  const labels = options.map((o) => textOf(o));
  const said = candidates.map((c) => String(c ?? "")).filter(Boolean);
  let i = labels.findIndex((l) => said.some((c) => sameChoice(l, c)));
  if (i < 0) i = firstMatch(said, labels.map((label) => ({ label })), { strictOnly: true });
  if (i < 0) {
    // None is the answer: what was typed is taken out, never left as if chosen.
    key(el, "Escape");
    setNativeValue(el, "");
    return { ok: false, reason: "no_option", actual: readField(field) };
  }
  pointerClick(options[i]);
  await sleep(SUGGEST_WAITS.stepMs);
  leave();
  const actual = readField(field);
  if (sameChoice(actual, labels[i]) || said.some((c) => holdsText(actual, c))) return { ok: true, actual };
  // Picked, and the box doesn't show it: never typed again (that would skip the pick).
  return { ok: false, reason: "didnt_stick", actual };
}

/** What a piece of a box no driver works shows, only to tell it's not empty. */
function pieceValue(el) {
  if (el.tagName === "INPUT") return el.value || "";
  const role = el.getAttribute("role") || "";
  // A slider always has a value: it never says the user set it.
  if (role === "slider") return "";
  if (role === "spinbutton") return el.hasAttribute("aria-valuenow") ? el.getAttribute("aria-valuetext") || el.getAttribute("aria-valuenow") || "" : "";
  return (el.textContent || "").trim();
}

// ---- A date asked in parts (085 B1: drivers/splitDate.js) ------------------
// Month, day and year boxes (lists or typed) written one by one, each by
// its own words: a list's choice by its label exactly ("March", "Mar", "03",
// "3"), a typed box in its width ("03", "2026" or "26"). Then every part is
// read back; one that doesn't hold fails the date, and fillOne puts every
// part back (snapshot / restore). A part the answer doesn't have (a day for
// "2024-03") is never made up: the date is left for the user.

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad2 = (n) => String(n).padStart(2, "0");

/** The number a date part shows (0 when none): a month by its name or number, a day, a year (2 digits: this century). */
function partNumber(part, name) {
  const el = part.el;
  let t = "";
  if (el.tagName === "SELECT") {
    const o = el.options[el.selectedIndex];
    t = o ? tidy(o.textContent) : "";
  } else t = tidy(el.value);
  if (name === "month") return monthOf(t);
  if (name === "day") return /^\d{1,2}$/.test(t) && +t >= 1 && +t <= 31 ? +t : 0;
  if (/^\d{4}$/.test(t)) return +t;
  return /^\d{2}$/.test(t) ? 2000 + +t : 0;
}

/** Write one part; true when it then shows that number. */
function putPart(part, name, n) {
  const el = part.el;
  if (el.tagName === "SELECT") {
    const forms = (name === "month" ? [MONTH_NAMES[n - 1], MONTH_NAMES[n - 1].slice(0, 3), pad2(n), String(n)] : name === "day" ? [String(n), pad2(n)] : [String(n)]).map((f) => f.toLowerCase());
    const options = [...el.options];
    const i = options.findIndex((o) => forms.includes(tidy(o.textContent).toLowerCase().replace(/\.$/, "")));
    if (i < 0) return false;
    const setter = nativeSetter(el);
    if (setter) setter.call(el, options[i].value);
    el.selectedIndex = i;
    fire(el, "Event", "input");
    fire(el, "Event", "change");
    fire(el, "FocusEvent", "focusout");
  } else {
    const short = part.maxLength === 2 || /^\W*yy\W*$/i.test(part.placeholder || "");
    const text = name === "year" ? (short ? pad2(n % 100) : String(n)) : part.maxLength === 1 ? String(n) : pad2(n);
    setNativeValue(el, text);
    if (tidy(el.value) !== text) typeInto(el, text);
  }
  return partNumber(part, name) === n;
}

/** What a date in parts holds, as one date ("2026-12-08", "2026-12"), a partial one with gaps, or "". */
function partsDate(field) {
  const parts = field.parts;
  const n = Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, partNumber(p, k)]));
  const raw = Object.values(parts).some((p) => (p.el.tagName === "SELECT" ? !!p.el.value && !isPlaceholderOption(tidy(p.el.options[p.el.selectedIndex]?.textContent)) : !!tidy(p.el.value)));
  if (!n.month && !n.day && !n.year) return raw ? "?" : "";
  const y = n.year ? String(n.year) : "YYYY";
  const m = parts.month ? (n.month ? pad2(n.month) : "MM") : "";
  const d = parts.day ? (n.day ? pad2(n.day) : "DD") : "";
  return [y, m, d].filter(Boolean).join("-");
}

function restoreParts(field, snap) {
  for (const [k, was] of Object.entries(snap.parts)) {
    const el = field.parts[k]?.el;
    if (!el) continue;
    if (el.tagName === "SELECT") {
      const setter = nativeSetter(el);
      if (setter) setter.call(el, el.options[was.index]?.value ?? "");
      el.selectedIndex = was.index;
      fire(el, "Event", "input");
      fire(el, "Event", "change");
    } else setNativeValue(el, was.value || "");
  }
  return true;
}

async function writeSplitDate(field, [value]) {
  const v = String(value ?? "").trim();
  // A month and year ("2024-03") or a year alone: the parts it doesn't say are never made up.
  const ym = /^(\d{4})-(\d{2})$/.exec(v);
  const yOnly = /^(\d{4})$/.exec(v);
  const d = ym ? new Date(+ym[1], +ym[2] - 1, 1) : yOnly ? new Date(+yOnly[1], 0, 1) : toDate(v);
  if (!d) return { ok: false, reason: "no_data" };
  const parts = field.parts;
  if ((parts.day && (ym || yOnly)) || (parts.month && yOnly)) return { ok: false, reason: "no_data" };
  const want = { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
  for (const [name, part] of Object.entries(parts)) {
    if (!putPart(part, name, want[name])) return { ok: false, reason: "rejected", actual: readField(field) };
  }
  // Read once the page has drawn it: every part must still say it.
  await sleep(40);
  if (!Object.entries(parts).every(([name, part]) => partNumber(part, name) === want[name])) return { ok: false, reason: "rejected", actual: readField(field) };
  const fromNotice = NOTICE.test(v);
  return { ok: true, actual: readField(field), ...(fromNotice ? { note: `Worked out from your notice period (${v}): check it.` } : {}) };
}

// ---- Date pickers (072 D2b): react-datepicker ------------------------------
// A text box that takes a date typed in its own format (read from its
// placeholder, drivers/reactDatepicker.js) and opens a calendar. Set as a
// script does; not taken: typed like a person; then its calendar closed
// (Escape) and the box left. Filled only when it shows EXACTLY what was
// typed: never a day and month swapped. A box that doesn't say its format
// and a date that reads both ways (4 March / April 3) is left for the user.
// Rung 3 types it with Chrome's own keys when neither took (`writeTrustedNow`).

/** Is this a date picker box typed into (react-datepicker; any box that says its format, 085 B1)? */
export function pickerDate(field) {
  return field?.kind === "date" && (reactDatepicker.detect(field.el) || (!!field.typedDate && typedDate.detect(field.el)));
}

const NOTICE = /^(immediately|asap|now|right away)$|^\d+\s*(day|week|month)s?\b/i;

/**
 * What a picker gets for this answer: {text, note?} — the date in the box's
 * own format ("2 weeks" → the date then, said in `note`) — or {reason, note?}
 * when it can't be written safely.
 */
function pickerAnswer(field, value) {
  const d = toDate(value);
  if (!d) return { reason: "no_data" };
  const format = pickerFormat(field.el);
  if (!format && swappable(d)) {
    const said = d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
    return { reason: "date_order", note: `This date box doesn't say whether the day or the month comes first: enter ${said} yourself.` };
  }
  const fromNotice = NOTICE.test(String(value ?? "").trim());
  return { text: pickerText(d, format), ...(fromNotice ? { note: `Worked out from your notice period (${String(value).trim()}): check it.` } : {}) };
}

/** Does a picker show exactly what was typed? {ok, actual, note?}. */
function pickerHeld(field, answer) {
  const actual = readField(field);
  return tidy(actual) === answer.text ? { ok: true, actual, ...(answer.note ? { note: answer.note } : {}) } : { ok: false, reason: "rejected", actual };
}

/** The pop-ups a box names as its own (aria-controls / aria-owns ids). */
function ownPopups(el) {
  const doc = el.ownerDocument;
  const ids = ["aria-controls", "aria-owns"].flatMap((a) => (el.getAttribute?.(a) || "").split(/\s+/)).filter(Boolean);
  return ids.map((id) => doc.getElementById(id)).filter(Boolean);
}

// A grid matched only by where it sits (a dialog's, a popper's) is a calendar
// only when that dialog / popper is not the one holding the box itself.
const GRID_HOST = "[role=dialog], [role=alertdialog], .MuiPopper-root";

/**
 * This box's calendar showing on the page (react-datepicker's; any library's
 * for a typed date box, 085 B1). Only a calendar that belongs to this box:
 * one it names (aria-controls / aria-owns), or one beside it — never the
 * dialog the form itself sits in, nor any grid in it (an Escape sent for that
 * would close the modal and lose the user's form).
 */
const calendarOpen = (el, field = null) => {
  const own = ownPopups(el);
  return [...el.ownerDocument.querySelectorAll(field?.typedDate ? typedDate.popup : reactDatepicker.popup)].some((p) => {
    if (!shown(p)) return false;
    if (own.some((o) => o === p || o.contains(p) || p.contains(o))) return true;
    const host = p.getAttribute?.("role") === "grid" ? p.closest(GRID_HOST) || p : p;
    return !host.contains(el);
  });
};

async function writePickerDate(field, [value]) {
  const el = field.el;
  const answer = pickerAnswer(field, value);
  if (!answer.text) return { ok: false, reason: answer.reason, ...(answer.note ? { note: answer.note } : {}) };
  const text = answer.text;
  if (!typableBox(el) || secretField(field)) return { ok: false, reason: "rejected" };
  setNativeValue(el, text, { blur: false });
  if (tidy(el.value) !== text) await typeLikePersonNow({ ...field, kind: "text" }, text);
  // Its calendar closed, as a person does: Escape (then away from the box).
  if (calendarOpen(el, field)) {
    key(el, "Escape");
    await until(() => !calendarOpen(el, field), 300);
  }
  fire(el, "FocusEvent", "blur", { bubbles: false });
  fire(el, "FocusEvent", "focusout");
  await sleep(40);
  return pickerHeld(field, answer);
}

/**
 * Workday's month / year date parts (role=spinbutton): its own way to commit
 * a value is one below, then ArrowUp (it counts up and keeps it). If the page
 * didn't take that, set it like typing. Read back: the number must be there.
 * (job_app_filler's commit trick, research R4.)
 */
async function writeSpin(field, [value]) {
  const el = field.el;
  const want = String(value ?? "").trim();
  const n = Number.parseInt(want, 10);
  if (!Number.isFinite(n)) return { ok: false, reason: "no_data" };
  const num = () => Number.parseInt(el.value || "", 10);
  try {
    el.focus?.({ preventScroll: true });
  } catch {
    /* not focusable */
  }
  const setter = nativeSetter(el);
  if (setter) setter.call(el, String(n - 1));
  else el.value = String(n - 1);
  key(el, "ArrowUp");
  el.click?.();
  if (num() !== n) setNativeValue(el, want, { blur: false });
  fire(el, "FocusEvent", "blur", { bubbles: false });
  fire(el, "FocusEvent", "focusout");
  // Read once the page has drawn it, after leaving the box (spec 054: dates
  // looked filled, then were gone).
  await sleep(40);
  return spinHeld(el, n);
}

/** Does a month / year box hold this number? Its value, and what the page SHOWS for it
 * (Workday draws it in a dateSection…-display beside the box): both must say it. */
function spinHeld(el, n) {
  const num = Number.parseInt(el.value || "", 10);
  const d = spinDisplay(el);
  const shown = d ? Number.parseInt(d.textContent || "", 10) : num;
  return { ok: num === n && shown === n, actual: el.value || "" };
}

/** Workday's drawn copy of a month/year box ("dateSectionMonth-display"), or null. */
function spinDisplay(el) {
  const id = el.getAttribute?.("data-automation-id") || "";
  const m = /^(dateSection\w+)-input$/.exec(id);
  return m ? el.parentElement?.querySelector?.(`[data-automation-id="${m[1]}-display"]`) || null : null;
}

/**
 * A search prompt's chips: add each item (skills) one at a time. A prompt
 * that answers ONE question ("How did you hear about us?", spec 036) takes
 * the first of the answer's wordings the site offers, and only that one.
 */
async function writeChips(field, items) {
  homeOf(field.el);
  try {
    return await writeChipsNow(field, items);
  } finally {
    const old = field.el;
    field.el = liveBox(field.el);
    // Its mark (what the panel points at and checks is on the page) moves too.
    if (field.mark === old) field.mark = field.el;
  }
}

async function writeChipsNow(field, items) {
  if (field.single) {
    const have = chipsOf(field.el);
    const hit = items.find((it) => have.some((c) => norm(c) === norm(String(it).split(">").pop())));
    if (hit) return { ok: true, already: true, actual: have.join(", ") };
    for (const item of items.slice(0, 4)) {
      const res = await searchPick(field.el, item);
      if (res.ok) return { ok: true, actual: chipsOf(field.el).join(", ") };
    }
    return { ok: false, reason: "no_option", actual: chipsOf(field.el).join(", ") };
  }
  // Skills (spec 037): only the site's own entry for each one (exact, or the
  // same but for case, spaces and punctuation, or a known other name), never a
  // longer one that starts the same; at most ~30 s for the whole box. What
  // the site doesn't offer is said (`notAdded`), never dropped silently; the
  // ones the time ran out for are said apart (`untried`, spec 050): they may
  // well be there. `field.progress(n, of)` hears of each one as it's looked up.
  const end = Date.now() + CHIP_WAITS.budgetMs;
  let added = 0;
  let had = 0;
  const skipped = [];
  const untried = [];
  // How long this site takes to answer a search, once seen (spec 044: a
  // skill it doesn't offer no longer waits the full time, each wording).
  const pace = { slowestMs: 0 };
  const names = items.map((item) => String(item ?? "").trim()).filter(Boolean);
  for (const [n, name] of names.entries()) {
    if (Date.now() > end) {
      untried.push(name);
      continue;
    }
    // (The count is what the page holds: a chip the site shows.)
    field.progress?.(n + 1, names.length, added);
    const got = await pickSkill(field.el, name, end, pace);
    if (got === "added") added++;
    else if (got === "already") had++;
    // Cut short by the time running out: not looked up all the way.
    else if (Date.now() > end) untried.push(name);
    else skipped.push(name);
  }
  // The list is never left open behind the last skill (spec 055).
  await closeOpenLists(liveBox(field.el).ownerDocument, 300);
  const actual = chipsOf(field.el).join(", ");
  const more = { ...(skipped.length ? { notAdded: skipped } : {}), ...(untried.length ? { untried } : {}) };
  if (added) return { ok: true, actual, ...more };
  if (had) return { ok: true, already: true, actual, ...more };
  return { ok: false, reason: "no_option", actual, ...more };
}

/** How long a skill search waits for the site's results, and the whole box (tests shorten them). */
export const CHIP_WAITS = { resultsMs: 2500, minMs: 900, budgetMs: 30_000 };

// The same skill, said another way (both ways round).
const SKILL_ALIASES = [
  ["M365", "Microsoft 365"],
  ["O365", "Office 365"],
  ["AD", "Active Directory"],
  // Workday's own names for them (spec 040).
  [".NET", ".NET Framework"],
  ["Azure", "Microsoft Azure"],
  ["AKS", "Azure Kubernetes Service"],
  ["K8s", "Kubernetes"],
  ["JS", "JavaScript"],
  ["TS", "TypeScript"],
  ["GCP", "Google Cloud Platform"],
  ["AWS", "Amazon Web Services"],
  ["SQL Server", "Microsoft SQL Server"],
  // Microsoft's apps, as Workday names them (spec 055).
  ["Excel", "Microsoft Excel"],
  ["Word", "Microsoft Word"],
  ["PowerPoint", "Microsoft PowerPoint"],
  ["Outlook", "Microsoft Outlook"],
  ["Power BI", "Microsoft Power BI"],
];
// Letters and digits of any language (and + #: "C++", "C#"), nothing else.
const squash = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, "");

/** The ways a label names a skill: itself, without a trailing "(qualifier)"
 * ("Python (Programming Language)"), and the acronym in its brackets
 * ("Amazon Web Services (AWS)"). Never an empty one. */
function skillForms(label) {
  const t = String(label ?? "").trim();
  const forms = [t];
  const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(t);
  if (m) {
    forms.push(m[1]);
    if (/^[\p{Lu}\p{N}.+#&-]{2,10}$/u.test(m[2].trim())) forms.push(m[2]);
  }
  return forms.map(squash).filter(Boolean);
}

/** Do a skill and a site's entry name the same thing (spec 037)? */
export function sameSkill(a, b) {
  const fb = skillForms(b);
  return skillForms(a).some((x) => fb.includes(x));
}

/**
 * The ways to look a skill up: itself and its other names; then, for
 * "Windows 10/11" (a shared start, then one part or the other), each part
 * on its own ("Windows 10", "Windows 11"). "TCP/IP" and "CI/CD" stay whole.
 * @returns {{names: string[], parts: string[]}}
 */
export function skillWordings(skill) {
  const s = String(skill ?? "").trim();
  const names = [s];
  for (const pair of SKILL_ALIASES) {
    const i = squash(s) ? pair.findIndex((a) => squash(a) === squash(s)) : -1;
    if (i >= 0 && !names.includes(pair[1 - i])) names.push(pair[1 - i]);
  }
  const m = /^(.*\s)([\w.+#]+)\s*\/\s*([\w.+#]+)$/.exec(s);
  const parts = m && m[1].trim() ? [`${m[1]}${m[2]}`, `${m[1]}${m[3]}`] : [];
  return { names, parts };
}

/**
 * The skill names to look up one at a time in a skills search (053): a
 * résumé's skills row ("Project & program delivery, Cross-functional
 * roadmaps…") is split at its commas, semicolons, bars and bullets into
 * names; a phrase that is no skill's name (more than three words, two things
 * joined by "&" / "and", over 30 letters) is never typed — Workday's search
 * finds nothing for it and the list was left open. "CI/CD", "C++", ".NET"
 * stay whole; each name once, in the résumé's order.
 */
export function skillTerms(items, max = 60) {
  const out = [];
  const seen = new Set();
  for (const item of items || []) {
    // A bracket's words go with the name before it ("React (Hooks, Redux)" is React).
    const line = String(item ?? "").replace(/\s*[([][^)\]]*[)\]]/g, "");
    for (const part of line.split(/[;|•·\n]+/)) {
      // A row's label ("Languages: Python, SQL") is no skill.
      const named = part.replace(/^\s*[^,:]{1,30}:\s*/, "");
      for (const raw of named.split(/,|\s+[-–—]\s+/)) {
        const t = raw.replace(/(\.{2,}|…|\betc\.?)\s*$/i, "").replace(/^[\s*•·–—-]+/, "").trim();
        if (!t || t.length > 30 || t.split(/\s+/).length > 3 || /\s(&|and|or)\s/i.test(t) || LEVEL_WORD.test(t)) continue;
        const k = squash(t);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        out.push(t);
        if (out.length >= max) return out;
      }
    }
  }
  return out;
}

// A level said on its own ("Python - advanced"): no skill's name.
const LEVEL_WORD = /^(advanced|intermediate|beginner|basic|expert|proficient|fluent|native|familiar|working knowledge|strong|excellent)$/i;

/** One skill: "added", "already" (a chip already), or "" (not offered). */
async function pickSkill(input, skill, end, pace = { slowestMs: 0 }) {
  const { names, parts } = skillWordings(skill);
  const has = (n) => chipsOf(input).some((c) => sameSkill(n, c));
  if (names.some(has)) return "already";
  // Up to the full wait until the site has answered once; then a few times
  // its slowest answer (never under CHIP_WAITS.minMs).
  const cap = () => (pace.slowestMs ? Math.min(CHIP_WAITS.resultsMs, Math.max(CHIP_WAITS.minMs, 3 * pace.slowestMs)) : CHIP_WAITS.resultsMs);
  const wait = () => Math.max(0, Math.min(cap(), end - Date.now()));
  // "No Items." is the answer once it has shown for longer than the site's
  // slowest answer so far (spec 055); before any answer, only the whole wait.
  const emptyAfterMs = () => (pace.slowestMs ? Math.max(CHIP_WAITS.minMs, 1.5 * pace.slowestMs) : 0);
  const seen = (res) => {
    if (res.answeredMs) pace.slowestMs = Math.max(pace.slowestMs, res.answeredMs);
    return res;
  };
  for (const name of names) {
    if (Date.now() > end) return "";
    const res = seen(await searchPick(input, name, { wait: wait(), strict: true, also: names, emptyAfterMs: emptyAfterMs() }));
    if (res.ok) return res.already ? "already" : "added";
  }
  let any = "";
  for (const part of parts) {
    if (Date.now() > end) break;
    if (has(part)) {
      any ||= "already";
      continue;
    }
    const res = seen(await searchPick(input, part, { wait: wait(), strict: true, emptyAfterMs: emptyAfterMs() }));
    if (res.ok) any = "added";
  }
  return any;
}

// ---- Native dropdowns ----------------------------------------------------

function writeSelect(field, candidates) {
  const el = field.el;
  const options = [...el.options].map((o) => ({ label: o.textContent.trim(), value: o.value }));
  const i = firstMatch(candidates, options);
  if (i < 0) return { ok: false, reason: "no_option" };
  const setter = nativeSetter(el);
  if (setter) setter.call(el, options[i].value);
  else el.value = options[i].value;
  fire(el, "Event", "input");
  fire(el, "Event", "change");
  fire(el, "FocusEvent", "focusout");
  const actual = readField(field);
  return { ok: actual === options[i].label, actual };
}

/** Every way of saying the answer EXACTLY first, then the looser matches. */
function firstMatch(candidates, options, { strictOnly = false } = {}) {
  for (const strict of strictOnly ? [true] : [true, false]) {
    for (const c of candidates) {
      const i = matchOption(c, options, { strict });
      if (i >= 0) return i;
    }
  }
  return -1;
}

// ---- Choices: radios, checkbox lists, pressable buttons -------------------

function clickChoice(el) {
  if (el.tagName === "INPUT") el.click();
  else pointerClick(el);
}

/** How long a drawn choice (a pressable button) is given to show it's chosen after its click. */
const CHOICE_SETTLE_MS = 400;

async function writeChoice(field, candidates) {
  const options = field.options || [];
  if (field.kind === "checkbox_list") {
    // "LinkedIn, Referral" → tick each; leave others as they are. Never an
    // agreement or a self-ID answer, whatever was asked (spec 034 review).
    const want = candidates[0].split(/\s*[,;]\s*/).filter(Boolean);
    const picks = want.map((w) => matchOption(w, options)).filter((i) => i >= 0 && (field.sensitiveOk || !untouchableChoice(options[i].label, "checkbox_list", field.question)));
    if (!picks.length) return { ok: false, reason: "no_option" };
    for (const i of picks) if (!isOn(options[i].el)) clickChoice(options[i].el);
    // A drawn one marks itself a moment after its click (085 B1).
    if (picks.some((i) => options[i].el.tagName !== "INPUT")) await until(() => picks.every((i) => isOn(options[i].el)), CHOICE_SETTLE_MS);
    const actual = readField(field);
    return { ok: picks.every((i) => isOn(options[i].el)), actual };
  }
  if (field.kind === "checkbox") {
    const yes = /^(yes|true|checked|1)$/i.test(String(candidates[0]).trim());
    // A box whose own words say "No" (a Yes / No pair of tick boxes, 085 E
    // review): ticking it for a Yes would answer No.
    if (yes && /^\W*(no|false|off|0)\W*$/i.test(field.options?.[0]?.label || "")) return { ok: false, reason: "no_option" };
    if (isOn(field.el) !== yes) clickChoice(field.el);
    if (field.el.tagName !== "INPUT") await until(() => isOn(field.el) === yes, CHOICE_SETTLE_MS);
    return { ok: isOn(field.el) === yes, actual: isOn(field.el) ? "Yes" : "No" };
  }
  const i = firstMatch(candidates, options);
  if (i < 0) return { ok: false, reason: "no_option" };
  if (!field.sensitiveOk && untouchableChoice(options[i].label, field.kind, field.question)) return { ok: false, reason: "consent" };
  const pick = options[i].el;
  if (pick.tagName === "INPUT") {
    clickChoice(pick);
    // A radio the page itself keeps (Workable's, 091): it reads unticked
    // until the page's own code agrees, a moment after the click. Read too
    // soon it looked refused, was never listed, and showed ticked after all.
    if (!isOn(pick)) await until(() => isOn(pick), CHOICE_SETTLE_MS);
  } else {
    // A drawn choice (a <button> with aria-pressed: Ashby's Yes/No, 073):
    // already chosen, it's never pressed again — a second press un-chooses
    // it. The page may mark it chosen a moment after the click (Ashby: a
    // microtask later), so it's waited for before it's read.
    if (!isOn(pick)) clickChoice(pick);
    await until(() => isOn(pick), CHOICE_SETTLE_MS);
  }
  const actual = readField(field);
  // The chosen one is this very choice (spec 060): never one that only says its words.
  return { ok: sameChoice(actual, options[i].label), actual };
}

/**
 * Is this choice on? A native one by `checked`; a tick box, switch, radio or
 * list choice drawn by a library (085 B1) by what it tells a screen reader
 * (aria-checked, aria-selected) alone: never by a class, which Tailwind's
 * "data-[checked]:bg-…" would make say "on" for every box. A pressable
 * button by its pressed marks, as before.
 */
export function isOn(el) {
  if (!el) return false;
  if (el.tagName === "INPUT") return !!el.checked;
  if (drawnChoice(el)) {
    const said = el.getAttribute("aria-checked") ?? (el.getAttribute("role") === "option" ? el.getAttribute("aria-selected") : null);
    if (said != null) return said === "true";
  }
  return pressed(el);
}

/** A tick box or choice drawn by a library (085 B1), not a native one or a pressable button. */
function drawnChoice(el) {
  const role = el.getAttribute?.("role") || "";
  return el.tagName !== "INPUT" && (/^(checkbox|switch|option)$/.test(role) || (role === "radio" && el.tagName !== "BUTTON"));
}

function pressed(el) {
  return (
    el.getAttribute("aria-pressed") === "true" ||
    el.getAttribute("aria-checked") === "true" ||
    el.getAttribute("data-state") === "on" ||
    el.getAttribute("data-selected") === "true" ||
    /\b(selected|active|checked|is-selected)\b/.test(el.className || "")
  );
}

// ---- Search-style dropdowns (react-select, Workday, typeaheads) -----------
// One list at a time (spec 020, US3): close any list left open, open this
// one, choose, check the choice took, close it and make sure it closed —
// only then the next. Never the "first option" as a guess. (Event orders and
// Workday's popup markup from working open-source fillers: research R5.)

/** Lists a page has open right now: Workday's active popups (POPUPS, drivers/workdayList.js), expanded controls' lists. */
const EXPANDED = '[aria-expanded="true"]:is([aria-haspopup], [role="combobox"], input[aria-autocomplete])';

const shown = (el) => !el.getClientRects || el.getClientRects().length > 0;

function openPopups(doc) {
  return [...doc.querySelectorAll(POPUPS)].filter(shown);
}

function expandedControls(doc) {
  return [...doc.querySelectorAll(EXPANDED)].filter(shown);
}

/** How many dropdown lists are open on the page (tests and the lab check it's never 2). */
export function openPopupCount(doc) {
  return Math.max(openPopups(doc).length, expandedControls(doc).length);
}

// Every dropdown waits for the one before it: two are never open together.
let comboChain = Promise.resolve();
function oneAtATime(fn) {
  const run = comboChain.then(fn, fn);
  comboChain = run.catch(() => {});
  return run;
}

// The application's own pop-up window (LinkedIn Easy Apply, Paycom's "Getting
// You Started", a Bootstrap .modal): never closed by closing a list. Inside
// one, nothing is ever clicked but the list's own button — a click on the
// pop-up, its wrapper or its backdrop can dismiss it and lose the application.
const DIALOG = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

const inDialog = (el) => !!el?.closest?.(DIALOG);

/** Where a click closes a list without closing anything else: the page's main area — never inside a pop-up. */
function neutralSpot(doc) {
  const spot = doc.querySelector('[data-automation-id="mainContent"]') || doc.body;
  return inDialog(spot) ? null : spot;
}

/** Lists this driver opened (control → the options that were showing before), until closed. */
const ours = new Map();

/**
 * Shut one list we opened. Outside an application pop-up: Escape, leave the
 * box, a click on the page, the list's own button. Inside one: only leave the
 * box or press the list's own button again — if it still won't close, it's
 * left open (reported) rather than risk the pop-up.
 */
async function shut(field, isOpen) {
  const el = field.el;
  const doc = el.ownerDocument;
  const closed = () => !isOpen();
  if (closed()) return true;
  const inside = inDialog(el);
  if (!inside) {
    key(el, "Escape");
    if (await until(closed, 200)) return true;
    // Workday's list takes the focus and hears Escape only there. Only
    // Workday's, and only inside its list: never a box the site focused
    // next (a search box may clear itself on Escape).
    const focus = doc.activeElement;
    if (workdayList.detect(el) && focus && focus !== el && !inDialog(focus) && focus.closest?.(`[role="listbox"], [role="option"], ${POPUPS}`)) {
      key(focus, "Escape");
      if (await until(closed, 200)) return true;
    }
  }
  if (el.tagName === "INPUT") {
    fire(el, "FocusEvent", "blur", { bubbles: false });
    fire(el, "FocusEvent", "focusout");
    el.blur?.();
    if (await until(closed, 200)) return true;
  }
  if (!inside) {
    const spot = neutralSpot(doc);
    if (spot) {
      pointerClick(spot);
      if (await until(closed, 200)) return true;
    }
  }
  // Its own toggle button: press it once more — only while ITS list is
  // open (a box that says aria-expanded is read by that, never by another
  // list still up on the page: a press would open this one again).
  const own = el.getAttribute("aria-expanded");
  if (el.tagName !== "INPUT" && (own != null ? own === "true" : !closed())) pointerClick(el);
  return until(closed, 300);
}

/**
 * Before opening a list: close the lists THIS driver left open, and on a
 * Workday page Workday's own open list (its stacked lists are the bug) unless
 * it sits inside a pop-up. Never anything else the page has open.
 */
async function closeOpenLists(doc, quiet = 400) {
  const mine = () => [...ours].filter(([el, before]) => el.isConnected && listOpen({ el }, before));
  const workday = () => openPopups(doc).filter((p) => !inDialog(p));
  const open = () => mine().length + workday().length > 0;
  for (let round = 0; round < 3 && open(); round++) {
    for (const [el, before] of mine()) await shut({ el }, () => listOpen({ el }, before));
    if (workday().length) {
      const buttons = () => expandedControls(doc).filter((c) => c.matches('button[aria-haspopup="listbox"]') && !inDialog(c));
      for (const c of buttons()) key(c, "Escape");
      if (!(await until(() => !workday().length, 150))) {
        const spot = neutralSpot(doc);
        if (spot) pointerClick(spot);
        await until(() => !workday().length, 150);
      }
      // Workday's list takes the focus when it opens and hears Escape only
      // there; failing that, its own button (the one saying it's open) shuts
      // it (079: Undo left the veteran list open).
      if (workday().length) {
        const focus = doc.activeElement;
        if (focus && workday().some((p) => p.contains(focus))) key(focus, "Escape");
        if (!(await until(() => !workday().length, 150))) {
          for (const c of buttons()) pointerClick(c);
          await until(() => !workday().length, 200);
        }
      }
    }
  }
  for (const [el, before] of [...ours]) if (!el.isConnected || !listOpen({ el }, before)) ours.delete(el);
  return !open() || (await until(() => !open(), quiet));
}

/** Is a list we opened still open: its control says so, or its options still show. */
function listOpen(field, before) {
  const el = field.el;
  if (el.getAttribute("aria-expanded") === "true") return true;
  // A search box we typed in, still focused, with Workday's (maybe empty) result list up.
  if (el.tagName === "INPUT" && el.ownerDocument.activeElement === el && openPopups(el.ownerDocument).length) return true;
  return visibleOptions(field, before).length > 0;
}

async function until(test, ms) {
  const end = Date.now() + ms;
  for (;;) {
    if (test()) return true;
    if (Date.now() > end) return false;
    await sleep(40);
  }
}

// Ant Design's Select (Dayforce, spec 041; drivers/rcSelect.js): the list its
// box points at is a hidden one for screen readers that holds a few values;
// the options people see and click are rows beside it in the same pop-up.
// A list's options (OPTION): drivers/index.js.

/** Where this dropdown's options are: its own list, else the open popup, else the page. */
function optionScopes(field) {
  const el = field.el;
  const root = el.getRootNode?.() || el.ownerDocument;
  const doc = el.ownerDocument;
  const owned = [el.getAttribute("aria-controls"), el.getAttribute("aria-owns")]
    .flatMap((v) => String(v || "").split(/\s+/))
    .filter(Boolean)
    .map((id) => root.getElementById?.(id) || doc.getElementById(id))
    .filter(Boolean)
    .map((list) => list.closest?.(RC_POPUP) || list);
  if (owned.length) return { scopes: [...new Set(owned)], owned: true };
  const pops = openPopups(doc);
  if (pops.length) return { scopes: pops, owned: true };
  return { scopes: [root, ...(root !== doc ? [doc] : [])], owned: false };
}

/** The options a dropdown is showing right now (minus `before`: options
 *  that were already open elsewhere on the page before we opened this one).
 *  Each: {el, label, click} — `click` is Workday's leaf node when there is one. */
/**
 * 091 FR-803: a row that takes up room and is still `visibility: hidden` (a
 * menu fading in, BambooHR) is not on screen yet: a click there lands on
 * whatever is under it.
 */
function hiddenByStyle(el) {
  try {
    const v = win(el).getComputedStyle?.(el)?.visibility;
    return v === "hidden" || v === "collapse";
  } catch {
    return false;
  }
}

export function visibleOptions(field, before = null) {
  const { scopes, owned } = optionScopes(field);
  const seen = new Set();
  const out = [];
  const take = (o, own) => {
    // A search prompt's chosen items (Workday's chips are role="option"
    // too, spec 055) are no list's options: never "a list still open".
    if (o.closest(CHIP_LIST)) return;
    // Ant Design's screen-reader copies of its options are never the ones
    // clicked; a list on its way out (its closing animation) is closed.
    const rc = o.closest(RC_OPTION);
    const popup = o.closest(RC_POPUP);
    if (popup && (!rc || RC_CLOSING.test(popup.className || ""))) return;
    // One option drawn as li > promptOption > promptLeafNode counts once.
    const top = rc || o.closest('[role="option"]') || o.closest(OPTION_BODY) || o;
    if (seen.has(top) || top.getAttribute("aria-disabled") === "true" || RC_DISABLED.test(top.className || "")) return;
    if (before?.has(top) && !own) return;
    if (!shown(top) || hiddenByStyle(top)) return; // a closed menu's options
    seen.add(top);
    // Click the innermost part that listens: Workday's leaf node, else its option body.
    const leaf = top.matches(LEAF) ? top : top.querySelector(LEAF);
    const body = leaf || top.querySelector(OPTION_BODY) || top;
    const label = (top.getAttribute("data-automation-label") || textOf(body)).trim();
    if (label && !isPlaceholderOption(label)) out.push({ el: top, label, click: body });
  };
  for (const scope of scopes) {
    for (const o of scope.querySelectorAll(OPTION)) take(o, owned);
  }
  // A list drawn inside a shadow root (spec 060 D) may move its pane into
  // another component while open: its options are then wherever on the page
  // options show that didn't before, inside shadow roots too.
  // 090 FR-507: a type-ahead box inside a shadow root (SmartRecruiters'
  // City) whose suggestions show in a sibling component: the same page-wide
  // look, only options that weren't there before typing.
  const inShadow = (field.el.getRootNode?.() || field.el.ownerDocument) !== field.el.ownerDocument;
  if (!out.length && !owned && (isListTrigger(field.el) || inShadow)) {
    for (const o of allElements(field.el.ownerDocument)) if (o.matches(OPTION)) take(o, false);
  }
  return out;
}

// A list that says it found nothing ("No data", "No options": EMPTY_LIST,
// drivers/index.js): no need to wait on.

async function waitForOptions(field, ms, before = null) {
  const start = Date.now();
  const end = start + ms;
  for (;;) {
    const opts = visibleOptions(field, before);
    if (opts.length || Date.now() > end) return opts;
    if (Date.now() - start > 300 && saysEmpty(field)) return opts;
    await sleep(60);
  }
}

/** This dropdown's open list says it has nothing for what was typed (spec 041). */
function saysEmpty(field) {
  const { scopes, owned } = optionScopes(field);
  return owned && scopes.some((s) => [...s.querySelectorAll(EMPTY_LIST)].some(shown));
}

function openCombo(field) {
  const el = field.el;
  try {
    el.focus?.({ preventScroll: true });
  } catch {
    /* fine */
  }
  if (el.tagName === "INPUT") {
    // react-select opens on a mousedown on its control; plain comboboxes on
    // ArrowDown.
    pointerClick(comboBox(el) === el ? el : comboBox(el));
    key(el, "ArrowDown");
  } else {
    pointerClick(el);
  }
}

/** Is THIS dropdown's list still open? */
function stillOpen(field, before) {
  const el = field.el;
  const doc = el.ownerDocument;
  if (el.getAttribute("aria-expanded") === "true") return true;
  if (openPopups(doc).length) return true;
  return visibleOptions(field, before).length > 0;
}

/** Close this dropdown and make sure it closed (true when it did). */
async function closeCombo(field, before) {
  const el = field.el;
  if (el.tagName === "INPUT" && el.value && !readField(field)) setNativeValue(el, "", { blur: false });
  // Most close by themselves after a pick.
  const ok = (await until(() => !stillOpen(field, before), 250)) || (await shut(field, () => stillOpen(field, before)));
  if (ok) ours.delete(el);
  return ok;
}

/** The scrolling box of a long list that draws only what's in view. */
function scroller(opts) {
  let n = opts[0]?.el.parentElement;
  for (let i = 0; n && i < 5; i++, n = n.parentElement) {
    if (n.matches('[role="listbox"], [data-automation-id="activeListContainer"], .ReactVirtualized__Grid') || n.scrollHeight > n.clientHeight + 4) return n;
  }
  return opts[0]?.el.parentElement || null;
}

/** Look further down a long (virtualised) list for a match: -1 if none. */
async function scrollForMatch(field, pick, before) {
  let opts = visibleOptions(field, before);
  const box = scroller(opts);
  if (!box) return { i: -1, opts };
  const seen = new Set(opts.map((o) => o.label));
  let stale = 0;
  for (let step = 0; step < 80 && stale < 3; step++) {
    const top = box.scrollTop;
    box.scrollTop = top + Math.max(120, (box.clientHeight || 0) * 0.8);
    fire(box, "Event", "scroll", { bubbles: false });
    await sleep(80);
    opts = visibleOptions(field, before);
    const i = pick(opts);
    if (i >= 0) return { i, opts };
    const fresh = opts.filter((o) => !seen.has(o.label));
    fresh.forEach((o) => seen.add(o.label));
    stale = fresh.length ? 0 : stale + 1;
    if (box.scrollTop === top) break; // the end of the list
  }
  return { i: -1, opts };
}

function writeCombo(field, candidates, opts = {}) {
  return oneAtATime(() => (select2Source(field.el) ? writeSelect2Now(field, candidates, opts) : writeComboNow(field, candidates, opts)));
}

// ---- select2 (072 D2c): Lever's school list ---------------------------------
// The choice is found in the hidden <select>'s own options (every one of
// them, never just the rows drawn), by the same matcher as a <select>. Then
// as a person: the box opened, the choice typed in its search box, that very
// row clicked. A page that didn't take the click: the hidden <select> set
// and told (its "change": select2 draws the choice from it). Filled only
// when the box SHOWS that choice.
async function writeSelect2Now(field, candidates, { io = SCRIPT_IO } = {}) {
  const el = field.el;
  const doc = el.ownerDocument;
  const src = select2Source(el);
  const all = [...src.options].map((o) => ({ label: tidy(o.textContent), value: o.value })).filter((o) => o.label && o.value !== "" && !isPlaceholderOption(o.label));
  const current = readField(field);
  if (current && (field.pick ? field.pick([{ label: current }]) === 0 : candidates.some((c) => matchOption(String(c), [{ label: current }], { strict: true }) === 0))) {
    return { ok: true, actual: current, already: true };
  }
  // Only the school that IS the answer ("&" and "and" the same): never one
  // that shares words with it ("Clark College" is never "Lewis & Clark
  // College", 072 D2c review), as in any list you search.
  const i = field.pick ? field.pick(all) : firstMatch(andForms(candidates), all, { strictOnly: true });
  if (i < 0) return { ok: false, reason: "no_option" };
  const { label, value } = all[i];
  if (!field.sensitiveOk && untouchableChoice(label, field.kind, field.question)) return { ok: false, reason: "consent" };
  // 1) As a person: open, search, click that row.
  await closeOpenLists(doc);
  const before = new Set(visibleOptions(field).map((o) => o.el));
  if ((await io.open(field)) === false) return { ok: false, reason: "rejected" };
  ours.set(el, before);
  const box = (await until(() => !!searchBoxOpen(doc), 600)) ? searchBoxOpen(doc) : null;
  if (box && (await io.type(box, label)) === false) {
    await closeCombo(field, before);
    return { ok: false, reason: "rejected" };
  }
  const row = (await waitForOptions(field, 1500, before)).find((o) => sameChoice(o.label, label));
  if (row) {
    row.click.scrollIntoView?.({ block: "nearest" });
    await io.click(row.click);
    await sleep(80);
  }
  await closeCombo(field, before);
  // 2) Not taken: the hidden <select> set and told.
  if (!sameChoice(readField(field), label)) {
    const setter = nativeSetter(src);
    if (setter) setter.call(src, value);
    else src.value = value;
    fire(src, "Event", "change");
    await sleep(80);
  }
  const actual = readField(field);
  field.options = all.slice(0, 60).map((o) => ({ el: src, label: o.label }));
  return { ok: sameChoice(actual, label), actual };
}

/** Each answer as written, and with "&" and "and" swapped ("Lewis and Clark College" ↔ "Lewis & Clark College"). */
function andForms(candidates) {
  const out = [];
  for (const c of candidates) {
    const s = String(c);
    for (const v of [s, s.replace(/\s+and\s+/gi, " & "), s.replace(/\s*&\s*/g, " and ")]) if (!out.includes(v)) out.push(v);
  }
  return out;
}

/** A select2 box put back to no choice: its hidden <select> emptied and told. */
function clearSelect2(field) {
  const src = select2Source(field.el);
  const setter = nativeSetter(src);
  if (setter) setter.call(src, "");
  else src.value = "";
  fire(src, "Event", "change");
  return !readField(field);
}

/** How a list is worked: by script (rungs 1–2), or by Chrome's own input (rung 3, `TRUSTED_IO`). */
const SCRIPT_IO = {
  open: (field) => openCombo(field),
  key: (el, k) => key(el, k),
  type: (el, text) => setNativeValue(el, text, { blur: false }),
  // A list's row: hovered first (090 FR-401).
  click: (el) => optionClick(el),
};

/**
 * A wrong pick put back through the list itself (090 FR-403): BambooHR's
 * hidden <select> holds only the current choice, so the row that says what
 * the box held before (or its "–Select–") is clicked the same careful way.
 * True when the box says it again.
 */
async function listBack(field, shown, io, before) {
  const want = tidy(shown || "");
  if ((await io.open(field)) === false) return false;
  const opts = await waitForOptions(field, 1500, before);
  const i = opts.findIndex((o) => (want ? sameChoice(o.label, want) : isPlaceholderOption(o.label)));
  if (i < 0) {
    await closeCombo(field, before);
    return false;
  }
  opts[i].click.scrollIntoView?.({ block: "nearest" });
  await io.click(opts[i].click);
  await sleep(80);
  if (!(await closeCombo(field, before))) await closeOpenLists(field.el.ownerDocument);
  const now = readField(field);
  return want ? sameChoice(now, want) : !now || isPlaceholderOption(now);
}

async function writeComboNow(field, candidates, { wait = 2500, io = SCRIPT_IO } = {}) {
  const el = field.el;
  const doc = el.ownerDocument;
  const typed = el.tagName === "INPUT";
  // A Country / State list that keeps its choices in a <select> beside it
  // (Pinpoint, BambooHR, 087 T501): the one choice there that says the
  // answer ("OR" → "Oregon") is searched for first, in the list's own words.
  const level = placeLevel(field);
  if (level && !field.pick) {
    const twin = twinChoices(el);
    const j = fitChoice(candidates, twin, { level });
    if (j >= 0) candidates = [twin[j], ...candidates.filter((c) => c !== twin[j])];
  }
  // Where the user lives (053): only a choice that IS their place, its state
  // too — never "Harborview, Maryland" for Harborview, OR (Greenhouse's
  // "Location (City)" offered just that one).
  // (A City list is judged by the whole place, its state too: `placeAs`.)
  const place = field.place && !field.pick ? placeFits(field.placeAs?.length ? field.placeAs : candidates) : null;
  const pick = field.pick || (place ? (o) => o.findIndex((x) => place(x.label)) : (o) => firstMatch(candidates, o));
  // Already showing the answer: leave it closed.
  const current = readField(field);
  if (current && (field.pick ? field.pick([{ label: current }]) === 0 : candidates.some((c) => matchOption(String(c), [{ label: current }], { strict: true }) === 0))) {
    return { ok: true, actual: current, already: true };
  }
  // 1) Nothing else may be open (a list left open is never mistaken for this one's).
  await closeOpenLists(doc);
  const before = new Set(visibleOptions(field).map((o) => o.el));
  if ((await io.open(field)) === false) return { ok: false, reason: "rejected" };
  ours.set(el, before);
  let opts = await waitForOptions(field, typed ? 600 : wait, before);
  // A list drawn inside a shadow root that a click didn't open (spec 060 D): the key a person would press.
  if (!opts.length && isListTrigger(el) && el.getAttribute("aria-expanded") !== "true") {
    await io.key(el, "ArrowDown");
    opts = await waitForOptions(field, 800, before);
  }
  // A box you search in shows only a few of its options at first: only an
  // exact match counts there ("+1" is never the first "+1" in view, spec 041).
  // (A list you can't type in, inputmode=none, shows every choice: 085 E.)
  const search = typed && !field.pick && !el.readOnly && el.getAttribute("inputmode") !== "none";
  let i = place ? pick(opts) : search ? firstMatch(candidates, opts, { strictOnly: true }) : pick(opts);
  // 2) A typeahead: type each candidate until a matching option shows.
  if (i < 0 && search) {
    for (const c of candidates.slice(0, 3)) {
      if ((await io.type(el, String(c))) === false) break;
      opts = await waitForOptions(field, wait, before);
      i = place ? pick(opts) : firstMatch([c, ...candidates], opts);
      if (i >= 0) break;
    }
    // Nothing found by typing: the whole list again, for a looser match
    // ("Job Boards > LinkedIn" is the list's "LinkedIn") — never a bare
    // dialing code, which the first rows drawn may share ("AS +1"), and
    // never for a place (another town of the same name).
    if (i < 0 && !place) {
      await io.type(el, "");
      opts = await waitForOptions(field, 600, before);
      i = firstMatch(candidates.filter((c) => !/^\+\s?\d{1,4}$/.test(String(c).trim())), opts);
      // Still nothing by its words: the decision's own reading of the whole
      // list (091: "Company website" is this list's "Career Site").
      if (i < 0 && field.lastPick && opts.length) i = field.lastPick(opts);
    }
  }
  // 3) A long list that draws only what's in view: scroll for it.
  if (i < 0 && !search && opts.length) ({ i, opts } = await scrollForMatch(field, pick, before));
  if (i < 0) {
    // The choices it showed: a "no choice matches" can name them (0.55.1).
    if (opts.length && !search) field.options = opts.map((o) => ({ el: o.el, label: o.label }));
    // The place typed to search for it is no choice: never left in the box.
    if (place && typed && el.value) setNativeValue(el, "", { blur: false });
    await closeCombo(field, before);
    // `none`: no choice showed at all (a list that opens only for a person's own click, 071 B).
    return { ok: false, reason: "no_option", ...(opts.length ? {} : { none: true }) };
  }
  const label = opts[i].label;
  // An agreement or a self-ID answer is the user's to choose (as in a <select>).
  if (!field.sensitiveOk && untouchableChoice(label, field.kind, field.question)) {
    await closeCombo(field, before);
    return { ok: false, reason: "consent" };
  }
  opts[i].click.scrollIntoView?.({ block: "nearest" });
  // The row still says this choice (089: a long list redrawn as it scrolled
  // put "Medical Doctor" where the Bachelor's row had been): never a click
  // on a row that now says something else.
  const says = tidy((opts[i].el.getAttribute?.("data-automation-label") || textOf(opts[i].click)) ?? "");
  if (!opts[i].click.isConnected || (says && !sameChoice(says, label))) {
    await closeCombo(field, before);
    return { ok: false, reason: "rejected" };
  }
  if ((await io.click(opts[i].click)) === false) {
    await closeCombo(field, before);
    return { ok: false, reason: "rejected" };
  }
  await sleep(80);
  // Never left open behind us (074): Workday's own list too.
  const closed = (await closeCombo(field, before)) || (await closeOpenLists(doc));
  const actual = readField(field);
  // The choices it offered: Fix in the panel shows them.
  field.options = opts.map((o) => ({ el: o.el, label: o.label }));
  const ok = same(actual, label) || shortFor(field, label) || dialShort(actual, label, opts.map((o) => o.label));
  // Another choice was taken (the page moved under the click, 089; the
  // highlighted row, 090): ANY other choice than the one meant and the one it
  // held is a wrong answer, worse than none. Put back at once (its hidden
  // <select>, else through the list itself); if it won't go back, said so
  // (`not_restored`) and never written again on this page.
  if (!ok && actual && !isPlaceholderOption(actual) && !sameChoice(actual, current || "")) {
    const picked = actual;
    const back = (await twinBack(field, current)) || (await listBack(field, current, io, before));
    return { ok: false, reason: "wrong_pick", actual: readField(field), picked, ...(back ? {} : { not_restored: true }) };
  }
  return { ok, actual: actual || label, ...(closed ? {} : { left_open: true }) };
}

const DIAL_END = /\S\s*\+\s?(\d{1,4})\s*$/;

/** A country-code list that shows only the code of the country chosen
 * (Greenhouse's phone "Country": "+1" with a flag for "United States +1",
 * 071 B): the code the chosen option ends with — and, since "+1" alone is
 * also Canada's, only when it was the ONE choice with that code in the list
 * it was picked from (the list searched down to that country). */
export function dialShort(actual, label, shown = []) {
  const a = /^\+\s?(\d{1,4})$/.exec(String(actual ?? "").trim());
  const l = DIAL_END.exec(String(label ?? "").trim());
  if (!a || !l || a[1] !== l[1]) return false;
  return shown.filter((x) => DIAL_END.exec(String(x ?? "").trim())?.[1] === a[1]).length === 1;
}

/** The box's own "chosen" element shows a short form of the option just
 * chosen: Dayforce's "🇺🇸 +1" for "🇺🇸 + 1 United States" (spec 041) — the
 * start of its words. Never what's typed in the box. */
function shortFor(field, label) {
  const chosen = comboBox(field.el).querySelector?.(RC_CHOSEN);
  const a = norm(textOf(chosen || field.el.ownerDocument.createElement("i"))).replace(/\+\s+(?=\d)/g, "+");
  const l = norm(label).replace(/\+\s+(?=\d)/g, "+");
  return a.length >= 2 && a !== l && l.startsWith(`${a} `);
}

/** Peek at a dropdown's options without choosing (for the AI's question). */
export function peekOptions(field) {
  if (field.kind !== "combobox") return Promise.resolve((field.options || []).map((o) => o.label));
  return oneAtATime(() => asWriter(null, async () => {
    const doc = field.el.ownerDocument;
    await closeOpenLists(doc);
    const hadFocus = doc.activeElement === field.el;
    const before = new Set(visibleOptions(field).map((o) => o.el));
    openCombo(field);
    ours.set(field.el, before);
    const opts = await waitForOptions(field, 1500, before);
    // Leaving the box: the list it opened is closed, whatever it takes (074:
    // Workday's Gender list was left open after a fill read its choices),
    // and the focus it was given goes with it.
    if (!(await closeCombo(field, before))) await closeOpenLists(doc);
    if (!hadFocus && doc.activeElement === field.el) field.el.blur?.();
    return opts.map((o) => o.label).slice(0, 60);
  }));
}

// ---- Search prompts: Workday's multi-select (skills, schools, fields) -----

// A search prompt's chosen items: CHIP (drivers/workdayPrompt.js).

// Workday draws a search prompt again when a chip is added (spec 040): the
// box we held is then gone from the page, typing into it does nothing, and
// every skill after the first was "not added". The box is found again each
// time: by its id, else by its field's own name; never another box.
const SEARCH_INPUT = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file])";
const homes = new WeakMap();

/** Remember where a search prompt's box lives (while it's on the page). */
export function homeOf(input) {
  if (!input?.isConnected) return homes.get(input) || null;
  let home = homes.get(input);
  if (!home) {
    const field = input.closest?.('[data-automation-id^="formField-"]');
    home = { doc: input.ownerDocument, id: input.id || "", field: field?.getAttribute("data-automation-id") || "" };
    homes.set(input, home);
  }
  return home;
}

/** The search prompt's box as the page has it now: the same one, or the one drawn in its place. */
export function liveBox(input) {
  if (!input || input.isConnected) return input;
  const home = homes.get(input);
  if (!home) return input;
  // In the same field it was in: never a box elsewhere that took its id.
  const inField = (el) => !home.field || el.closest?.('[data-automation-id^="formField-"]')?.getAttribute("data-automation-id") === home.field;
  let found = home.id ? home.doc.getElementById(home.id) : null;
  if (found && (!found.matches?.(SEARCH_INPUT) || !inField(found))) found = null;
  if (!found && home.field) {
    const fields = home.doc.querySelectorAll(`[data-automation-id="${home.field.replace(/["\\]/g, "\\$&")}"]`);
    const inputs = fields.length === 1 ? [...fields[0].querySelectorAll(SEARCH_INPUT)].filter(inField) : [];
    found = inputs.length === 1 ? inputs[0] : null;
  }
  if (!found) return input;
  homes.set(found, home);
  return found;
}

/** The box holding a search prompt's chosen items ("chips"). */
export function promptBox(input) {
  input = liveBox(input);
  return input.closest(`${PROMPT_BOX}, [data-automation-id^="formField-"]`) || input.parentElement;
}

/** The items chosen in a search prompt, as text. */
export function chipsOf(input) {
  return [...promptBox(input).querySelectorAll(CHIP)].map((c) => textOf(c).trim()).filter(Boolean);
}

/**
 * Add one item to a search prompt: type it, Enter, choose the matching result
 * (Workday also picks a single match by itself), check a chip appeared, close.
 * Never the first result as a guess; a term with no match is cleared and left.
 * A result that is a category (Workday's "Social Media", spec 036) opens its
 * own list: the item is chosen there. "Social Media > LinkedIn" says both:
 * the item is searched first, else the category, then the item in it.
 * `strict` (skills, spec 037): only an entry that IS the term (case, spaces
 * and punctuation aside, or one of `also`, its other names), at every level;
 * a chip Workday adds by itself that isn't the term is taken off again.
 * Live Workday asks its server after Enter (spec 055): until the answer
 * comes its list says "No Items." or still shows the LAST search's rows.
 * So "not there" is only ever read from rows that changed since this text
 * was typed and then held still; a "No Items." only after `emptyAfterMs`
 * (once this site's answer time is known), else the whole wait (0.60.0
 * read the old list and gave up on 11 of 12).
 * @returns {Promise<{ok: boolean, already?: boolean, reason?: string, actual?: string}>}
 */
export function searchPick(input, term, { wait = 1500, strict = false, also = [], emptyAfterMs = 0 } = {}) {
  homeOf(input);
  const box = () => liveBox(input);
  return oneAtATime(async () => {
    const doc = input.ownerDocument;
    const path = String(term || "")
      .split(/\s+>\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const want = path[path.length - 1] || "";
    if (!want) return { ok: false, reason: "no_data" };
    if (chipsOf(input).some((c) => norm(c) === norm(want))) return { ok: true, already: true, actual: want };
    await closeOpenLists(doc);
    const count = () => chipsOf(input).length;
    const had = count();
    const chipsBefore = chipsOf(input);
    // Strict: the entry is the term itself (or one of its other names).
    const same = (label, name) => [name, ...also].some((n) => sameSkill(n, label));
    const match = (name, opts) => (strict ? opts.findIndex((o) => same(o.label, name)) : firstMatch([name], opts));
    const field = {
      get el() {
        return box();
      },
    };
    const before = new Set(visibleOptions(field).map((o) => o.el));
    // What the open lists show before this search's answer: their words.
    let staleView = "";
    // Typed only into the prompt's own box, found again each time (spec 040);
    // the last search's text cleared first (spec 055).
    const search = (text) => {
      const el = box();
      if (!el.isConnected) return;
      try {
        el.focus?.({ preventScroll: true });
      } catch {
        /* fine */
      }
      pointerClick(el);
      staleView = listView(doc);
      if (el.value) setNativeValue(el, "", { blur: false });
      setNativeValue(el, text, { blur: false });
      key(el, "Enter");
      ours.set(el, before);
    };
    // Choose each name in turn, one level of the list at a time (a category,
    // then its item). A match that opens a list instead of becoming a chip is
    // a category: its item is looked for there (at most 3 levels).
    const choose = async (names) => {
      let seen = new Set();
      const fresh = () => visibleOptions(field, before).filter((o) => !seen.has(o.el));
      for (let level = 0; level < 3; level++) {
        const name = names[Math.min(level, names.length - 1)];
        let opts = [];
        let i = -1;
        const start = Date.now();
        const end = start + wait;
        let view = "";
        let viewSince = 0;
        while (Date.now() < end && count() === had) {
          opts = fresh();
          // This text's answer: rows (not "No Items.") the list didn't show before it was typed.
          const now = listView(doc);
          const answered = now !== staleView && opts.some((o) => !NO_ITEMS.test(o.label));
          // How long this site takes to answer a search (the next skill waits about that long).
          if (!level && !answeredMs && answered) answeredMs = Math.max(1, Date.now() - start);
          i = opts.length ? match(name, opts) : -1;
          if (i >= 0) break;
          // Strict: this search's rows are in, held still, and it isn't among them: stop looking.
          if (strict && answered) {
            if (now !== view) [view, viewSince] = [now, Date.now()];
            else if (Date.now() - viewSince > 300) break;
          }
          // "No Items." for longer than this site takes to answer: it's the answer.
          if (strict && !level && emptyAfterMs && Date.now() - start >= emptyAfterMs && noItems(doc)) break;
          await sleep(60);
        }
        if (count() > had) return i >= 0 ? opts[i].label : want; // Workday chose a single match itself
        if (i < 0) return "";
        seen = new Set(visibleOptions(field, before).map((o) => o.el));
        const label = opts[i].label;
        staleView = listView(doc);
        pointerClick(opts[i].click);
        const moved = await until(() => count() > had || fresh().length > 0, 800);
        if (count() > had) return label;
        if (!moved) return "";
      }
      return "";
    };
    let answeredMs = 0;
    search(want);
    let picked = await choose([want]);
    if (!picked && count() === had && path.length > 1) {
      // Not found by its own name: its category first, then it.
      await closeOpenLists(doc, 300);
      search(path[0]);
      picked = await choose(path);
    }
    let ok = count() > had;
    // Strict: a chip that isn't the term (Workday chose a lone result by
    // itself: "Microsoft 365 Copilot for Sales" for "Microsoft 365") comes off.
    if (strict && ok) {
      const added = chipsOf(input).filter((c) => !chipsBefore.includes(c));
      const right = added.filter((c) => same(c, want));
      if (right.length < added.length) await removeChips(input, [...chipsBefore, ...right]);
      ok = right.length > 0;
      picked = ok ? right[0] : "";
    }
    // Text left in the box (no match, or a page that keeps it) is cleared.
    if (box().value) setNativeValue(box(), "", { blur: false });
    // The list closed from the box as the page has it now: Workday draws the
    // box again after a pick, and the one typed in is gone (spec 055).
    const live = box();
    if (live.isConnected && !ours.has(live)) ours.set(live, before);
    await closeOpenLists(doc, 300);
    const timing = answeredMs ? { answeredMs } : {};
    return ok ? { ok: true, actual: picked || want, ...timing } : { ok: false, reason: "no_option", ...timing };
  });
}

// Workday's "No Items." row (or a site's "No results"): a list's words, never an item's.
const NO_ITEMS = /^\s*no (items|results|matches)\b/i;

/** Workday's "No Items" (or a site's "No results") in an open result list. */
function noItems(doc) {
  return openPopups(doc).some((p) => /\bno (items|results|matches)\b/i.test(p.textContent || ""));
}

/** What the open result lists show right now (their words), to tell a new answer from the last one. */
function listView(doc) {
  return openPopups(doc)
    .map((p) => (p.textContent || "").replace(/\s+/g, " ").trim())
    .join("\u0001");
}

/** Remove chips that weren't there before (Undo for a search prompt). */
export async function removeChips(input, keep) {
  const keepSet = new Set((keep || []).map(norm));
  for (const chip of [...promptBox(input).querySelectorAll(CHIP)]) {
    if (keepSet.has(norm(textOf(chip)))) continue;
    const x = chip.querySelector('[data-automation-id="DELETE_charm"], [aria-label*="remove" i], [aria-label*="delete" i]');
    if (x) pointerClick(x);
    else chip.remove();
    await sleep(40);
  }
  return true;
}

// ---- Files ----------------------------------------------------------------
// A file counts as attached when the page shows it took it (spec 037): the
// box holds it on a plain page, or the upload card lists one more file or
// its name. Workday takes the file from its box, EMPTIES the box and lists the
// file a few seconds later: an emptied box is never a failure. When nothing
// says either way it's "unverified", and never attached again.

/** How long an upload card gets to list a file (tests shorten it). */
export const FILE_WAITS = { listMs: 8000, stepMs: 200 };

async function writeFile(field, files) {
  const file = files.find((f) => f instanceof File);
  if (!file || !win(field.el).DataTransfer) return { ok: false, reason: "no_data" };
  // A box switched off until "upload a résumé" is picked (Taleo, spec 044):
  // that choice first, then the box once the page switches it on.
  if (field.el.disabled && field.switchOn?.isConnected) {
    const { id, ownerDocument: doc } = field.el;
    // (The page may draw the box again when it switches it on: found by its id.)
    const now = () => (field.el.isConnected || !id ? field.el : doc.getElementById(id) || field.el);
    // Another choice of the same question already made (paste it, don't
    // attach): the user's — the box is left and listed for them.
    const name = field.switchOn.name;
    const other = name && [...doc.querySelectorAll(`input[type="radio"][name="${name.replace(/["\\]/g, "\\$&")}"]`)].some((r) => r.checked && r !== field.switchOn);
    if (other) return { ok: false, reason: "rejected" };
    if (!field.switchOn.checked) clickChoice(field.switchOn);
    if (!(await waitFor(() => !now().disabled, 2000))) return { ok: false, reason: "rejected" };
    field.el = now();
  }
  // A box the page keeps hidden until its "Attach resume" link (JazzHR,
  // 053): that link first, so the page is in its upload mode and the user
  // sees the file — unless the user chose to paste the résumé there since.
  if (field.reveal?.isConnected) {
    const zone = field.zone || field.reveal.parentElement;
    if ([...(zone?.querySelectorAll?.("textarea") || [])].some((t) => t.value.trim())) return { ok: false, reason: "rejected" };
    field.reveal.click();
    field.reveal = null;
    await sleep(FILE_WAITS.stepMs);
  }
  // What the card shows BEFORE: a returning applicant's old résumé there is
  // never taken for ours (spec 029).
  const before = cardState(field, file);
  const el = field.el;
  try {
    const dt = new (win(el).DataTransfer)();
    // A plain box that takes several files keeps what it holds (the résumé,
    // then the cover letter in a box for both, spec 037).
    if (el.multiple && !before.card) for (const f of el.files || []) if (f.name !== file.name) dt.items.add(f);
    dt.items.add(file);
    el.files = dt.files;
    fire(el, "Event", "input");
    fire(el, "Event", "change");
  } catch {
    return { ok: false, reason: "rejected" };
  }
  const holds = () => el.isConnected && [...(el.files || [])].some((f) => f.name === file.name);
  const took = () => tookFile(field, file, before);
  // A plain box (no upload card) that holds it: taken.
  if (!before.card && holds()) return { ok: true, actual: file.name };
  if (await waitFor(took, FILE_WAITS.listMs)) return { ok: true, actual: file.name };
  // Workday's React drop zone that ignored the box (the box still holds it,
  // nothing listed): one drop, the way a person dragging it would.
  if (holds() && dropOn(field, file) && (await waitFor(took, FILE_WAITS.listMs))) return { ok: true, actual: file.name };
  // Maybe up, maybe not: never "failed", never tried again.
  return { ok: false, reason: "unverified", actual: file.name };
}

async function waitFor(test, ms) {
  for (let waited = 0; ; waited += FILE_WAITS.stepMs) {
    if (test()) return true;
    if (waited >= ms) return false;
    await sleep(FILE_WAITS.stepMs);
  }
}

/** Did the page take the file: the card re-drawn (the site reacted), one
 * more file than before, or OUR file's name newly shown. A file that was
 * already there never counts. */
function tookFile(field, file, before) {
  if (before.card && (!before.card.isConnected || (field.zone && !field.zone.isConnected))) return true;
  const now = cardState(field, file);
  return now.count > before.count || now.named > before.named || (now.onPage && !before.onPage);
}

/** The upload card a file box sits in: Workday's around its drop zone, else
 * an ancestor named like one; null for a plain box. */
function cardOf(field) {
  if (field.zone) return uploadCard(field.zone);
  for (let n = field.el?.parentElement, i = 0; n && i < 4; n = n.parentElement, i++) {
    if (/attachments|fileupload/i.test(n.getAttribute?.("data-automation-id") || "")) return n;
  }
  return null;
}

const uploadedItems = (card) => [...(card?.querySelectorAll?.("[data-automation-id]") || [])].filter((n) => UPLOADED.test(n.getAttribute("data-automation-id")));

/** A file's name as a list shows it: case, spaces, Workday's "Successfully
 * Uploaded!", its size and its Delete button don't count. */
const fileName = (t) =>
  String(t ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/successfully uploaded!?|\b(delete|remove)\b/g, " ")
    .replace(/\(?\s*\d+(\.\d+)?\s*(bytes|[kmg]?b)\s*\)?/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The part of the page that lists this box's files: Workday's card, else
 * the box's surroundings that hold it alone. */
function listOf(field) {
  const card = cardOf(field);
  if (card) return card;
  let node = field.el?.parentElement;
  for (let i = 0; node?.parentElement && i < 3 && node.parentElement.querySelectorAll("input[type=file]").length === 1; i++) node = node.parentElement;
  return node || null;
}

/** How many entries of a list show exactly this file name (never a part of
 * one: "CV.pdf" is not "Old CV.pdf"). */
function listedTimes(list, name) {
  const want = fileName(name);
  if (!list || !want) return 0;
  const items = uploadedItems(list);
  const entries = items.length ? items : [list];
  let n = 0;
  for (const item of entries) {
    if ([item, ...item.querySelectorAll("*")].some((el) => fileName(el.textContent) === want)) n++;
  }
  return n;
}

// A size as a list shows it ("23.34 KB", "(240 KB)", "1.2 MB", "880 bytes").
const SIZE = /(\d+(?:[.,]\d+)?)\s*(bytes|[kmg]?b)\b/gi;
const UNIT = { b: 0, bytes: 0, kb: 1, mb: 2, gb: 3 };

/**
 * The sizes shown beside each listed file of exactly this name (spec 055),
 * one entry per file: the byte counts its shown size could mean (a KB of
 * 1000 or of 1024), or [] when the list shows no size for it.
 * @returns {number[][]}
 */
export function listedFileSizes(field, name) {
  const list = listOf(field);
  const want = fileName(name);
  if (!list || !want) return [];
  const items = uploadedItems(list);
  const entries = items.length ? items.filter((it) => !items.some((o) => o !== it && o.contains(it))) : [list];
  const out = [];
  for (const item of entries) {
    if (![item, ...item.querySelectorAll("*")].some((el) => fileName(el.textContent) === want)) continue;
    const sizes = [];
    // Each part's own words, apart ("…pdf" "23.34 KB" "Successfully Uploaded!").
    const words = [item, ...item.querySelectorAll("*")]
      .filter((el) => !el.children?.length)
      .map((el) => el.textContent || "")
      .join(" ");
    for (const m of words.matchAll(SIZE)) {
      const n = Number.parseFloat(m[1].replace(",", "."));
      const p = UNIT[m[2].toLowerCase()];
      if (Number.isFinite(n) && p !== undefined) sizes.push(n * 1000 ** p, n * 1024 ** p);
    }
    out.push(sizes);
  }
  return out;
}

/** Is a shown size (any of its readings) this many bytes, give or take 1%? */
export function sameFileSize(sizes, bytes) {
  return Number.isFinite(bytes) && bytes > 0 && (sizes || []).some((s) => Math.abs(s - bytes) <= bytes * 0.01);
}

/**
 * Does this box's list show a file of exactly this name (spec 037)? Workday's
 * card lists it; another site shows its name by the box. The whole name,
 * never a part of one. `loose` (only for a file Job Catcher itself put
 * there): its name anywhere in the list ("Uploaded: resume.pdf"), or
 * shortened ("Sam_Rivera_Nor….pdf").
 */
export function fileListed(field, name, { loose = false } = {}) {
  const list = listOf(field);
  if (listedTimes(list, name) > 0) return true;
  if (!loose || !list) return false;
  const want = fileName(name);
  if (!want) return false;
  if (fileName(list.textContent).includes(want)) return true;
  return [list, ...list.querySelectorAll("*")].some((el) => {
    const [head, tail, ...more] = fileName(el.textContent).split(/…|\.\.\.(?=\S)/);
    return !more.length && tail !== undefined && head.length >= 4 && want.startsWith(head) && want.endsWith(tail);
  });
}

/** The upload card's files as shown: how many, how many with our file's
 * name, and whether its name is on the page. */
function cardState(field, file) {
  const card = cardOf(field);
  return {
    card,
    count: uploadedItems(card).length,
    named: listedTimes(card, file.name),
    onPage: (field.el.ownerDocument?.body?.textContent || "").includes(file.name),
  };
}

// Workday's own drop zone (spec 029).
const WORKDAY_DROP = /file-upload-drop-zone/i;
// A file shown as uploaded in Workday's card.
const UPLOADED = /file-upload-successful|file-upload-item|delete-file/i;

/** The upload card around a drop zone (Workday's "attachments-FileUpload"),
 * else the zone's parent. */
function uploadCard(zone) {
  for (let n = zone.parentElement, i = 0; n && i < 4; n = n.parentElement, i++) {
    if (/attachments|fileupload/i.test(n.getAttribute?.("data-automation-id") || "")) return n;
  }
  return zone.parentElement || zone;
}

/**
 * Drop the file on Workday's zone, the way a person dragging it would: only
 * on Workday's own zone, only once per write. True when dropped.
 */
function dropOn(field, file) {
  const zone = field.zone;
  if (!zone?.isConnected || !WORKDAY_DROP.test(zone.getAttribute?.("data-automation-id") || "")) return false;
  const W = win(zone);
  const dt = new W.DataTransfer();
  dt.items.add(file);
  for (const type of ["dragenter", "dragover", "drop"]) {
    let ev;
    try {
      ev = new W.DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt });
    } catch {
      ev = new W.Event(type, { bubbles: true, cancelable: true, composed: true });
    }
    // Some engines leave dataTransfer empty on a made-up drag event.
    if (!ev.dataTransfer) Object.defineProperty(ev, "dataTransfer", { value: dt });
    zone.dispatchEvent(ev);
  }
  return true;
}

// ---- Reading, snapshot, restore ------------------------------------------

// What a list shows before anything is chosen, beyond "Select…": iCIMS's
// "— Make a Selection —", Taleo's "Not Specified" (spec 044).
const NO_CHOICE = /^[\s—–-]*(not specified|make a selection|select( one| an option)?|choose( one| an option)?|please (select|choose)( one)?)?[\s—–.-]*$/i;

// A drawn list's caption before a choice ("— Make a Selection —"); never a
// real option like "Not Specified" a person may have chosen.
// A list's first entry when it only says nothing is chosen yet (085 E).
const FIRST_NO_CHOICE = /^[\s—–.-]*(no answer|no selection|none selected|not selected|(please )?(select|choose)( one| an option)?|)[\s—–.…-]*$/i;
const DRAWN_NO_CHOICE = /^[\s—–-]*(make a selection|select( one| an option)?|choose( one| an option)?|please (select|choose)( one)?)?[\s—–.-]*$/i;

// A drawn list's "nothing chosen yet" words, in a part of their own.
const PLACEHOLDER_PART = '[part~="placeholder"], [id*="placeholder" i], [class*="placeholder" i]';

/** What a shadow-root list shows as chosen (spec 060 D): its box's words, never its placeholder's. */
function chosenText(el) {
  const copy = el.cloneNode(true);
  for (const p of copy.querySelectorAll(PLACEHOLDER_PART)) p.remove();
  return textOf(copy);
}

/** What the page shows in a field right now ("" when empty). */
export function readField(field) {
  const el = field.el;
  switch (field.kind) {
    case "date":
      // A date asked in parts (085 B1): what every part holds, as one date.
      if (field.parts) return partsDate(field);
      return el.value || "";
    case "text":
    case "textarea":
    case "month":
      return el.value || "";
    case "unknown":
      // A box no driver works (085 B1): what it shows, only to tell it's not empty.
      return (field.pieces || [el]).map(pieceValue).filter(Boolean).join(" ");
    case "spin":
      return el.value || "";
    case "chips":
      return chipsOf(el).join(", ");
    case "editable":
      return (el.textContent || "").trim();
    case "select": {
      const o = el.options[el.selectedIndex];
      const label = o ? o.textContent.trim() : "";
      if (isPlaceholderOption(label) && !o?.value) return "";
      // A date part's own caption on top ("Day", "Month", "Year" with no
      // value, Pinpoint 085 E): nothing chosen yet, never an answer.
      if (o && !o.value && el.selectedIndex === 0 && DATE_CAPTION.test(label)) return "";
      // …or a prompt in so many words ("Select your location of residence and
      // language", Jobvite's gate, 085 E): nothing chosen yet.
      if (o && !o.value && el.selectedIndex === 0 && SELECT_PROMPT.test(label)) return "";
      // Taleo's first "Not Specified" (value -1000) is no choice (spec 044).
      // A list's first entry that says nothing is chosen (085 E: JazzHR's
      // "No answer" and "-- No answer --", "Select...", "--"), or an entry
      // the page itself marks as no selection: still empty.
      if (o && ((el.selectedIndex === 0 && FIRST_NO_CHOICE.test(label)) || /(^|_)no_?selection$/i.test(o.value || ""))) return "";
      return o && NO_CHOICE.test(label) && (!o.value || /^-\d+$/.test(o.value)) ? "" : label;
    }
    case "radio":
    case "buttons":
    case "checkbox_list": {
      const on = (field.options || []).filter((o) => isOn(o.el));
      return on.map((o) => o.label).join(", ");
    }
    case "checkbox":
      return isOn(el) ? "Yes" : "";
    case "file":
      return el.files?.[0]?.name || "";
    case "combobox": {
      if (el.tagName !== "INPUT") {
        // select2: its rendered choice, never its placeholder (072 D2c).
        if (select2Source(el)) return select2Chosen(el);
        const t = isListTrigger(el) ? chosenText(el) : textOf(el);
        return isPlaceholderOption(t) || DRAWN_NO_CHOICE.test(t) ? "" : t;
      }
      // react-select & co keep the choice in a "single value" element next to
      // the input, which holds only what's being typed. Never the whole box's
      // text (it can hold the label or other fields).
      const box = comboBox(el);
      const chosen = box === el ? null : box.querySelector(CHOSEN);
      // A list you may pick several in (Greenhouse's "Race/Ethnicity, check
      // all that apply", 053): each choice is a chip of its own.
      const many = !chosen && box !== el ? [...box.querySelectorAll(reactSelect.many)].map(textOf).filter(Boolean) : [];
      const shown = chosen ? textOf(chosen) : many.join(", ");
      // A Country / State list that shows its choice in a part of its own
      // beside an empty search box (Paylocity, 087 T501): that choice.
      const drawn = !shown && !el.value && placeLevel(field) ? shownChoice(el, field.question) : "";
      return (shown && !isPlaceholderOption(shown) ? shown : "") || el.value || drawn || "";
    }
    default:
      return "";
  }
}

// A file shown as attached beside its box (074: Ashby empties its file box
// once it has read the résumé and shows "Resume.pdf · Delete file · Replace"
// instead): a leaf that is a file's name, and a button to take it off.
const SHOWN_FILE = /^[^\s/\\][^/\\]{0,150}\S\.(pdf|docx?|odt|rtf|txt|md|pages)$/i;
const TAKE_OFF = /\b(delete|remove)\b/i;

/** The name of the file the page shows attached beside this file box, or "". */
export function shownAttached(field) {
  if (field?.kind !== "file" || !field.el) return "";
  // Workday's upload card has its own reading (a same-named file may be another job's, spec 055).
  if (field.el.closest?.('[data-automation-id^="file-upload"], [data-automation-id^="attachments"]')) return "";
  let n = field.el.parentElement;
  for (let i = 0; n && i < 3; i++, n = n.parentElement) {
    // Never another box's file: stop at a part holding more than one.
    if (n.querySelectorAll('input[type="file"]').length > 1) break;
    // Named by its words, aria-label or title (Ashby's real one is an icon
    // with title="Delete file" only, 080 B1).
    const off = [...n.querySelectorAll("button, [role=button]")].some((b) => TAKE_OFF.test(`${b.getAttribute("aria-label") || ""} ${b.getAttribute("title") || ""} ${b.textContent || ""}`));
    if (!off) continue;
    for (const el of n.querySelectorAll("p, span, a, div")) {
      if (el.children.length) continue;
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (SHOWN_FILE.test(t)) return t;
    }
  }
  return "";
}

/** Does the field already hold something (the user's or the page's)? */
// A date part list's caption option (readField): "Day", "Month", "Year", "DD"…
const DATE_CAPTION = /^\W*(day|month|year|dd|mm|yyyy|yy)\W*$/i;
// A list's first, valueless prompt: "Select your…", "-- Please choose --", "Pick one".
const SELECT_PROMPT = /^\W*(please\s+)?(select|choose|pick)\b/i;

export function hasValue(field) {
  if (field?.kind === "file" && !field.el?.files?.length && shownAttached(field)) return true;
  const v = readField(field).trim();
  // A phone box that holds only its country code ("+1") is still empty.
  return v !== "" && !(field.hints?.dialCode && /^\+\s?\d{1,4}$/.test(v));
}

export function snapshot(field) {
  const el = field.el;
  switch (field.kind) {
    case "radio":
    case "checkbox_list":
    case "checkbox":
      return { checked: (field.options || [{ el }]).map((o) => isOn(o.el)) };
    case "date":
      if (field.parts) return { parts: Object.fromEntries(Object.entries(field.parts).map(([k, p]) => [k, p.el.tagName === "SELECT" ? { index: p.el.selectedIndex } : { value: p.el.value }])) };
      return { value: el.value };
    case "buttons":
      return { pressed: (field.options || []).map((o) => isOn(o.el)) };
    case "select":
      return { index: el.selectedIndex };
    case "file":
      return { files: el.files ? [...el.files] : [] };
    case "combobox":
      return { shown: readField(field) };
    case "chips":
      return { chips: chipsOf(el) };
    default:
      return { value: field.kind === "editable" ? el.textContent : el.value };
  }
}

/** Can Undo put this field back exactly? (A radio can't be un-chosen in a
 *  way a framework notices; only a previous choice can be re-chosen.) */
export function canRestore(field, snap) {
  // A list that showed a choice is chosen back; an empty one needs its clear
  // button, or a list of its own whose "Select One" can be chosen again
  // (Workday's, spec 052: Undo said nothing and left "Yes").
  if (field.kind === "combobox") return !!snap.shown || !!clearControl(field) || (field.el?.tagName !== "INPUT" && !emptyLocked(field, snap));
  if (field.kind === "buttons") return snap.pressed.some(Boolean);
  if (field.kind === "radio") return snap.checked.some(Boolean);
  return true;
}

/**
 * A Workday list the page requires, that showed no choice before: its
 * "Select One" is greyed out and can't be picked (seen live on Intel's
 * veteran and NVIDIA's gender lists, 080 A1), so Undo never opens it to try —
 * a try left the list open. The panel says Workday won't empty it.
 */
export function emptyLocked(field, snap) {
  return field.kind === "combobox" && !snap?.shown && !!field.hints?.required && workdayList.detect(field.el);
}

function clearControl(field) {
  const box = comboBox(field.el);
  return box.querySelector?.('[aria-label*="clear" i], [aria-label*="remove" i], [class*="clear-indicator"], [class*="ClearIndicator"]');
}

/**
 * Open a list and choose its no-choice row ("Select One"), the way it was
 * before Job Catcher chose (spec 052). True only when the box then shows
 * no choice; otherwise the list is closed and nothing else is picked.
 */
async function chooseNoChoice(field) {
  const doc = field.el.ownerDocument;
  await closeOpenLists(doc);
  const before = new Set(visibleOptions(field).map((o) => o.el));
  openCombo(field);
  ours.set(field.el, before);
  let row = null;
  for (let t = 0; t < 15 && !row; t++) {
    await sleep(100);
    row = [...doc.querySelectorAll(`[role="option"], ${OPTION_BODY}`)].find((o) => shown(o) && isPlaceholderOption(textOf(o)));
  }
  if (row) {
    pointerClick(row.querySelector(LEAF) || row.querySelector(OPTION_BODY) || row);
    await sleep(80);
  }
  // Closed by its own box (it says aria-expanded while open — all 0.79.0
  // could see of Workday's open list; its pop-up's markup was never found,
  // 080 A1), then any list still up.
  await closeCombo(field, before);
  await closeOpenLists(doc);
  return !!row && !readField(field).trim();
}

export function restore(field, snap) {
  return asWriter(field, () => restoreNow(field, snap));
}

async function restoreNow(field, snap) {
  const el = field.el;
  switch (field.kind) {
    case "radio": {
      const i = snap.checked.findIndex(Boolean);
      if (i < 0) return false;
      clickChoice(field.options[i].el);
      if (field.options[i].el.tagName !== "INPUT") await until(() => isOn(field.options[i].el), CHOICE_SETTLE_MS);
      return isOn(field.options[i].el);
    }
    case "checkbox_list":
    case "checkbox": {
      const opts = field.options || [{ el }];
      opts.forEach((o, i) => {
        if (isOn(o.el) !== snap.checked[i]) clickChoice(o.el);
      });
      if (opts.some((o) => o.el.tagName !== "INPUT")) await until(() => opts.every((o, i) => isOn(o.el) === snap.checked[i]), CHOICE_SETTLE_MS);
      return true;
    }
    case "date":
      if (snap.parts) return restoreParts(field, snap);
      setNativeValue(el, snap.value || "");
      return true;
    case "buttons": {
      const i = snap.pressed.findIndex(Boolean);
      if (i < 0) return false;
      pointerClick(field.options[i].el);
      return true;
    }
    case "select": {
      // As a choice is made (React keeps its own copy of the value), then read back.
      const value = el.options[snap.index]?.value ?? "";
      const setter = nativeSetter(el);
      if (setter) setter.call(el, value);
      el.selectedIndex = snap.index;
      fire(el, "Event", "input");
      fire(el, "Event", "change");
      return el.selectedIndex === snap.index;
    }
    case "file": {
      if (!win(field.el).DataTransfer) return false;
      const dt = new (win(el).DataTransfer)();
      for (const f of snap.files) dt.items.add(f);
      el.files = dt.files;
      fire(el, "Event", "change");
      return true;
    }
    case "combobox": {
      if (!snap.shown) {
        if (select2Source(field.el)) return clearSelect2(field);
        const clear = clearControl(field);
        if (clear) {
          pointerClick(clear);
          return true;
        }
        if (field.el.tagName === "INPUT") return twinBack(field, "");
        // A list of its own (Workday's "Select One"): its no-choice row is
        // chosen again. Put back only when the box then shows no choice.
        return (await chooseNoChoice(field)) || (await twinBack(field, ""));
      }
      return (await writeCombo(field, [snap.shown], { wait: 1500 })).ok || (await twinBack(field, snap.shown));
    }
    case "chips":
      return removeChips(el, snap.chips);
    case "editable":
      el.textContent = snap.value || "";
      fire(el, "InputEvent", "input");
      return true;
    default:
      setNativeValue(el, snap.value || "");
      return true;
  }
}

/**
 * A drawn list that keeps a <select> beside it (BambooHR's hidden one, 089):
 * that <select> set back to the choice the box showed ("" = its no-choice
 * one) and told, so the list draws it. True when the box then shows it.
 */
async function twinBack(field, shown) {
  const sel = twinSelect(field.el);
  if (!sel) return false;
  const want = tidy(shown || "");
  const opt = [...sel.options].find((o) => (want ? sameChoice(tidy(o.textContent), want) : o.value === "" || isPlaceholderOption(tidy(o.textContent))));
  if (!opt) return false;
  const setter = nativeSetter(sel);
  if (setter) setter.call(sel, opt.value);
  else sel.value = opt.value;
  fire(sel, "Event", "input");
  fire(sel, "Event", "change");
  await sleep(80);
  const now = readField(field);
  return want ? sameChoice(now, want) : !now || isPlaceholderOption(now);
}

/**
 * Write the first candidate value that fits this field.
 * @param {import("./scan.js").Field} field
 * @param {Array<string|File>} candidates
 * @returns {Promise<{ok: boolean, actual?: string, reason?: string}>}
 */
export function writeField(field, candidates) {
  return asWriter(field, () => writeFieldNow(field, candidates));
}

async function writeFieldNow(field, candidates) {
  if (!candidates?.length) return { ok: false, reason: "no_data" };
  try {
    switch (field.kind) {
      case "text":
        if (field.place && suggestBoxOf(field.el)) return await writeTypeahead(field, candidates);
        // Any other box that shows suggestions to pick from (085 B1): only a suggestion that is the answer.
        if (field.universal && ownSuggestions(field.el)) return await writeSuggestPick(field, candidates);
        return writeText(field, candidates);
      case "textarea":
      case "editable":
        return writeText(field, candidates);
      case "date":
        if (field.parts) return await writeSplitDate(field, candidates);
        return pickerDate(field) ? await writePickerDate(field, candidates) : writeDate(field, candidates);
      case "month":
        return writeDate(field, candidates);
      case "select":
        return writeSelect(field, candidates);
      case "radio":
      case "buttons":
      case "checkbox_list":
      case "checkbox":
        return writeChoice(field, candidates);
      case "combobox":
        return await writeCombo(field, candidates);
      case "spin":
        return writeSpin(field, candidates);
      case "chips":
        return await writeChips(field, candidates);
      case "file":
        return await writeFile(field, candidates);
      case "unknown":
        // A box no driver works (085 B1): never written, the user's.
        return { ok: false, reason: "unknown_widget" };
      default:
        return { ok: false, reason: "no_data" };
    }
  } catch (e) {
    return { ok: false, reason: "rejected", error: String(e?.message || e) };
  }
}
