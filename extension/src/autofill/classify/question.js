// A question's own words, before anything reads its meaning (spec 057).
// PURE (no DOM): unit-tested in test/meanings-057.spec.js.
//
// Sites number their questions ("4) Are you…", "Q3.", "12 -") and add help
// after them ("NOTE: Select “No” if…", "Please note: …"). Neither is part of
// what is asked: "4) Are you 18 or older?" is "Are you 18 or older?" on every
// site, and the help often names the opposite answer ("should answer Yes"),
// which must never be read as the question.

// "1)", "(2)", "3.", "4:", "Q5", "Q5.", "Question 6:", "7 -" at the very start.
// (Never "3.5 GPA?" or "18 or older?": a number that is part of the question.)
const NUMBERING = /^\s*(?:(?:question|q)\s*\d{1,3}(?:\s*[).:-]|\s)|\(?\d{1,3}\s*(?:\)|[.:](?=\s))|\d{1,3}\s+[-–—]\s)\s*/i;
// A help block that starts with "Note:", "NOTE -", "Please note:", "Important:".
const NOTE = /\s*(?:\*+\s*)?\b(?:please\s+note|note|important|disclaimer)\s*[:–—-]\s*/i;

/**
 * The question as asked: no number in front, no "Note:" block after it.
 * A note BEFORE the question ("Note: answer for the U.S. Are you…?") keeps
 * the question that follows it. Spacing tidied; nothing else changed.
 * @param {string} text
 */
export function cleanQuestion(text) {
  let q = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!q) return "";
  q = q.replace(NUMBERING, "");
  const m = NOTE.exec(q);
  if (m) {
    const before = q.slice(0, m.index).trim();
    const after = q.slice(m.index + m[0].length).trim();
    // The question before the note; with none there, the question after it.
    if (/\w{3}/.test(before)) q = before;
    else {
      const end = after.indexOf("?");
      q = end < 0 ? after : after.slice(0, end + 1).split(/(?<=[.!])\s+(?=[A-Z])/).pop();
    }
  }
  return q.replace(/\s*\*+\s*$/, "").trim();
}

/**
 * A lone tick box drawn with its "Yes" in front of the question (iCIMS:
 * "Yes  Are you legally authorized to work…?"): the question, and that a
 * tick says Yes to it. Null when the box doesn't read that way.
 * @returns {{question: string} | null}
 */
export function yesTick(text) {
  const m = /^\s*yes\b[\s,:.-]+(?=\S)/i.exec(String(text ?? ""));
  if (!m) return null;
  const rest = String(text).slice(m[0].length).trim();
  return /\?\s*$|\?\s/.test(rest) ? { question: rest } : null;
}
