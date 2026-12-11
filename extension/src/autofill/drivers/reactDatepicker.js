// react-datepicker (Ashby's "When can you start?", 072 D2b): a plain text
// <input> in .react-datepicker__input-container, inside
// .react-datepicker-wrapper; the question is a <label> beside the wrapper
// (its `for` names the field, never the input, which has no id). The input
// takes a date typed as MM/DD/YYYY (the library's default format), opens a
// calendar on focus and closes it on Escape.

export const INPUT = ".react-datepicker__input-container > input";
export const WRAPPER = ".react-datepicker-wrapper";
export const POPUP = ".react-datepicker-popper, .react-datepicker__tab-loop";

/** The label that names this date box: beside its wrapper (or the wrapper's box), never one holding another control. */
export function pickerLabel(el) {
  let n = el.closest?.(WRAPPER) || el.parentElement;
  for (let hop = 0; n && hop < 3; hop++, n = n.parentElement) {
    const prev = n.previousElementSibling;
    if (prev?.tagName === "LABEL" && !prev.querySelector("input, select, textarea, button")) return prev;
  }
  return null;
}

/** A date as the picker takes it typed: "MM/DD/YYYY". */
export function pickerText(d) {
  const p2 = (n) => String(n).padStart(2, "0");
  return `${p2(d.getMonth() + 1)}/${p2(d.getDate())}/${d.getFullYear()}`;
}

export const reactDatepicker = {
  id: "react_datepicker",
  popup: POPUP,
  detect: (el) => el?.tagName === "INPUT" && !!el.matches?.(INPUT),
};
