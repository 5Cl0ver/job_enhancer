// The rules' answer and the AI's, combined into one decision a box (071 C).
// PURE: unit-tested in test/fill-assist-071c.spec.js (the whole matrix).
//
// The rules always win; the AI only ever adds, and never quietly:
//
// | Rules         | AI              | Result                                            |
// |---------------|-----------------|---------------------------------------------------|
// | sure          | (not asked)     | fill, as today                                    |
// | tentative X   | sure X          | fill X, from what the user taught (learned)       |
// | tentative X   | Y ≠ X           | fill X, unsure: "AI read this differently: “Y”"   |
// | tentative X   | unsure / none   | card, X marked                                    |
// | none          | sure Y          | fill Y, source ai, unsure: "AI guess — check"     |
// | none          | unsure Y        | card, Y marked as the AI's guess, NOT filled      |
// | none          | none            | card                                              |
// | never-AI      | (not asked)     | card (the user's own tap)                         |
//
// A fill the AI made and the user leaves alone is never learned as theirs
// (source "ai"); one they edit or keep is (the panel's Keep, 071 C-2).

export const AI_GUESS_NOTE = "AI guess — check";
export const aiDiffersNote = (y) => `AI read this differently: “${y}”`;

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const asList = (v) => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]).map((x) => String(x));

/** The AI's answer as the writer takes it: its labels, else its text. */
export function aiValue(ai) {
  if (!ai) return [];
  return ai.labels?.length ? ai.labels.map(String) : ai.text ? [String(ai.text)] : [];
}

/** Do two answers say the same (case, spacing and order aside)? */
export function sameAnswer(a, b) {
  const x = asList(a).map(norm).sort();
  const y = asList(b).map(norm).sort();
  return x.length > 0 && x.length === y.length && x.every((v, i) => v === y[i]);
}

/**
 * @param {{state: "sure"|"tentative"|"none"|"never", value?: string|string[], source?: string}} rule
 * @param {null | {labels?: string[], text?: string|null, sure?: boolean, evidence?: string, basis?: string}} ai
 *   null: not asked (or nothing came back for it).
 * @returns {{action: "fill"|"card", value?: string[], source?: string, unsure?: boolean, note?: string, mark?: string[], flag?: "ai_guess"|"ai_disagrees", evidence?: string}}
 */
export function combine(rule, ai) {
  const state = rule?.state || "none";
  const mine = asList(rule?.value);
  const theirs = aiValue(ai);
  const aiSure = !!ai?.sure && theirs.length > 0;
  if (state === "sure") return { action: "fill", value: mine, source: rule.source || "rules", unsure: false };
  if (state === "never") return { action: "card" };
  if (state === "tentative" && mine.length) {
    if (aiSure && sameAnswer(mine, theirs)) return { action: "fill", value: mine, source: "learned", unsure: false, evidence: ai.evidence || "" };
    if (theirs.length && !sameAnswer(mine, theirs)) {
      return { action: "fill", value: mine, source: rule.source || "learned", unsure: true, note: aiDiffersNote(theirs.join(", ")), flag: "ai_disagrees" };
    }
    return { action: "card", mark: mine };
  }
  if (aiSure) return { action: "fill", value: theirs, source: "ai", unsure: true, note: AI_GUESS_NOTE, flag: "ai_guess", evidence: ai.evidence || "" };
  if (theirs.length) return { action: "card", mark: theirs, flag: "ai_guess" };
  return { action: "card" };
}
