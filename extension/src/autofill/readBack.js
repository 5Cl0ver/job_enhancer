// Read-back (spec 087 PR 4, FR-20, research D12): what the user did on a
// page, as learnings for the app. Only boxes the user touched (a trusted
// change of theirs), never:
//   - a box the user never touched;
//   - a site's own default (what the box held when the page loaded);
//   - Job Catcher's own fill left as it was (it would launder a wrong fill
//     into a "typed" answer);
//   - a hidden box (a honeypot) or a secret one (password, SSN, a code).
// Two kinds come out:
//   - `typed`: a box nothing filled that the user typed a non-trivial answer
//     into (more than 3 characters, not a yes / no). The app makes a soft
//     link when it is the same as one of the user's past answers: a card
//     next time, never a fill.
//   - `edited`: a box a "same" link filled (`link`) that the user changed.
//     The app makes that pair card-only. No value goes with it.
// A profile value is never overwritten from here: a difference becomes
// "Update your profile?" in the review list (panel lib/sources.ts
// answerOffer), only on the user's tap.
//
// PURE (plain data in and out): unit-tested in test/learning-087.spec.js.

const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const low = (s) => squash(s).toLowerCase().replace(/[.!]+$/, "");
const TRIVIAL = new Set(["yes", "no", "y", "n", "true", "false", "n/a", "na", "none"]);
export const QUESTION_MAX = 300;
export const VALUE_MAX = 2000;

/** Too short or a bare yes / no: says nothing about meaning. */
export function trivialAnswer(value) {
  const v = low(value);
  return v.length <= 3 || TRIVIAL.has(v);
}

/**
 * @param {Array<{id: string, question: string, kind?: string, options?: string[],
 *   now: string, atLoad?: string, filled?: string|null, touched: boolean,
 *   hidden?: boolean, secret?: boolean, link?: boolean}>} boxes
 * @returns {Array<{type: "typed", question: string, kind: string, options: string[], value: string} | {type: "edited", question: string}>}
 */
export function readBack(boxes) {
  const out = [];
  for (const b of boxes || []) {
    const question = squash(b?.question).slice(0, QUESTION_MAX);
    const now = squash(b?.now);
    if (!question || !now || !b.touched || b.hidden || b.secret) continue;
    if (b.atLoad != null && low(b.atLoad) && low(b.atLoad) === low(now)) continue; // the site's default
    const ours = b.filled != null && squash(b.filled) !== "";
    if (ours && low(b.filled) === low(now)) continue; // Job Catcher's own, left as it was
    if (ours) {
      if (b.link) out.push({ type: "edited", question });
      continue; // any other fill of ours the user changed: 071's learning keeps it
    }
    if (trivialAnswer(now)) continue;
    out.push({
      type: "typed",
      question,
      kind: squash(b.kind || "text").slice(0, 20),
      options: (b.options || []).map((o) => squash(o).slice(0, 120)).filter(Boolean).slice(0, 40),
      value: now.slice(0, VALUE_MAX),
    });
  }
  return out;
}
