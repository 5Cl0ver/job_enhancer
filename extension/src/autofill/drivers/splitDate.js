// A date asked in separate boxes (085 B1): "Date available" over a Month, a
// Day and a Year list (or boxes marked MM / DD / YYYY). Read one at a time,
// each box only says "Month": the date's question was lost and the whole
// date went into each part. scan.js joins such a group into ONE date box
// (kind "date" with `parts`), asked by the group's own name; widgets.js
// writes each part and reads every part back (a part that doesn't hold puts
// them all back, and the box goes to the user).
//
// A part is told by its own words ("Month", "MM", a name like "dob_month")
// or, for a list, by its choices (the twelve months by name; 1 to 31; years).
// Never by a count alone: twelve choices are not months unless they say so.
// A past job's or a school's dates are never joined here: the résumé
// sections fill those part by part (classify/jobHistory.js).
// DOM only. Used only with the answer matcher's switch on (scan.js `universal`).

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** A box's own words that are only a date part's name ("Month", "MM", "Year *"). */
export const PART_WORD = /^\W*(month|mm|mo|day|dd|year|yyyy|yy)\W*$/i;
const WORD_PART = { month: "month", mm: "month", mo: "month", day: "day", dd: "day", year: "year", yyyy: "year", yy: "year" };
// A name or id that says the part ("dob_month", "availableDay", "start-year").
// (Never "yearsOfExperience" or "birthday": the part's word stands alone.)
const NAME_PART = /(?:^|[^a-zA-Z])(month|day|year)(?:[^a-zA-Z]|$)|[a-z](Month|Day|Year)(?:[^a-zA-Z]|$)/;
// A past job's or a school's dates: the résumé sections' (jobHistory.js), never joined here.
// …except a date the user is available from ("What date would you be available for employment?").
const AVAILABLE = /\bavailab(le|ility)\b/i;
const HISTORY = /employ|work|experience|\bjob|position|education|school|degree|college|universit|academ|graduat/i;

const tidy = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const partOfWord = (s) => {
  const m = PART_WORD.exec(tidy(s));
  return m ? WORD_PART[m[1].toLowerCase()] : "";
};

/** A box's words that are the group's question followed by one part's name ("… - Day"), or "". */
function partAfter(own, question) {
  const t = tidy(own);
  const q = tidy(question);
  if (!q || !t.toLowerCase().startsWith(q.toLowerCase())) return "";
  return partOfWord(t.slice(q.length).replace(/^\s*[-–—:|,]\s*/, ""));
}

/** A month's number from a list's choice ("March", "Mar", "Mar.", "03"), or 0. */
export function monthOf(label) {
  const t = tidy(label).toLowerCase().replace(/\.$/, "");
  if (/^\d{1,2}$/.test(t)) return +t >= 1 && +t <= 12 ? +t : 0;
  const i = MONTH_NAMES.findIndex((m) => t === m || (t.length >= 3 && m.startsWith(t)));
  return i + 1;
}

/** Which part a list's own choices make it, or "": never by the count alone. */
function partByChoices(options) {
  const labels = (options || []).map((o) => tidy(o.label)).filter((l) => l && /[\p{L}\p{N}]/u.test(l));
  const named = labels.filter((l) => /^[a-z]/i.test(l) && monthOf(l));
  if (named.length >= 12 && new Set(named.map(monthOf)).size === 12) return "month";
  const nums = labels.filter((l) => /^\d{1,4}$/.test(l)).map(Number);
  // Every real choice a 4-digit year (a "Year" caption aside).
  const years = nums.filter((n) => n >= 1900 && n <= 2100);
  if (years.length >= 3 && years.length >= labels.length - 1) return "year";
  const days = nums.filter((n) => n >= 1 && n <= 31);
  if (days.length >= 28 && Math.max(...days) === 31 && days.length >= labels.length - 1) return "day";
  return "";
}

/** Which date part this box is ("month" | "day" | "year"), or "". */
export function datePart(field) {
  if (!["select", "text"].includes(field?.kind)) return "";
  const el = field.el;
  // A spin box (Workday's month / year boxes) has its own writer (widgets.js writeSpin, sections/workday.js).
  if (el?.getAttribute?.("role") === "spinbutton" || /^dateSection/.test(el?.getAttribute?.("data-automation-id") || "")) return "";
  const own = partOfWord(field.question) || partOfWord(field.hints?.placeholder) || partOfWord(el?.getAttribute?.("aria-label"));
  if (own) return own;
  const named = NAME_PART.exec(`${field.hints?.name || ""} ${field.hints?.id || ""}`);
  if (named) return (named[1] || named[2]).toLowerCase();
  return field.kind === "select" ? partByChoices(field.options) : "";
}

const CONTROLS = "input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea, [role=combobox], [role=listbox], [role=radio], [role=checkbox]";

/** The smallest part of the page around every one of `els`, at most `up` levels above each. */
function commonBox(els, up = 4) {
  let box = els[0].parentElement;
  for (let hop = 0; box && hop < up; hop++, box = box.parentElement) {
    if (els.every((e) => box.contains(e))) return box;
  }
  return null;
}

/**
 * Groups of date parts that make one date: 2 or 3 boxes side by side, each a
 * different part, a month and a year among them, alone in a part of the page
 * of their own, each box's own words only its part's name (or the group's
 * question). `nameOf(box, parts)` gives the group's question ("" when it has
 * none: never joined then).
 * @returns {Array<{box: Element, question: string, parts: Record<string, object>, fields: object[]}>}
 */
export function dateGroups(fields, nameOf) {
  const out = [];
  const used = new Set();
  for (let i = 0; i < fields.length; i++) {
    if (used.has(fields[i]) || !datePart(fields[i])) continue;
    // The run of date parts starting here (2 or 3 in a row).
    const run = [fields[i]];
    for (let j = i + 1; j < fields.length && run.length < 3 && datePart(fields[j]); j++) run.push(fields[j]);
    for (let n = run.length; n >= 2; n--) {
      const group = run.slice(0, n);
      const names = group.map(datePart);
      if (new Set(names).size !== n || !names.includes("month") || !names.includes("year")) continue;
      const els = group.map((f) => f.el);
      const box = commonBox(els);
      if (!box || box.matches("form, body")) continue;
      if ([...box.querySelectorAll(CONTROLS)].some((c) => !els.includes(c))) continue;
      const question = tidy(nameOf(box, group));
      if (!question || PART_WORD.test(question)) continue;
      // Each box's own words: its part's name, or the group's question (a legend read for every box).
      // (Or the group's question with its part after it: Pinpoint's "What date
      // would you be available for employment? - Day", 085 E.)
      if (!group.every((f) => partOfWord(f.question) || tidy(f.question) === question || !tidy(f.question) || partAfter(f.question, question))) continue;
      // ("Available for employment" asks when you can start: no past job's date, 085 E.)
      if (HISTORY.test([question, group[0].hints?.section, group[0].hints?.group].join(" ")) && !AVAILABLE.test(question)) continue;
      const parts = {};
      group.forEach((f, k) => (parts[names[k]] = { el: f.el, kind: f.kind, maxLength: f.hints?.maxLength || 0, placeholder: f.hints?.placeholder || "" }));
      out.push({ box, question, parts, fields: group });
      for (const f of group) used.add(f);
      break;
    }
  }
  return out;
}

/** The fill record's id for a joined date (a driver id, fillRecord.js). */
export const splitDate = { id: "split_date" };
