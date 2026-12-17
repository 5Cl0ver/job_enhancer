// Is a control on screen for a person (spec 017, research R1–R2)? Judged by
// RENDERING, the way Chrome's own autofill does. aria-hidden / inert on an
// ancestor still count — the page behind a pop-up, an off-canvas drawer and
// spam traps live there — EXCEPT inside an open pop-up: pop-up libraries
// (MUI v4's ModalManager, the aria-hidden package) put aria-hidden on the
// pop-up's own ancestors while it's open. Reading that as "invisible" made
// the scanner blind to every field of Paycom's "Getting You Started" pop-up.
// DOM only: unit-tested in test/never-blind.spec.js.

/** An open pop-up: what a person is looking at, whatever its ancestors say. */
export const POPUP = 'dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"], mat-dialog-container, sdf-dialog, sdf-modal';

const CHOICE = /^(radio|checkbox|file)$/i;

/** Why a control isn't on screen for a person, or "" when it is. */
export function hiddenReason(el) {
  if (!el?.isConnected) return "detached";
  const type = el.getAttribute?.("type") || "";
  const typed = (el.tagName === "INPUT" && !CHOICE.test(type)) || el.tagName === "TEXTAREA";
  // A control a library keeps in sync behind a drawn one (MUI's native
  // select input): hidden from screen readers AND out of the tab order.
  if (el.getAttribute?.("aria-hidden") === "true" && el.getAttribute?.("tabindex") === "-1") return "proxy";
  // A spam trap that says so (087 T504): "Please leave this field blank", a
  // name like "honeypot" — whatever its rendering, inside a pop-up or a
  // locked form too, where the rules below let boxes through.
  if (typed && honeypot(el)) return "honeypot";
  if (el.closest?.("[aria-hidden=true], [inert]") && !el.closest?.(POPUP)) return "hidden_from_page";
  const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
  if (style && (style.display === "none" || style.visibility === "hidden")) return "not_rendered";
  if (typeof el.checkVisibility === "function") {
    // display:none on an ancestor, content-visibility:hidden, visibility:hidden.
    if (!el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })) return "not_rendered";
    // A see-through box to type in (a radio or checkbox drawn over its icon
    // is judged by its label instead, in scan.js).
    // A react-select that holds a choice draws it beside its see-through
    // search box: an answered question, still on screen (spec 057).
    if (typed && !el.checkVisibility({ opacityProperty: true }) && !answeredSelect(el) && !listOnlyInput(el)) return "see_through";
  } else if (el.closest?.("[hidden]") && !el.getClientRects?.().length) {
    return "not_rendered";
  }
  const rects = el.getClientRects?.();
  if (rects && rects.length === 0) return "no_size";
  // Spam traps ("honeypots") only bots fill: parked far off the page, a
  // speck of a box, or a box to type in that's out of the tab order.
  // Filling one can get an application thrown out.
  const r = el.getBoundingClientRect?.();
  if (r) {
    // Page coordinates, with room for scrolled boxes: a long pop-up that
    // scrolls inside itself puts its top boxes above the view — those are real.
    const view = el.ownerDocument?.defaultView;
    const x = view?.scrollX || 0;
    const y = view?.scrollY || 0;
    const width = Math.max(el.ownerDocument?.documentElement?.scrollWidth || 0, view?.innerWidth || 0);
    if (r.right + x < -500 || r.left + x > width + 500 || r.bottom + y < -5000) return "off_page";
    if (typed && r.width > 0 && r.height > 0 && r.width <= 2 && r.height <= 2 && !listOnlyInput(el)) return "speck";
  }
  if (typed && el.getAttribute?.("tabindex") === "-1" && !lockedForm(el)) return "trap";
  return "";
}

// A form that took every box out of the tab order at once is locked, not
// trapped (085 E: Teamtailor's form waits, dimmed and tabindex=-1, until its
// "qualifying" Yes/No questions are answered — 11 real boxes were dropped as
// spam traps). A spam trap is one box; three or more out of the tab order are
// the form's own state. (Counted once a second per form.)
const LOCKED_MIN = 3;
const lockedSeen = new WeakMap();
const UNTABBED = 'input[tabindex="-1"]:not([type=hidden]):not([type=radio]):not([type=checkbox]):not([type=file]):not([type=submit]):not([type=button]), textarea[tabindex="-1"]';
function lockedForm(el) {
  const scope = el.form || el.closest?.("form");
  if (!scope?.querySelectorAll) return false;
  const now = Date.now();
  const seen = lockedSeen.get(scope);
  if (seen && now - seen.at < 1000) return seen.locked;
  const locked = scope.querySelectorAll(UNTABBED).length >= LOCKED_MIN;
  lockedSeen.set(scope, { at: now, locked });
  return locked;
}

export const isOnScreen = (el) => hiddenReason(el) === "";

// The words a spam trap tells people ("Please leave this field blank", "If you
// are human, leave this empty"), and the names pages give one (BambooHR's
// "nickname_hpcsaf", "honeypot", "hp_field"). Recorded on BambooHR and
// Recruitee pages (2026-12-17).
// Only the whole sentence: "leave blank if none" (a middle name) is a real box.
const TRAP_WORDS = /^(?:please\s+)?(?:leave|keep)\s+(?:this|it)(?:\s+(?:field|box|input))?\s+(?:blank|empty)\s*[.!]?$|^(?:please\s+)?do\s+not\s+fill\s+(?:in\s+)?(?:this|it)(?:\s+(?:field|box|input|out|in))?\s*[.!]?$|\bif you are (?:a )?human\b|\b(?:ro)?bots? only\b/i;
const TRAP_NAME = /honey[\s_-]?pot|hpcsaf|(?:^|[\s_-])hp[_-]?(?:field|check|trap|input)\b|\bbot[_-]?(?:trap|field|check)\b/i;

/** Does this box say it is a spam trap, by its words or its name? */
export function honeypot(el) {
  const attr = (k) => String(el.getAttribute?.(k) || "");
  if (TRAP_NAME.test(`${attr("name")} ${attr("id")} ${attr("autocomplete")} ${attr("data-bi-id")}`)) return true;
  let label = "";
  try {
    label = [...(el.labels || [])].map((l) => l.textContent).join(" ") || el.closest?.("label")?.textContent || "";
  } catch {
    label = "";
  }
  const clean = (t) => String(t || "").replace(/[*:]+/g, " ").replace(/\s+/g, " ").trim();
  return [label, attr("aria-label"), attr("placeholder"), attr("title")].some((t) => TRAP_WORDS.test(clean(t)));
}

/**
 * A react-select you can't type in (isSearchable off: Pinpoint's self-ID
 * lists, 085 E): its focus box is a see-through speck by design
 * (inputmode=none, a "dummyInput"), but the list's own control is right
 * there on screen — the box a person presses.
 */
export function listOnlyInput(el) {
  if (el?.getAttribute?.("role") !== "combobox" || el.getAttribute("inputmode") !== "none") return false;
  const control = el.closest?.('[class*="select__control"], [class*="-control"]');
  if (!control || control === el) return false;
  if (typeof control.checkVisibility === "function" && !control.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const r = control.getBoundingClientRect?.();
  return !r || (r.width > 4 && r.height > 4);
}

/**
 * A react-select's search box (role=combobox) whose control shows a chosen
 * value ("select__single-value", a multi-value chip): the library hides the
 * empty box once something is picked, but the question is right there.
 */
export function answeredSelect(el) {
  if (el?.getAttribute?.("role") !== "combobox") return false;
  const control = el.closest?.('[class*="select__control"], [class*="-control"]');
  const chosen = control?.querySelector?.('[class*="single-value"], [class*="singleValue"], [class*="multi-value__label"]');
  if (!chosen || !String(chosen.textContent || "").trim()) return false;
  return typeof chosen.checkVisibility !== "function" || chosen.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}
