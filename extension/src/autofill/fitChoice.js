// Value to choice, parent lists first (spec 087 PR 5, T501). The live runs
// on BambooHR, Paylocity and Pinpoint left the State list "no_option" and the
// Country list silent:
//   - BambooHR draws State BEFORE Country, so the child list was worked
//     first, while the page still had no country chosen;
//   - a State list a page fills only once its Country is chosen is empty
//     the moment it is opened ("options: []"), and was given up at once;
//   - Paylocity shows the chosen country ("United States") in a part of its
//     own beside an empty search box, so the list read as empty.
// This module says which boxes are a parent (Country) and which its children
// (State / Province / County), puts parents first, reads what a drawn list
// shows as chosen, waits for a child list to get its choices, and fits a
// value to one choice (a state's code or name, a country's usual names):
// exactly one, never a close guess.
// DOM reads only (no chrome.*): unit-tested in test/coverage-087.spec.js.

import { isPlaceholderOption } from "./classify/answers.js";
import { countryForms, stateForms } from "./classify/profileKeys.js";

const LIST_KINDS = new Set(["select", "combobox"]);
const PARENT = /\bcountry\b|\bnation\b/i;
const CHILD = /\bstate\b|\bprovince\b|\bregion\b|\bcounty\b|\bterritory\b|\bprefecture\b/i;
// Never a place list: "state your reason", "country code" (a phone's), "citizenship".
const NOT_PLACE = /\bcode\b|\bdial|\bphone\b|citizen|nationality|\bauthori[sz]ed\b|\bvisa\b|\bstate (your|why|the reason)\b|\bstatement\b|\bstatus\b/i;
// A whole place in one box ("City, State, Country", "Location", "Where do you
// plan on working from?"): a place typeahead, neither a parent nor a child list.
const WHOLE_PLACE = /\bcity\b|\btown\b|\blocation\b|\baddress\b|\bwhere\b|\bzip\b|\bpostal\b/i;

const words = (f) => [f?.question, f?.hints?.name, f?.hints?.id, f?.hints?.autocomplete].filter(Boolean).join(" ").replace(/[_.[\]-]+/g, " ");

/** "parent" (a Country list), "child" (State / Province / County list), or "" for any other box. */
export function placeLevel(field) {
  if (!field || !LIST_KINDS.has(field.kind) || field.place) return "";
  const w = words(field);
  const q = String(field.question || "");
  if (!w || q.length > 60 || NOT_PLACE.test(q) || WHOLE_PLACE.test(q) || (PARENT.test(q) && CHILD.test(q))) return "";
  const auto = String(field.hints?.autocomplete || "").toLowerCase();
  if (/\bcountry(-name)?\b/.test(auto)) return "parent";
  if (/\baddress-level1\b/.test(auto)) return "child";
  if (PARENT.test(w) && !CHILD.test(q)) return "parent";
  if (CHILD.test(w)) return "child";
  return "";
}

/** The part of the page a box belongs to: its form, else its document. */
function scopeOf(field) {
  return field?.el?.closest?.("form") || field?.el?.ownerDocument || null;
}

/**
 * The boxes in the page's order, except that a Country list is worked before
 * any State / County list of its own form that the page draws above it
 * (BambooHR). Every other box keeps its place.
 * @template T
 * @param {T[]} fields
 * @returns {T[]}
 */
export function parentFirst(fields) {
  const list = [...(fields || [])];
  const out = [];
  const moved = new Set();
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (moved.has(f)) continue;
    if (placeLevel(f) === "child") {
      const scope = scopeOf(f);
      // Its own form's Country lists drawn after it go first.
      for (let j = i + 1; j < list.length; j++) {
        const p = list[j];
        if (!moved.has(p) && placeLevel(p) === "parent" && scopeOf(p) === scope) {
          out.push(p);
          moved.add(p);
        }
      }
    }
    out.push(f);
  }
  return out;
}

/** Is there a Country list in this child's form (worked before it)? */
export function hasParent(field, fields) {
  if (placeLevel(field) !== "child") return false;
  const scope = scopeOf(field);
  return (fields || []).some((p) => p !== field && placeLevel(p) === "parent" && scopeOf(p) === scope);
}

const clean = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
const fold = (t) =>
  clean(t)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[.,'’()]/g, "")
    .replace(/\s*[-–—]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const DRAWN_PROMPT = /^[\s\-–—]*(select|choose|pick|please select)\b.*$|^[\s\-–—]*$/i;

/** A choice list's own "nothing chosen yet" words ("Select a state", "–Select–", its own label). */
export function isPrompt(text, question = "") {
  const t = clean(text);
  if (!t) return true;
  if (isPlaceholderOption(t) || DRAWN_PROMPT.test(t)) return true;
  const q = fold(String(question).replace(/[*:]+$/, ""));
  return !!q && fold(t) === q;
}

/**
 * What a drawn list whose box is a search input shows as chosen, beside that
 * input inside the list's own box (Paylocity: "<div>United States</div>" next
 * to an empty search box), or "" when it shows nothing or only its prompt.
 * Only the box around this one input (it holds no other control), at most
 * 3 levels up, and only short text that is no prompt and not its question.
 * @param {Element} el the list's input
 * @param {string} [question]
 */
export function shownChoice(el, question = "") {
  if (!el || el.tagName !== "INPUT") return "";
  // Only inside the list's own drawn box (the part that says it opens a list).
  const list = el.closest?.('[aria-haspopup="listbox"], [role="combobox"]:not(input)');
  if (!list) return "";
  let box = el.parentElement;
  for (let hop = 0; box && hop < 3 && list.contains(box); hop++, box = box.parentElement) {
    if (box.matches?.("label, form, fieldset, body")) return "";
    const controls = box.querySelectorAll('input:not([type=hidden]), select, textarea, [role=combobox], [role=listbox], button');
    if ([...controls].some((c) => c !== el && !(c.tagName === "SELECT" && hiddenTwin(c)) && c.tagName !== "BUTTON")) return "";
    // A sibling part holding only text, before the input's own part — never
    // the list's placeholder (named so, or what the input says describes it).
    const described = new Set(String(el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
    for (const part of box.children) {
      if (part.contains(el)) break;
      if (part.querySelector?.("input, select, textarea, button, svg, i, img")) continue;
      if (described.has(part.id) || /placeholder/i.test(`${part.id || ""} ${part.getAttribute?.("class") || ""}`)) continue;
      const t = clean(part.textContent);
      if (t && t.length <= 80 && !isPrompt(t, question)) return t;
    }
  }
  return "";
}

/** A <select> the page keeps out of sight behind a drawn list (aria-hidden, no size, or display:none). */
function hiddenTwin(sel) {
  if (sel.getAttribute?.("aria-hidden") === "true" || sel.getAttribute?.("tabindex") === "-1") return true;
  const style = sel.ownerDocument?.defaultView?.getComputedStyle?.(sel);
  return !!style && (style.display === "none" || style.opacity === "0" || style.visibility === "hidden");
}

/**
 * The <select> a drawn list keeps beside it (Pinpoint's, with the same id as
 * the list's input; BambooHR's hidden one): its choices' words, prompts left
 * out. [] when there is none or it holds no choice yet.
 * @param {Element} el the list's input or button
 * @returns {string[]}
 */
export function twinChoices(el) {
  const sel = twinSelect(el);
  if (!sel) return [];
  return [...sel.options].map((o) => clean(o.textContent)).filter((t) => t && !isPrompt(t));
}

/** The one <select> in the list's own box (3 levels up at most), or null. */
export function twinSelect(el) {
  if (!el || el.tagName === "SELECT") return null;
  const root = el.getRootNode?.() || el.ownerDocument;
  // Same id as the list's input (Pinpoint renders both).
  if (el.id) {
    const same = [...(root.querySelectorAll?.("select") || [])].find((s) => s.id === el.id);
    if (same) return same;
  }
  let box = el.parentElement;
  for (let hop = 0; box && hop < 4; hop++, box = box.parentElement) {
    if (box.matches?.("form, fieldset, body")) return null;
    const selects = box.querySelectorAll("select");
    const typed = [...box.querySelectorAll('input:not([type=hidden]), textarea, [role=combobox]')].filter((c) => c !== el);
    if (typed.length) return null;
    if (selects.length === 1) return selects[0];
    if (selects.length > 1) return null;
  }
  return null;
}

/**
 * The ways a place answer can be worded for a list: a state's name and code
 * ("Oregon", "OR"), a country's usual names. Any other value as given.
 * @param {string[]} candidates
 * @param {"parent"|"child"|""} level
 */
export function placeWordings(candidates, level) {
  const out = [];
  const add = (v) => {
    const t = clean(v);
    if (t && !out.some((x) => fold(x) === fold(t))) out.push(t);
  };
  for (const c of candidates || []) {
    if (level === "parent") for (const f of countryForms(c)) add(f);
    else if (level === "child") for (const f of stateForms(c)) add(f);
    add(c);
  }
  return out;
}

/**
 * The index of the ONE choice that says this value, else -1: a whole-words
 * match of any of its wordings, ignoring case, dots and accents. Two choices
 * saying it (or none) → -1: a blank is never a wrong answer.
 * @param {string[]} candidates the answer's wordings, best first
 * @param {Array<string|{label: string}>} choices
 * @param {{level?: "parent"|"child"|""}} [opts]
 */
export function fitChoice(candidates, choices, { level = "" } = {}) {
  const labels = (choices || []).map((c) => sayings(typeof c === "string" ? c : c?.label));
  for (const want of placeWordings(candidates, level)) {
    const w = fold(want);
    if (!w) continue;
    const hits = labels.reduce((acc, says, i) => (says.includes(w) ? [...acc, i] : acc), []);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return -1;
  }
  return -1;
}

/** What a choice says, folded: as written, and without a code after it ("United States (+1)", "Oregon (OR)", "Canada +1"). */
function sayings(label) {
  const raw = clean(label);
  const bare = raw.replace(/\s*\(\s*\+?[\w-]{1,4}\s*\)\s*$/, "").replace(/\s+\+\d{1,4}\s*$/, "");
  return [...new Set([fold(raw), fold(bare)].filter(Boolean))];
}

/**
 * Wait (bounded) for a child list to be ready after its parent was chosen:
 * not disabled, and its kept <select> (when it has one) holding choices.
 * A list with no kept <select> is opened and waited on by the writer itself.
 * Resolves true when ready, false when the time ran out.
 * @param {{el: Element, kind: string}} field
 * @param {{ms?: number, stepMs?: number, sleep?: (ms: number) => Promise<void>}} [opts]
 */
export async function childReady(field, { ms = 2500, stepMs = 100, sleep = (t) => new Promise((r) => setTimeout(r, t)) } = {}) {
  const el = field?.el;
  if (!el) return false;
  const ready = () => {
    if (!el.isConnected) return true; // redrawn: the next look finds the new one
    if (el.disabled || el.getAttribute?.("aria-disabled") === "true") return false;
    if (field.kind === "select") return [...el.options].filter((o) => !isPrompt(o.textContent)).length > 0;
    const twin = twinSelect(el);
    return !twin || twinChoices(el).length > 0;
  };
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() >= end) return false;
    await sleep(stepMs);
  }
  return true;
}
