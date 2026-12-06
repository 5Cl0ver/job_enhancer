// "Retype your résumé" sections on any other site (spec 020, US2):
// Greenhouse's "+ Add another", SuccessFactors' "Add" row button, a plain
// form's "Add more". The general engine already fills one past job / school
// per block (classifySections + createJobBlocks, in session.js); this adds
// the blocks first, with the page's own Add control, until there are as many
// as the chosen résumé has entries (at most 10) — never Submit / Save / Next.
// DOM only: test/sections.spec.js; the lab covers Greenhouse and SuccessFactors.
import { classifySections, createJobBlocks, eduPart, jobPart } from "../classify/jobHistory.js";
import { allElements, fieldId, textOf } from "../scan.js";
import { pointerClick } from "../widgets.js";

const ADD = /^\s*(\+\s*)?add( another| more| new)?\b/i;
const NOT_ADD = /submit|save|next|continue|apply|review|upload|attach|file|r[eé]sum[eé]|cover|sign/i;
const CONTROLS = 'button, a, [role="button"], .addRowButton, [class*="addRow"], [class*="add-another"]';
const FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING

const shown = (el) => !el.getClientRects || el.getClientRects().length > 0;

/** How many past-job (or school) blocks the page shows now. */
export function countBlocks(list, kind) {
  const sections = classifySections(list);
  const blockOf = createJobBlocks();
  let n = 0;
  for (const f of list) {
    if (sections.get(f.id) !== kind) continue;
    const part = kind === "job" ? jobPart(f) : eduPart(f);
    if (part) n = Math.max(n, blockOf(part, f) + 1);
  }
  return n;
}

function commonAncestor(els) {
  let a = els[0]?.parentElement || null;
  while (a && !els.every((el) => a.contains(el))) a = a.parentElement;
  return a;
}

/** The section's own Add control: the nearest one after its last box. */
export function addControlFor(fields) {
  const els = fields.map((f) => f.el).filter(Boolean);
  if (!els.length) return null;
  const last = els[els.length - 1];
  let box = commonAncestor(els);
  for (let up = 0; box && up < 4; up++, box = box.parentElement) {
    const found = [...box.querySelectorAll(CONTROLS)].find((b) => {
      const t = textOf(b) || b.getAttribute("aria-label") || "";
      return ADD.test(t) && !NOT_ADD.test(t) && shown(b) && last.compareDocumentPosition(b) & FOLLOWING;
    });
    if (found) return found;
  }
  return null;
}

// Numbered link boxes ("Link 1", Oracle; "Website 2", "URL 1"): the user's
// own links in order — LinkedIn, GitHub, portfolio, then the résumé's.
const LINK_BOX = /^(link|url|website|web site|web address|social link)\s*#?\s*(\d+)$/i;

/** The user's links, each once. */
export function linksOf(copy) {
  const v = copy?.values || {};
  const out = [];
  for (const u of [v.linkedin_url?.[0], v.github_url?.[0], v.portfolio_url?.[0], ...(copy?.history?.websites || [])]) {
    const s = String(u || "").trim();
    if (s && !out.some((o) => o.replace(/\/$/, "").toLowerCase() === s.replace(/\/$/, "").toLowerCase())) out.push(s);
  }
  return out;
}

/**
 * Fill numbered link boxes, link N ← the user's Nth link. Only boxes the page
 * shows; never a row added for them.
 * @returns {Promise<number>} boxes filled
 */
export async function fillLinks(list, links, ctx) {
  if (!links.length) return 0;
  let n = 0;
  for (const f of list) {
    if (f.kind !== "text") continue;
    const m = LINK_BOX.exec(String(f.question || "").trim());
    const url = m && links[Number(m[2]) - 1];
    if (!url) continue;
    const res = await ctx.put(f, [url]);
    if (res?.ok && !res.already) n++;
  }
  return n;
}

// A section with nothing but its Add button (SmartRecruiters' "Add
// experience entry", spec 054): named by the button, or by the title right
// before it.
const SECTION_WORDS = {
  job: /\b(experience|employment|work history|positions?)\b/i,
  education: /\b(education|schools?|degrees?)\b/i,
};
const SECTION_TITLE = { job: "Experience", education: "Education" };
const ADD_ANY = `${CONTROLS}, [aria-label]`;

/** The page's Add button for a section that has no blocks yet, or null. */
export function addOnlyControl(doc, kind) {
  for (const el of allElements(doc)) {
    if (!el.matches(ADD_ANY) || !shown(el)) continue;
    const label = el.getAttribute("aria-label") || textOf(el);
    if (!ADD.test(label) || NOT_ADD.test(label)) continue;
    if (SECTION_WORDS[kind].test(label)) return el;
    const before = el.previousElementSibling || el.parentElement?.previousElementSibling;
    const title = before ? textOf(before) : "";
    if (/^\s*\+?\s*add\s*$/i.test(label) && title.length <= 40 && SECTION_WORDS[kind].test(title)) return el;
  }
  return null;
}

/**
 * Past jobs and schools the page only takes through its own Add button, with
 * no blocks on it yet: listed for the user with a reason (spec 054), never
 * guessed at. A page that shows blocks is filled by addRows and the engine.
 * @returns {number} sections listed
 */
export function listAddOnly(doc, data, ctx) {
  const list = ctx.scan();
  let n = 0;
  for (const [kind, entries] of [["job", data.work], ["education", data.education]]) {
    const count = entries?.length || 0;
    if (!count || countBlocks(list, kind) > 0) continue;
    const btn = addOnlyControl(doc, kind);
    if (!btn) continue;
    const what = kind === "job" ? (count === 1 ? "1 job" : `${count} jobs`) : count === 1 ? "1 school" : `${count} schools`;
    const field = { id: fieldId(btn), kind: "section", el: btn, mark: btn, question: SECTION_TITLE[kind], hints: {} };
    ctx.leave(field, "add_entries", `Your résumé has ${what}. Add them with the site's Add button.`);
    n++;
  }
  return n;
}

/**
 * Add job and school blocks to match the résumé's entries.
 * @param {{scan: () => object[], wait?: Function, auto?: boolean, addedBefore?: Function, added?: Function}} ctx
 * @param {{work?: object[], education?: object[]}} data
 * @returns {Promise<number>} blocks added
 */
export async function addRows(data, ctx) {
  const wait = ctx.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let added = 0;
  for (const [kind, entries] of [["job", data.work], ["education", data.education]]) {
    const want = Math.min(entries?.length || 0, 10);
    if (!want) continue;
    let list = ctx.scan();
    let have = countBlocks(list, kind);
    if (!have || have >= want) continue; // no such section here, or enough already
    if (ctx.auto && ctx.addedBefore?.(kind)) continue;
    for (let guard = 0; have < want && guard < 10; guard++) {
      const sections = classifySections(list);
      const btn = addControlFor(list.filter((f) => sections.get(f.id) === kind));
      if (!btn) break;
      pointerClick(btn);
      let grew = false;
      for (let t = 0; t < 20 && !grew; t++) {
        await wait(100);
        list = ctx.scan();
        grew = countBlocks(list, kind) > have;
      }
      if (!grew) break;
      have = countBlocks(list, kind);
      added++;
    }
    ctx.added?.(kind);
  }
  return added;
}
