// Oracle Recruiting Cloud's "retype your résumé" step (spec 044): Experience,
// Education, Licenses and Skills are cards ("tiles") Oracle made from its own
// reading of the résumé, each with Edit / Delete. Job Catcher never deletes
// the site's data and never edits a card blind: a card that doesn't match the
// chosen résumé (another job, "Unnamed License", "Fields to fix") is listed
// for the user to check. DOM only: test/sections-044.spec.js.
import { fieldId, textOf } from "../scan.js";

const BLOCK = ".apply-flow-block--tile-profile-items";
const TILE = "article.apply-flow-profile-item-tile";
const KIND_OF_HEADING = [
  ["work", /experience|employment|work history/i],
  ["education", /education/i],
  ["certifications", /licen[cs]e|certific/i],
];

/** Is this Oracle's apply flow with résumé cards? */
export function isOracleTiles(doc) {
  return !!doc?.querySelector?.(`${BLOCK} ${TILE}`);
}

const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Does the card's text name this entry (its title and company, its school, its name)? */
function names(text, parts) {
  const t = ` ${norm(text)} `;
  const words = parts.map(norm).filter(Boolean);
  return words.length > 0 && words.every((w) => t.includes(` ${w} `));
}

function matches(kind, text, data) {
  if (kind === "work") return (data.work || []).some((e) => names(text, [e.title, e.company]));
  if (kind === "education") return (data.education || []).some((e) => names(text, [e.school]));
  return (data.certifications || []).some((c) => names(text, [typeof c === "string" ? c : c?.name]));
}

const LABEL = { work: "Experience", education: "Education", certifications: "License" };

/**
 * List the cards that don't match the chosen résumé: "check this", never
 * changed or deleted. A section the résumé has nothing for is left alone.
 * @returns {number} cards listed
 */
export function checkOracleTiles(doc, data, ctx) {
  let n = 0;
  for (const block of doc.querySelectorAll(BLOCK)) {
    const heading = textOf(block.querySelector("h2, h3, .apply-flow-block__title") || block.ownerDocument.createElement("i"));
    const kind = KIND_OF_HEADING.find(([, re]) => re.test(heading))?.[0];
    if (!kind || !(data[kind] || []).length) continue;
    for (const tile of block.querySelectorAll(TILE)) {
      const summary = tile.querySelector(".apply-flow-profile-item-tile__summary") || tile;
      const text = summary.getAttribute("aria-label") || textOf(summary);
      const unfinished = /--invalid\b/.test(tile.className || "") || /^unnamed\b/i.test(text.trim());
      if (!unfinished && matches(kind, text, data)) continue;
      const what = text.replace(/\s+/g, " ").trim().slice(0, 120) || "(no name)";
      ctx.leave({ id: fieldId(tile), el: summary, mark: tile, kind: "entry", question: `${LABEL[kind]}: ${what}` }, "check_entry");
      n++;
    }
  }
  return n;
}
