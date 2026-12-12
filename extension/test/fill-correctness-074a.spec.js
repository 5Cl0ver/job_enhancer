// @vitest-environment happy-dom
// 074 A — fill correctness, from Grok's real-person test of Job Catcher
// 0.77.0 (Dec 2026). Each bug is shown first on the tester's REAL saved
// pages: the private recordings in test/real-private/ are read when present
// (never in CI); the markup inlined below is cut from them, every name and
// address replaced. Invented applicant only.
import { describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fieldId } from "../src/autofill/scan.js";
import { requiredErrors } from "../src/autofill/sections/workday.js";
import { fillSections } from "../src/autofill/sections/index.js";
import { createSession } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const PRIVATE = join(here, "real-private");
const recording = (prefix) => {
  if (!existsSync(PRIVATE)) return null;
  const f = readdirSync(PRIVATE).find((n) => n.startsWith(prefix) && n.endsWith(".json"));
  return f ? JSON.parse(readFileSync(join(PRIVATE, f), "utf8")) : null;
};
const parse = (html) => new DOMParser().parseFromString(html.startsWith("<!") || /<html/i.test(html.slice(0, 200)) ? html : `<!doctype html><html><body>${html}</body></html>`, "text/html");
const session = (doc, send = vi.fn(async () => ({ ok: true }))) => createSession({ doc, send, visible: () => true, userEdited: () => false });

// ---- 1. Workday's date card --------------------------------------------------

/** NVIDIA's "From" date of Work Experience 1 (the tester's My Experience page), emptied as it was before the card. */
const WD_FROM = `
<div data-automation-id="applyFlowPage"><div role="group" aria-labelledby="Work-Experience-1-panel" data-fkit-id="workExperience-22--null">
<h4 id="Work-Experience-1-panel">Work Experience 1</h4>
<div data-automation-id="formField-jobTitle" data-fkit-id="workExperience-22--jobTitle"><label for="workExperience-22--jobTitle">Job Title</label><input type="text" id="workExperience-22--jobTitle" name="jobTitle" aria-required="true" value="Data Center Technician II"></div>
<div data-automation-id="formField-startDate" data-fkit-id="workExperience-22--startDate" class="css-gvoll6"><fieldset class="css-1s9yhc"><legend><label id="label145" class="css-1ud5i8o"><span>From<abbr aria-hidden="true" class="css-1fc83zd">*</abbr></span></label></legend><div class="css-15rz5ap"><div><div aria-hidden="true" id="hiddenDateValueId-workExperience-22--startDate" class="css-i19yjz">current value is MM/YYYY</div><div id="workExperience-22--startDate" aria-labelledby="hiddenDateValueId-workExperience-22--startDate" role="group" data-automation-id="dateInputWrapper" class="css-184a86a"><div tabindex="-1" class="css-16gtr0q"><div class="css-16fr0y2" id="workExperience-22--startDate-dateSectionMonth"><div aria-hidden="true" id="workExperience-22--startDate-dateSectionMonth-display" data-automation-id="dateSectionMonth-display" class="css-yezobt">MM</div><input role="spinbutton" aria-describedby="helpText-workExperience-22--startDate" aria-label="Month" aria-valuemax="12" aria-valuemin="1" aria-valuetext="MM" aria-required="true" id="workExperience-22--startDate-dateSectionMonth-input" tabindex="0" data-automation-id="dateSectionMonth-input" class="css-72im0m"></div><div class="css-glihkz">/</div><div class="css-16ij98c" id="workExperience-22--startDate-dateSectionYear"><div aria-hidden="true" id="workExperience-22--startDate-dateSectionYear-display" data-automation-id="dateSectionYear-display" class="css-yezobt">YYYY</div><input role="spinbutton" aria-label="Year" aria-valuemax="9999" aria-valuemin="1" aria-valuetext="YYYY" aria-required="true" id="workExperience-22--startDate-dateSectionYear-input" tabindex="-1" data-automation-id="dateSectionYear-input" class="css-72im0m"></div></div><div aria-label="Calendar" aria-describedby="" data-automation-id="dateIcon" role="button" tabindex="0" class="css-hdh0bo"><span class="css-8qepr6"></span></div></div><div hidden="" id="helpText-workExperience-22--startDate">use right and left arrows to navigate spin buttons</div></div><div class="css-0"></div></div></fieldset></div>
</div></div>`;

/**
 * Workday's date parts as they behave: ArrowUp / ArrowDown step the number
 * (its own way to commit one), and Workday draws the part in its display
 * beside the box. Text that isn't a number (what a plain text write puts in)
 * is never drawn: the page shows "MM" still. `deaf`: a page that takes nothing.
 */
function workdayParts(doc, { deaf = false } = {}) {
  for (const input of doc.querySelectorAll('input[role="spinbutton"]')) {
    const max = Number(input.getAttribute("aria-valuemax"));
    const display = input.parentElement.querySelector('[data-automation-id$="-display"]');
    const draw = () => {
      if (deaf) return;
      const n = Number.parseInt(input.value, 10);
      if (/^\d+$/.test(input.value.trim()) && n >= 1 && n <= max) display.textContent = max === 9999 ? String(n) : String(n).padStart(2, "0");
    };
    input.addEventListener("keydown", (e) => {
      if (deaf || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      const n = Number.parseInt(input.value || "0", 10) + (e.key === "ArrowUp" ? 1 : -1);
      if (n < 1 || n > max) return;
      input.value = max === 9999 ? String(n) : String(n).padStart(2, "0");
      draw();
    });
    input.addEventListener("input", draw);
    input.addEventListener("change", draw);
  }
  return doc;
}

const monthOf = (doc, id = "workExperience-22--startDate") => doc.getElementById(`${id}-dateSectionMonth-display`).textContent;
const yearOf = (doc, id = "workExperience-22--startDate") => doc.getElementById(`${id}-dateSectionYear-display`).textContent;

/** The From card, as a fill leaves it: the box Workday calls required and empty. */
function fromCard(doc) {
  const el = doc.getElementById("workExperience-22--startDate-dateSectionMonth-input");
  const listed = requiredErrors(doc).find((f) => f.el === el);
  return listed || { id: fieldId(el), el, kind: "text", question: "Work Experience 1 · From", mark: el, hints: {} };
}

describe("074 A1: Workday's date card writes the date through its parts, and checks it", () => {
  it("the real page's From date is two parts, month and year (the recording)", () => {
    const rec = recording("1212-063000");
    if (!rec) return; // private recording not here (CI)
    const doc = parse(rec.frames[0].html);
    const w = doc.getElementById("workExperience-22--startDate");
    expect(w.getAttribute("data-automation-id")).toBe("dateInputWrapper");
    // What the card left on the tester's page: "MM/2012", "Invalid Date: 12/".
    expect(monthOf(doc)).toBe("MM");
    expect(yearOf(doc)).toBe("2012");
    expect(doc.getElementById("error1-workExperience-22--startDate").textContent).toMatch(/Invalid Date: 12\//);
  });

  for (const typed of ["01/2023", "1/2023", "2023-01", "Jan 2023", "January 2023", "01-2023", "1 / 2023"]) {
    it(`"${typed}" typed on the card shows 01/2023 on the page`, async () => {
      const doc = workdayParts(parse(WD_FROM));
      const s = session(doc);
      const card = fromCard(doc);
      await s.scan();
      const r = await s.fix(card.id, typed);
      expect(r.ok).toBe(true);
      expect([monthOf(doc), yearOf(doc)]).toEqual(["01", "2023"]);
      expect(doc.getElementById("workExperience-22--startDate-dateSectionMonth-input").value).toBe("01");
      expect(doc.getElementById("workExperience-22--startDate-dateSectionYear-input").value).toBe("2023");
    });
  }

  it("the same from the tester's real page (its garbled MM/2012 put right)", async () => {
    const rec = recording("1212-063000");
    if (!rec) return;
    const doc = workdayParts(parse(rec.frames[0].html));
    const s = session(doc);
    s.scan();
    const r = await s.fix(fieldId(doc.getElementById("workExperience-22--startDate-dateSectionMonth-input")), "01/2023");
    expect(r.ok).toBe(true);
    expect([monthOf(doc), yearOf(doc)]).toEqual(["01", "2023"]);
  });

  it("a year alone where the box needs a month: asks for the month, writes nothing", async () => {
    const doc = workdayParts(parse(WD_FROM));
    const s = session(doc);
    const r = await s.fix(fromCard(doc).id, "2023");
    expect(r.ok).toBe(false);
    expect(r.say).toBe("Add the month, e.g. 01/2023");
    expect([monthOf(doc), yearOf(doc)]).toEqual(["MM", "YYYY"]);
  });

  it("words that aren't a date: said, nothing written", async () => {
    const doc = workdayParts(parse(WD_FROM));
    const s = session(doc);
    for (const typed of ["soon", "13/2023", "MM/2023", "00/2023"]) {
      const r = await s.fix(fromCard(doc).id, typed);
      expect(r.ok, typed).toBe(false);
      expect(r.say, typed).toMatch(/month|date/i);
    }
    expect(doc.getElementById("workExperience-22--startDate-dateSectionMonth-input").value).toBe("");
  });

  it("a page that doesn't show the date after the write: never 'went in', said so, put back", async () => {
    const doc = workdayParts(parse(WD_FROM), { deaf: true });
    const s = session(doc);
    const r = await s.fix(fromCard(doc).id, "01/2023");
    expect(r.ok).toBe(false);
    expect(r.say).toMatch(/didn't show 01\/2023/);
    expect(doc.getElementById("workExperience-22--startDate-dateSectionMonth-input").value).toBe("");
    expect(doc.getElementById("workExperience-22--startDate-dateSectionYear-input").value).toBe("");
  });

  it("'Use saved answer' and 'Add to profile' take the same path", async () => {
    for (const how of ["useText", "useProfile"]) {
      const doc = workdayParts(parse(WD_FROM));
      const s = session(doc);
      const id = fromCard(doc).id;
      const r = how === "useText" ? await s.useText(id, "03/2021") : await s.useProfile(id, ["03/2021"]);
      expect(r.ok, how).toBe(true);
      expect([monthOf(doc), yearOf(doc)], how).toEqual(["03", "2021"]);
    }
  });
});

// ---- 2. Years-only résumé dates ----------------------------------------------

describe("074 A2: a résumé date with only a year: the card comes with the year, the month is asked", () => {
  const copyWith = (work) => ({ values: {}, answers: [], taught: [], history: { work, education: [], skills: [], certifications: [], websites: [] }, languages: [] });

  it("Fill writes no month it doesn't know; the From card holds 'MM/2023' for the user to finish", async () => {
    const doc = workdayParts(parse(WD_FROM));
    const s = session(doc);
    await fillSections(doc, copyWith([{ title: "Data Center Technician II", company: "Example Cloud Co.", start_year: 2023, current: true }]), { session: s, auto: false, userEdited: () => false, wait: () => Promise.resolve() });
    // Never a month made up.
    expect([monthOf(doc), yearOf(doc)]).toEqual(["MM", "YYYY"]);
    const card = s.report().need_you.find((n) => n.label === "Work Experience 1 · From");
    expect(card).toMatchObject({ prefill: "MM/2023", required: true });
    expect(card.note).toMatch(/2023/);
    // The user puts the month in place of MM: it goes in.
    const r = await s.fix(card.id, "03/2023");
    expect(r.ok).toBe(true);
    expect([monthOf(doc), yearOf(doc)]).toEqual(["03", "2023"]);
  });

  it("left as it came ('MM/2023'): the month is asked for, nothing written", async () => {
    const doc = workdayParts(parse(WD_FROM));
    const s = session(doc);
    await fillSections(doc, copyWith([{ title: "Tech", company: "Example Co.", start_year: 2023, current: true }]), { session: s, auto: false, userEdited: () => false, wait: () => Promise.resolve() });
    const card = s.report().need_you.find((n) => n.label === "Work Experience 1 · From");
    const r = await s.fix(card.id, card.prefill);
    expect(r).toMatchObject({ ok: false, say: "Add the month, e.g. 01/2023" });
  });
});
