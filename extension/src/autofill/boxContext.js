// What the page says about a box beyond its words (spec 087 T209, FR-7,
// FR-11). PURE (no chrome.*, no DOM): unit-tested in
// test/box-context-087.spec.js.
//
// The app's rules engine reads it:
// - `section`: the heading the box sits under ("Voluntary disclosures").
// - `row` / `repeatable`: a box inside a repeated block ("Work Experience 2",
//   "Education 1") belongs to 085's work history; the engine skips it.
// - `autocomplete`: the box's own autocomplete token ("given-name", "tel"),
//   so a bare label ("Name", "Country") is read by what the page says it is.
// - `dial`: a phone dial-code picker ("United States +1", or the code beside
//   a phone box): Greenhouse's "Country" beside a phone is not where you live.
// - `neighbours`: up to 4 labels around it, sanitized (no digits, no "@", no
//   link, no file name: never a value, a phone number or an email).
// Never a value.

const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

const REPEAT_WORDS = /\b(work experience|experience|employment(?: history)?|work history|job history|previous (?:employer|job)|education|school|reference|position)\b/i;
const ROW_NUMBER = /(?:#\s*|\(\s*|\b)(\d{1,2})\s*\)?\s*$/;
const ROW_LEAD = /^\s*(\d{1,2})[.)]\s/;
const DIAL = /\+\s?\d{1,4}\b/;
const NOT_A_LABEL = /\d|@|https?:|www\.|\.(?:pdf|docx?|txt|rtf|png|jpe?g)\b/i;
const AUTOCOMPLETE = /^[a-z0-9-]+$/;
const NEIGHBOURS_MAX = 4;

// 091 FR-103: the labels of one job, school or reference entry, with nothing
// else said (the same list as the app's answer_anywhere/decide.py
// `_ENTRY_LABEL`). "Current company", "Desired salary" and "Location" are
// not here: they are questions about the person, asked once per form.
const ENTRY_LABEL = new RegExp(
  [
    "^(?:(?:job|position|role|work)[ /]*)?(?:title|position|role)(?: title)?$",
    "^position ?/ ?title$",
    "^(?:company|employer|organi[sz]ation)(?: name)?$",
    "^(?:present|current|start|end|from|to|until)$",
    "^(?:start|end|from|to) (?:date|month|year)$",
    "^(?:description|summary|responsibilities|duties|experience|experience summary|job description|role description)$",
    "^(?:school|degree|major|field of study|discipline)(?: name)?$",
    "^i (?:currently|still) (?:work|study) here$",
    "^currently (?:work|study) here$",
  ].join("|"),
);

/** Is this wording a résumé entry's own label ("Title", "Company", "Start date")? */
export function entryLabel(text) {
  const t = squash(String(text ?? "").toLowerCase().replace(/[^a-z0-9/ ]+/g, " "));
  return ENTRY_LABEL.test(t);
}

/**
 * 091 FR-103: an entry label under a heading that names past jobs or schools
 * (numbered or not), or beside another entry label ("Title" next to
 * "Company"), sits in a résumé entry. Its answer is that entry's, from the
 * résumé: never a past answer to some other question.
 */
export function inEntry(question, section, neighbours = []) {
  if (!entryLabel(question)) return false;
  if (REPEAT_WORDS.test(squash(section))) return true;
  return (neighbours || []).some((n) => entryLabel(typeof n === "string" ? n : n?.question));
}

/** A section heading's row number when it names a repeated block, else null. */
export function rowOf(section) {
  const s = squash(section);
  if (!s || !REPEAT_WORDS.test(s)) return null;
  const m = ROW_NUMBER.exec(s) || ROW_LEAD.exec(s);
  return m ? Number(m[1]) : null;
}

/** The autocomplete token that names the box ("section-x shipping tel" → "tel"). */
export function autocompleteOf(raw) {
  const parts = squash(raw).toLowerCase().split(" ").filter(Boolean);
  const last = parts[parts.length - 1] || "";
  if (!last || last === "on" || last === "off" || !AUTOCOMPLETE.test(last)) return "";
  return last.slice(0, 60);
}

/** Labels near the box that may go: plain words only. */
export function cleanNeighbours(labels) {
  const out = [];
  for (const l of labels || []) {
    const t = squash(typeof l === "string" ? l : l?.question);
    if (!t || t.length > 80 || NOT_A_LABEL.test(t) || out.includes(t)) continue;
    out.push(t);
    if (out.length >= NEIGHBOURS_MAX) break;
  }
  return out;
}

/**
 * @param {{hints?: object, options?: Array<string|{label: string}>}} field
 * @param {{neighbours?: Array<string|{question: string}>}} [around]
 * @returns {{section: string, row: number|null, repeatable: boolean, hidden: boolean, autocomplete: string, dial: boolean, neighbours: string[]}}
 */
export function boxContext(field, { neighbours = [] } = {}) {
  const h = field?.hints || {};
  const section = squash(h.section).slice(0, 120);
  const row = rowOf(section);
  const opts = (field?.options || []).map((o) => squash(typeof o === "string" ? o : o?.label));
  return {
    section: NOT_A_LABEL.test(section) && row == null ? "" : section,
    row,
    repeatable: row != null || inEntry(field?.question, section, neighbours),
    hidden: false, // a box Job Catcher can't see is never sent (onPage)
    autocomplete: autocompleteOf(h.autocomplete),
    dial: Boolean(h.dialCode || h.itiDial) || opts.some((o) => DIAL.test(o)),
    neighbours: cleanNeighbours(neighbours),
  };
}
