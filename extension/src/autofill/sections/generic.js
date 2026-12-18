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

/** How many past-job (or school) blocks the page shows now. `ways`: classifySections' options (085 E). */
export function countBlocks(list, kind, ways = {}) {
  const sections = classifySections(list, ways);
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

/** Is the section this Add button is for marked required ("Education *")? Read from its title before it. */
export function addOnlyRequired(btn, kind) {
  for (let n = btn, up = 0; n && up < 4; n = n.parentElement, up++) {
    for (let sib = n.previousElementSibling, k = 0; sib && k < 6; sib = sib.previousElementSibling, k++) {
      const t = textOf(sib);
      if (!t || t.length > 60 || !SECTION_WORDS[kind].test(t)) continue;
      return /\*/.test(t) || !!sib.querySelector?.('[class*="required"], [aria-required="true"]');
    }
  }
  return false;
}

const sectionCard = (btn, kind) => ({ id: fieldId(btn), kind: "section", el: btn, mark: btn, question: SECTION_TITLE[kind], hints: {} });

/**
 * Past jobs and schools the page only takes through its own Add button, with
 * no blocks on it yet: listed for the user with a reason (spec 054), never
 * guessed at. A page that shows blocks is filled by addRows and the engine.
 * A required one the résumé has nothing for says so too (085 E: never silent).
 * @returns {number} sections listed
 */
export function listAddOnly(doc, data, ctx) {
  const list = ctx.scan();
  let n = 0;
  for (const [kind, entries] of [["job", data.work], ["education", data.education]]) {
    const count = entries?.length || 0;
    if (countBlocks(list, kind, ctx.ways) > 0) continue;
    const btn = addOnlyControl(doc, kind);
    if (!btn) continue;
    // Whose résumé this application uses isn't chosen yet (085 C, no tap):
    // no résumé's jobs or schools here, but never silent about the section
    // (089, Breezy's "Add Position"): the user is told how to have it filled.
    // 090 FR-502: the row asks the one job question itself and fills right after the tap.
    if (!count && ctx.held && ctx.workOn) {
      ctx.leave(sectionCard(btn, kind), "choose_job", `Which job is this for? Its résumé's ${kind === "job" ? "jobs" : "schools"} go here.`);
      n++;
      continue;
    }
    // 090 FR-503: picked, but its résumé isn't read yet: said, never silent.
    if (!count && ctx.noReading) {
      ctx.leave(sectionCard(btn, kind), "add_entries", `Your résumé isn't read yet. Press Fill again in a minute, or add yours with ${kind === "job" ? "Add Position" : "Add Education"}.`);
      n++;
      continue;
    }
    if (!count) {
      if (ctx.held || !addOnlyRequired(btn, kind)) continue;
      ctx.leave(sectionCard(btn, kind), "add_entries", `Your résumé lists no ${kind === "job" ? "job" : "school"}. Add yours with the site's Add button.`);
      n++;
      continue;
    }
    const what = kind === "job" ? (count === 1 ? "1 job" : `${count} jobs`) : count === 1 ? "1 school" : `${count} schools`;
    ctx.leave(sectionCard(btn, kind), "add_entries", `Your résumé has ${what}. Add them with the site's Add button.`);
    n++;
  }
  return n;
}

// A new block with its own Save ("Update", "Done"): the site takes one entry
// at a time and keeps it only when the user saves it (Workable's editor).
const SAVES = /^\s*(save|update|done|confirm|ok)\b/i;

/**
 * Does the new block carry its own Save button? Looked for in the widest
 * part of the page around the block that doesn't hold the section's Add
 * button (Workable's editor; never the page's own Save or Submit).
 */
function savesItself(list, kind, ways, addBtn) {
  const sections = classifySections(list, ways);
  const els = list.filter((f) => sections.get(f.id) === kind).map((f) => f.el).filter(Boolean);
  let box = els.length ? commonAncestor(els) : null;
  while (box?.parentElement && !box.parentElement.contains(addBtn)) box = box.parentElement;
  return !!box && [...box.querySelectorAll('button, [role="button"]')].some((b) => SAVES.test(b.getAttribute("aria-label") || b.textContent || ""));
}

/** Wait until the page shows more than `have` blocks of this kind (2 s at most). */
async function grew(ctx, kind, have, wait) {
  for (let t = 0; t < 20; t++) {
    await wait(100);
    const list = ctx.scan();
    if (countBlocks(list, kind, ctx.ways) > have) return list;
  }
  return null;
}

/**
 * A section with only its Add button (Breezy's "Add Position", 085 E): with
 * the work_experience switch on and THIS application's résumé confirmed
 * (`ctx.start`), its first block is added with that button, once per page
 * (a press or a step filled by itself alike: never a second first block).
 * @returns {Promise<{list: object[], btn: Element, editor: boolean}|null>}
 */
async function startSection(kind, ctx, wait) {
  if (!ctx.start || !ctx.doc || ctx.addedBefore?.(kind)) return null;
  const btn = addOnlyControl(ctx.doc, kind);
  if (!btn || btn.disabled || btn.getAttribute("aria-disabled") === "true") return null;
  ctx.added?.(kind);
  pointerClick(btn);
  const list = await grew(ctx, kind, 0, wait);
  return list ? { list, btn, editor: savesItself(list, kind, ctx.ways, btn) } : null;
}

/**
 * Add job and school blocks to match the résumé's entries.
 * @param {{scan: () => object[], wait?: Function, auto?: boolean, addedBefore?: Function, added?: Function,
 *   start?: boolean, doc?: Document, ways?: object, leave?: Function}} ctx
 *   `start` (085 E): a section with no block yet gets its first one with its own Add button.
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
    let have = countBlocks(list, kind, ctx.ways);
    let started = null;
    if (!have) {
      started = await startSection(kind, ctx, wait);
      if (!started) continue; // no such section here, or not ours to start
      list = started.list;
      have = countBlocks(list, kind, ctx.ways);
      added++;
      // An earlier press's "add them yourself" for this section no longer holds.
      ctx.unleave?.(sectionCard(started.btn, kind));
    }
    if (have >= want) continue;
    if (ctx.auto && ctx.addedBefore?.(kind) && !started) continue;
    // One entry at a time, kept by the site's own Save: the rest are the user's, with why.
    if (started?.editor) {
      ctx.leave?.(sectionCard(started.btn, kind), "add_entries", `This site takes one ${kind === "job" ? "job" : "school"} at a time: check this one and save it with the site's button, then add the next with its Add button.`);
      continue;
    }
    for (let guard = 0; have < want && guard < 10; guard++) {
      const sections = classifySections(list, ctx.ways);
      const btn = addControlFor(list.filter((f) => sections.get(f.id) === kind));
      if (!btn) break;
      pointerClick(btn);
      const more = await grew(ctx, kind, have, wait);
      if (!more) break;
      list = more;
      have = countBlocks(list, kind, ctx.ways);
      added++;
    }
    ctx.added?.(kind);
    // Started here and the page stopped adding: never silent about the rest.
    if (started && have < want) ctx.leave?.(sectionCard(started.btn, kind), "add_entries", `Your résumé has ${want} ${kind === "job" ? "jobs" : "schools"}; this page took ${have}. Add the others with the site's Add button.`);
  }
  return added;
}
