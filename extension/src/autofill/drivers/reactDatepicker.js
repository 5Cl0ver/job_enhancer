// react-datepicker (Ashby's "When can you start?", 072 D2b): a plain text
// <input> in .react-datepicker__input-container, inside
// .react-datepicker-wrapper; the question is a <label> beside the wrapper
// (its `for` names the field, never the input, which has no id). The input
// takes a date typed in the site's own format, opens a calendar on focus and
// closes it on Escape. That format is read from its placeholder
// ("DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"); with none ("Pick date..."),
// the library's default (MM/DD/YYYY) is used only when the date can't be
// read the other way round (its day is over 12, or day and month are equal).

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

const FORMATS = [
  { order: "dmy", re: /^(d{1,2})([/.\- ])(m{1,2})\2(y{2}|y{4})$/ },
  { order: "mdy", re: /^(m{1,2})([/.\- ])(d{1,2})\2(y{2}|y{4})$/ },
  { order: "ymd", re: /^(y{4})([/.\- ])(m{1,2})\2(d{1,2})$/ },
];

/** The date format a picker shows in its placeholder: {order, sep, year} — or null when it doesn't say. */
export function pickerFormat(el) {
  const p = String(el?.getAttribute?.("placeholder") || "").trim().toLowerCase();
  for (const { order, re } of FORMATS) {
    const m = re.exec(p);
    if (m) return { order, sep: m[2], year: (order === "ymd" ? m[1] : m[4]).length };
  }
  return null;
}

/** Could this date be read the other way round (day and month swapped)? */
export const swappable = (d) => d.getDate() <= 12 && d.getDate() !== d.getMonth() + 1;

/** A date as the picker takes it typed, in its format (MM/DD/YYYY when it says none). */
export function pickerText(d, format = null) {
  const p2 = (n) => String(n).padStart(2, "0");
  const { order = "mdy", sep = "/", year = 4 } = format || {};
  const y = year === 2 ? p2(d.getFullYear() % 100) : String(d.getFullYear());
  const [m, day] = [p2(d.getMonth() + 1), p2(d.getDate())];
  if (order === "dmy") return [day, m, y].join(sep);
  if (order === "ymd") return [y, m, day].join(sep);
  return [m, day, y].join(sep);
}

export const reactDatepicker = {
  id: "react_datepicker",
  popup: POPUP,
  detect: (el) => el?.tagName === "INPUT" && !!el.matches?.(INPUT),
};
