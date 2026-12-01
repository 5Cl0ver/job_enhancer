// Apply for me (spec 045), the page side's step sheet: every box on the step
// with what's in it, where its value came from, whether the form requires
// it, and whether Job Catcher flagged it "check this"; plus whether the
// site's last Submit is on the step. What the app's driver decides from
// (needs you, the step's review, the final check). PURE: unit-tested in
// test/apply-for-me-045.spec.js.
//
// Never a password, a one-time code or a card number (the same cleaning as
// the live view); a file box says only the file's NAME.
import { CHOICE_CHARS, PRIVATE, choicesOf, finalSubmitButton } from "./applyPage.js";

// Where a value came from, in the app's words (apply_sheet.SOURCES):
// profile | saved | taught | you | resume. Anything else (the AI's) says none.
export const FROM = {
  profile: "profile",
  learned: "saved",
  taught: "taught",
  history: "resume",
};
// Job Catcher's answers the user should look at (the AI's, the job history's).
const CHECK_SOURCES = new Set(["ai", "history"]);
const TYPED = new Set(["text", "combobox", "datalist", "search"]);
export const MAX_BOXES = 150;

const tidy = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * The step's boxes as the step report's sheet rows.
 * @param {Array<{id?:string, question:string, kind:string, el?:any, hints?:object, options?:Array}>} fields  the scan
 * @param {(field:object) => unknown} read  the widget reader
 * @param {{entries?:Array<{id:string, source?:string, fixed?:boolean}>, check?:Array<{id:string}>}} [report]  the fill's report
 * @param {{mine?: (field:object) => boolean, choices?: Map<string, string[]>}} [more]
 *   `mine`: the user typed or chose it themselves; `choices`: a dropdown's
 *   choices seen when the fill opened it.
 */
export function stepBoxes(fields, read, report = {}, { mine = () => false, choices } = {}) {
  const entries = new Map((report.entries || []).map((e) => [e.id, e]));
  const checks = new Set((report.check || []).map((c) => c.id));
  const out = [];
  // One row per box, never merged: the app tells a question asked twice
  // apart by its place (`k`), counted the same way as boxForFix.
  for (const f of (fields || []).filter(sheetable)) {
    const q = tidy(f.question, 300);
    let a;
    try {
      a = read(f);
    } catch {
      a = "";
    }
    // A file box: the file's name, never the file.
    if (f.kind === "file") a = f.el?.files?.[0]?.name || "";
    if (Array.isArray(a)) a = a.join(", ");
    if (typeof a === "boolean") a = a ? "Yes" : "No";
    a = String(a ?? "").trim().slice(0, 2000);
    const row = { q, a };
    const entry = f.id != null ? entries.get(f.id) : null;
    let isMine = false;
    try {
      isMine = !!mine(f);
    } catch {
      isMine = false;
    }
    if (entry && !isMine) {
      row.by = "job_catcher";
      // A Needs-you answer or a Fix the user made in the panel is theirs.
      const from = entry.fixed ? "you" : FROM[entry.source];
      if (from) row.from = from;
      if (!entry.fixed && CHECK_SOURCES.has(entry.source)) row.check = true;
    } else if (isMine && a) {
      row.from = "you";
    }
    if (f.id != null && checks.has(f.id) && !isMine) row.check = true;
    if (f.hints?.required) row.required = true;
    const opts = f.kind === "file" ? [] : choicesOf(f, choices);
    if (opts.length) {
      row.options = opts.map((o) => o.slice(0, CHOICE_CHARS));
      if (TYPED.has(f.kind) && f.el?.tagName === "INPUT") row.free = true;
    }
    out.push(row);
    if (out.length >= MAX_BOXES) break;
  }
  return out;
}

/** Is the site's last Submit showing on this page (a frame of it)? */
export function finalSubmitShown(doc) {
  for (const el of doc?.querySelectorAll?.("button, [role='button'], input[type='submit'], input[type='button']") || []) {
    if (!finalSubmitButton(el)) continue;
    if (el.hidden || el.closest?.("[hidden], [aria-hidden='true']")) continue;
    if (typeof el.checkVisibility === "function" && !el.checkVisibility()) continue;
    return true;
  }
  return false;
}

/** A box that goes on the sheet: it has a question, and it isn't private. */
export function sheetable(f) {
  const q = tidy(f?.question, 300);
  return !!q && !PRIVATE.test(q) && f.hints?.type !== "password" && f.hints?.autocomplete !== "one-time-code";
}

/**
 * The box for one of the user's fixes, in this frame: the `k`-th box on the
 * sheet asking `q` (counted over the same boxes stepBoxes lists, so `k`
 * means the same here as in the frame's rows). Null when it isn't here.
 * @param {Array<{question:string}>} fields
 * @param {{q:string, k?:number}} fix
 */
export function boxForFix(fields, fix) {
  const want = norm(fix?.q);
  if (!want) return null;
  const k = Number.isInteger(fix?.k) && fix.k > 0 ? fix.k : 1;
  let n = 0;
  for (const f of (fields || []).filter(sheetable)) {
    if (norm(tidy(f.question, 300)) !== want) continue;
    n += 1;
    if (n === k) return f;
  }
  return null;
}

// apply_sheet._REQUIRED: a "required" mark in a question.
const REQUIRED_MARK = /\(\s*required\s*\)|\brequired\b|\*/gi;

/** A question's key exactly as the app makes it (apply_sheet.norm): case,
 * punctuation and "required" marks folded. */
export function norm(q) {
  return String(q ?? "")
    .replace(REQUIRED_MARK, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, " ")
    .trim()
    .slice(0, 200);
}
