// Remote, hybrid or on-site as the job page's OWN field says it (spec 055).
// PURE (DOM only).
//
// Many career sites show the workplace in the job's header as a labeled field
// ("Work Pattern: Hybrid", "Workplace type: On-site"), apart from the
// description, so the server's reading of the text never sees it. This reads
// that field and Job Catcher sends it as `workplace`; the server still lets a
// title or place that says "(Hybrid)" win (backend app/services/workplace.py).
//
// Only a short labeled field counts, never a passing word in the text, and
// only the first one after the job's heading: other jobs' cards further down
// the page carry the same label for THEIR job.
import { clean } from "./util.js";

/** "Remote", "Hybrid", "On-Site", "Onsite 5 days", "In office" → its word; else "". */
export function workplaceWord(text) {
  const t = clean(text).replace(/^[\s:\-–—|]+/, "");
  if (/^(?:fully\s+|100%\s+)?remote\b/i.test(t)) return "remote";
  if (/^hybrid\b/i.test(t)) return "hybrid";
  if (/^(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b/i.test(t)) return "onsite";
  return "";
}

// The field's label: "Work Pattern", "Workplace type", "Work arrangement",
// "Remote type", "Location type", with or without a colon.
const LABEL =
  /^(?:work\s*(?:pattern|arrangement|model|mode|setting|style|type|location(?:\s*type)?)|workplace(?:\s*type)?|remote\s*(?:type|status)|location\s*type)\s*:?$/i;

const FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING

/** The page's own workplace field: "remote" | "hybrid" | "onsite" | "". */
export function labeledWorkplace(doc) {
  // No heading, no job header to read from: never the whole page (a list's
  // cards each carry the label for their own job).
  const heading = doc.querySelector("h1");
  if (!heading) return "";
  for (const el of doc.querySelectorAll("dt, th, label, span, strong, b, div, p")) {
    const text = el.textContent || "";
    if (text.length > 40 || !LABEL.test(clean(text))) continue;
    if (!(heading.compareDocumentPosition(el) & FOLLOWING)) continue;
    // Its value: the next cell (<dt>/<th>), else what follows it in its box.
    const next = el.nextElementSibling;
    const value = /^(DT|TH)$/.test(el.tagName) && next ? next.textContent : afterLabel(el);
    const word = workplaceWord(value || "");
    if (word) return word;
  }
  return "";
}

/** The text after `label` inside its parent ("Work Pattern:" + "Hybrid -"). */
function afterLabel(label) {
  const box = label.parentElement;
  if (!box) return "";
  const all = clean(box.textContent);
  const own = clean(label.textContent);
  const at = all.indexOf(own);
  return at < 0 ? "" : all.slice(at + own.length);
}
