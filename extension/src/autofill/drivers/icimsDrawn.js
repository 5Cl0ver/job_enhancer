// A list drawn over a hidden <select> (iCIMS: select.dropdown-hide, then
// a[role=combobox] "…_icimsDropdown" and its pop-up with a search box): the
// drawn list is the box a person uses, and the one filled (spec 044).

const HIDDEN_CLASS = /(^|\s)(dropdown-hide|hidden|sr-only|visually-hidden|d-none)(\s|$)/;
export const DRAWN = '[role=combobox]:not(input):not(select), button[aria-haspopup="listbox"]';

const esc = (s) => (globalThis.CSS?.escape ? globalThis.CSS.escape(s) : String(s).replace(/"/g, '\\"'));

/** The drawn list standing in for this hidden-by-class <select>, if any. */
export function standIn(select) {
  if (!HIDDEN_CLASS.test(select.getAttribute?.("class") || "")) return null;
  const kids = [...(select.parentElement?.children || [])];
  const next = kids[kids.indexOf(select) + 1];
  if (next?.matches?.(DRAWN)) return next;
  return (select.id && select.parentElement?.querySelector?.(`[id^="${esc(select.id)}"]:is(${DRAWN})`)) || null;
}

/** A drawn list's own search box, inside its pop-up (iCIMS's "— Type to Search —"): part of that list. */
export function inStandInList(el) {
  for (let n = el.parentElement, hop = 0; n && hop < 3; n = n.parentElement, hop++) {
    const kids = [...(n.parentElement?.children || [])];
    const at = kids.indexOf(n);
    if (at >= 2 && kids[at - 1].matches?.(DRAWN) && kids[at - 2].tagName === "SELECT") return true;
  }
  return false;
}

export const icimsDrawn = {
  id: "icims_drawn",
  detect: (el) => !!el?.matches?.(DRAWN) && [...(el.parentElement?.children || [])].some((s) => s.tagName === "SELECT" && standIn(s) === el),
};
