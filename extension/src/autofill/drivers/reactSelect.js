// react-select and the lists built like it (Greenhouse, Ashby): an <input>
// inside a "…__control" box, the choice shown in a "single-value" element
// beside the input (which holds only what's being typed), several choices as
// "multi-value" chips. Shapes only: widgets.js opens, chooses and checks.

/** The box around the input (a person presses it to open the list). */
export const BOX = "[class*=select__control], [class*=-control], [class*=Select-control], [class*=combobox]";
/** Where the chosen option shows. */
export const CHOSEN = '[class*="single-value"], [class*="singleValue"], [class*="selected-value"]';
/** One chosen option of a list you may pick several in. */
export const MANY = '[class*="multi-value__label"]';
/** The open list says it has nothing for what was typed. */
export const EMPTY = '[class*="menu-notice--no-options"], [class*="noOptionsMessage"]';

export const reactSelect = {
  id: "react_select",
  box: BOX,
  chosen: CHOSEN,
  many: MANY,
  empty: EMPTY,
  /** An input inside react-select's control box. */
  detect: (el) => el?.tagName === "INPUT" && !!el.closest?.("[class*=select__control], [class*=Select-control], [class*=select__value-container]"),
};
