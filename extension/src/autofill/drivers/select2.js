// select2 (Lever's "Which school do you attend?", 072 D2c): a
// select.select2-hidden-accessible holds every choice; beside it,
// span.select2-container > .select2-selection[role=combobox] is the box a
// person presses. Its list opens in a pop-up at the end of the page with a
// search box (.select2-search__field) and rows
// .select2-results__option (role treeitem in select2 4.0, option in 4.1).
// The choice shows in .select2-selection__rendered (its placeholder in a
// .select2-selection__placeholder while nothing is chosen).

export const SELECTION = '.select2-selection[role="combobox"]';
export const OPTION = '.select2-results__option[role="treeitem"], .select2-results__option[role="option"]';
export const SEARCH = ".select2-container--open .select2-search__field";
const RENDERED = ".select2-selection__rendered";
const PLACEHOLDER = ".select2-selection__placeholder";

/** The hidden <select> a select2 box stands for, or null. */
export function select2Source(el) {
  const box = el?.closest?.(".select2-container");
  const src = box?.previousElementSibling;
  return src?.tagName === "SELECT" && /(^|\s)select2-hidden-accessible(\s|$)/.test(src.className || "") ? src : null;
}

/** What the box shows as chosen ("" while its placeholder shows). */
export function select2Chosen(el) {
  const shown = el.querySelector?.(RENDERED);
  if (!shown || shown.querySelector(PLACEHOLDER)) return "";
  // Its title is the choice alone (the text can hold a clear button's "×").
  return String(shown.getAttribute("title") || shown.textContent || "").replace(/^\s*×\s*/, "").trim();
}

/** The open list's search box, if it has one. */
export const searchBoxOpen = (doc) => doc.querySelector(SEARCH);

export const select2 = {
  id: "select2",
  option: OPTION,
  detect: (el) => !!el?.matches?.(SELECTION) && !!select2Source(el),
};
