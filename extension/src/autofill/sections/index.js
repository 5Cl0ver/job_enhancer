// "Retype your résumé" sections (spec 020, US2), before the general fill:
// Workday's rows are filled here (sections/workday.js); on other sites the
// job and school blocks are added here (sections/generic.js) and filled by
// the general engine. Data: the CHOSEN résumé's details and the profile's
// languages. No AI anywhere.
import { addRows, fillLinks, linksOf, listAddOnly } from "./generic.js";
import { checkOracleTiles, isOracleTiles } from "./oracle.js";
import { normalizeQuestion } from "../classify/answers.js";
import { withKeptLocations } from "../classify/jobPlaces.js";
import { questionFor, sectionHeading } from "../scan.js";
import { shownValue } from "../widgets.js";
import { fillWorkday, inWorkdaySection, isWorkdaySections, workdayAddress } from "./workday.js";

export { inWorkdaySection, isWorkdaySections };

/** Sections already given rows on this page: a new step filled by itself never re-adds them. */
const addedHere = new WeakMap(); // document → Map(page address → Set of kinds)

const CONTROL = 'input, textarea, select, [role="combobox"], button[aria-haspopup]';

/**
 * Where a box is, in a way that survives the page redrawing it (Workday
 * rebuilds rows on Back, resumed drafts): Workday's section/row/field, else
 * the section heading, the question and which box asking it this is.
 */
export function editKey(el) {
  const wd = workdayAddress(el);
  if (wd) return wd;
  const q = normalizeQuestion(questionFor(el));
  if (!q) return null;
  const same = [...el.ownerDocument.querySelectorAll(CONTROL)].filter((c) => normalizeQuestion(questionFor(c)) === q);
  return `q|${normalizeQuestion(sectionHeading(el) || "")}|${q}|${Math.max(0, same.indexOf(el))}`;
}

export { shownValue };

/** What the sections are filled from. */
export function sectionData(copy) {
  // A past job with no location: the user's own kept answer for it (071 A).
  const h = withKeptLocations(copy?.history, copy?.answers) || {};
  return {
    work: h.work || [],
    education: h.education || [],
    skills: h.skills || [],
    certifications: h.certifications || [],
    websites: h.websites || [],
    // The profile's LinkedIn link: the one link Workday's Websites gets (spec 054).
    linkedin: copy?.values?.linkedin_url?.[0] || "",
    languages: copy?.languages || [],
  };
}

/**
 * @param {Document} doc
 * @param {object} copy the autofill copy (history = the chosen résumé's details)
 * @param {{session: object, auto: boolean, userEdited: Function, wait?: Function, progress?: (note: string) => void}} opts
 *   `progress`: what it's doing now ("Adding skills 12 of 40…"), for the panel.
 */
export async function fillSections(doc, copy, { session, auto, userEdited, wait, progress }) {
  const data = sectionData(copy);
  const page = doc.location?.href?.split("#")[0] || "";
  if (!addedHere.has(doc)) addedHere.set(doc, new Map());
  const pages = addedHere.get(doc);
  if (!pages.has(page)) pages.set(page, new Set());
  const kinds = pages.get(page);
  const ctx = {
    wait: wait || ((ms) => new Promise((r) => setTimeout(r, ms))),
    auto,
    userEdited,
    // A step filled by itself only fills empty boxes and adds rows; a wrong
    // value is corrected only on a press, with the user there to see and Undo.
    put: (field, values) => session.putSection(field, values, { correct: !auto }),
    leave: (field, reason, note) => session.leaveField(field, reason, undefined, undefined, note),
    unleave: session.unleave ? (field) => session.unleave(field.id) : null,
    already: session.alreadyFilled ? (field, value) => session.alreadyFilled(field, value) : null,
    flagRequired: session.flagRequired ? (field) => session.flagRequired(field) : null,
    yearOnly: session.dateYearOnly ? (field, year) => session.dateYearOnly(field, year) : null,
    progress: progress || null,
    undo: (id) => session.undo(id),
    scan: () => session.scan(),
    addedBefore: (kind) => kinds.has(kind),
    added: (kind) => kinds.add(kind),
    // Work experience (085 E), the work_experience switch on: blocks are
    // found by their container's name too, and a section with only its Add
    // button gets its first block, only once THIS application's résumé is
    // confirmed (no tap yet: no history at all, `workHeld`).
    doc,
    ways: { byClass: copy?.work?.mode === "on" },
    start: copy?.work?.mode === "on" && !copy?.workHeld && !!copy?.history,
    // No résumé's jobs here at all (no tap yet): never "your résumé lists none".
    held: !!copy?.workHeld || !copy?.history,
    // The résumé for this application is the user's pick still (085 C): said on Add-only sections (089).
    workOn: copy?.work?.mode === "on" && !!copy?.workHeld,
    // 090 FR-503: picked, but that résumé isn't read into jobs yet (no history).
    noReading: copy?.work?.mode === "on" && !copy?.workHeld && !copy?.history,
  };
  // Workday's rows are its own; anywhere else the general engine fills the
  // blocks once they're there.
  if (isWorkdaySections(doc)) return (await fillWorkday(doc, data, ctx)).filled;
  // Oracle's cards from its own résumé reading: the wrong ones are listed (spec 044).
  if (isOracleTiles(doc)) {
    ctx.scan();
    checkOracleTiles(doc, data, ctx);
  }
  await addRows(data, ctx);
  listAddOnly(doc, data, ctx);
  return fillLinks(ctx.scan(), linksOf(copy), ctx);
}
