// A question too weak to learn by (087 PR 5, T503). A box whose "question" is
// only a section's title ("3. Questions"), a bare choice ("Yes"), a list's
// prompt ("Select..."), the "Unlabelled field" stand-in, or its own choices'
// words run together (Rippling's choices before 087) says nothing about what
// it asks: an answer learned under it would come back on every other box
// read the same weak way. Such a box is filled or carded as usual, never
// learned. PURE: unit-tested in test/coverage-087.spec.js.

import { isPlaceholderOption } from "./answers.js";
import { isJunk } from "./kinds.js";

const clean = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
const fold = (t) => clean(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// A section's own title, numbered or not ("3. Questions", "Section 2").
const SECTION = /^(?:(?:step|section|part|page)\s*\d+\s*[:.)-]?\s*)?(?:\d+\s*[.):-]\s*)?(?:questions?|application questions|screening questions|additional questions|general( information)?|details|more|other|section|step|part)?$/i;
// A bare choice, never a question.
const BARE_CHOICE = /^(yes|no|true|false|on|off|other|none|n\/?a|not applicable|0|1)$/i;
const STAND_IN = /^unlabell?ed( field)?$/i;

/**
 * Is this question too weak to learn an answer by?
 * @param {string} question
 * @param {string[]} [choices] the box's choices' words (a list, radios, ticks)
 */
export function weakLabel(question, choices = []) {
  const q = clean(String(question ?? "").replace(/[*:]+\s*$/, ""));
  if (!q || isJunk(q)) return true;
  if (!/[\p{L}]/u.test(q)) return true; // digits and marks only
  if (STAND_IN.test(q) || BARE_CHOICE.test(q) || SECTION.test(q)) return true;
  if (isPlaceholderOption(q)) return true;
  // Only its own choices' words, run together.
  const own = (choices || []).map(fold).filter(Boolean);
  if (own.length >= 2) {
    let rest = ` ${fold(q)} `;
    for (const c of own) rest = rest.replace(` ${c} `, " ");
    if (!rest.trim()) return true;
  }
  return false;
}
