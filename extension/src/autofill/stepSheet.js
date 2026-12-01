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
  const seen = new Set();
  for (const f of fields || []) {
    const q = tidy(f.question, 300);
    if (!q || PRIVATE.test(q) || f.hints?.type === "password" || f.hints?.autocomplete === "one-time-code") continue;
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
    const key = `${q}\u0000${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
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

/**
 * Put one of the user's fixes in its box: the `k`-th box asking `q` on the
 * page (the same question twice on one step is told apart by `k`). Returns
 * the box, or null when it isn't on this page.
 * @param {Array<{question:string}>} fields
 * @param {{q:string, k?:number}} fix
 */
export function boxForFix(fields, fix) {
  const want = norm(fix?.q);
  if (!want) return null;
  const k = Number.isInteger(fix?.k) && fix.k > 0 ? fix.k : 1;
  let n = 0;
  for (const f of fields || []) {
    if (norm(f.question) !== want) continue;
    n += 1;
    if (n === k) return f;
  }
  return null;
}

/** A question as the app compares it: case, spaces, a trailing "*" ignored. */
export function norm(q) {
  return String(q ?? "")
    .replace(/\s+/g, " ")
    .replace(/[\s*:]+$/, "")
    .trim()
    .toLowerCase();
}
