// @vitest-environment happy-dom
// 081 A: Intel Workday's My Experience (the 0.80.0 tester's run, Grok,
// 2026-12-13). Shown on the tester's REAL saved page when present
// (test/real-private/, git-ignored: skipped in CI), and on a small invented
// copy of the same markup. Invented applicant only.
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectFields, rowHeadingOnly } from "../src/autofill/scan.js";

const PRIVATE = join(dirname(fileURLToPath(import.meta.url)), "real-private");
const recording = (prefix) => {
  if (!existsSync(PRIVATE)) return null;
  const f = readdirSync(PRIVATE).find((n) => n.startsWith(prefix) && n.endsWith(".json"));
  return f ? JSON.parse(readFileSync(join(PRIVATE, f), "utf8")) : null;
};
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const all = (doc) => collectFields(doc, { visible: () => true });

// Workday's Work Experience rows, as Intel draws them: each row a group named
// by its heading, each with the same-named "I currently work here" box.
const row = (n, title) => `<div role="group" aria-labelledby="we-${n}"><h5 id="we-${n}">Work Experience ${n}</h5>
  <div data-automation-id="formField-jobTitle"><label for="w${n}-title">Job Title</label><input type="text" id="w${n}-title" name="jobTitle" value="${title}"></div>
  <div data-automation-id="formField-companyName"><label for="w${n}-co">Company</label><input type="text" id="w${n}-co" name="companyName" value="Northwind"></div>
  <div data-automation-id="formField-currentlyWorkHere"><label for="w${n}-now">I currently work here</label><input type="checkbox" id="w${n}-now" name="currentlyWorkHere"></div>
  <div><label for="w${n}-desc">Role Description</label><textarea id="w${n}-desc"></textarea></div></div>`;
const workday = () => parse(`<div role="group" aria-labelledby="we"><h4 id="we">Work Experience</h4>${row(1, "Field Technician")}${row(2, "Bench Technician")}${row(3, "Intern")}</div>`);

describe("081 A item 3: a Work Experience row's heading is never a question", () => {
  it("each row's 'I currently work here' is its own box, asked by its own label", () => {
    const boxes = all(workday()).filter((f) => f.el.name === "currentlyWorkHere");
    expect(boxes.map((f) => [f.kind, f.question])).toEqual([
      ["checkbox", "I currently work here"],
      ["checkbox", "I currently work here"],
      ["checkbox", "I currently work here"],
    ]);
    expect(all(workday()).some((f) => /^Work Experience \d/.test(f.question))).toBe(false);
  });

  it("a real list of same-named boxes in one question is still one list", () => {
    const doc = parse(`<fieldset><legend>Which shifts can you work?</legend>
      <label><input type="checkbox" name="shift" value="d"> Days</label><label><input type="checkbox" name="shift" value="n"> Nights</label></fieldset>`);
    expect(all(doc).map((f) => [f.kind, f.question])).toEqual([["checkbox_list", "Which shifts can you work?"]]);
  });

  it("a box asked only by its row's heading is a heading, not a question; a real choice question is not", () => {
    const doc = workday();
    const box = doc.getElementById("w2-now");
    expect(rowHeadingOnly({ el: box, question: "Work Experience 2" })).toBe(true);
    expect(rowHeadingOnly({ el: box, question: "I currently work here" })).toBe(false);
    const q = parse(`<fieldset><legend>Are you 18 or older?</legend><label><input type="radio" name="a" id="y"> Yes</label><label><input type="radio" name="a"> No</label></fieldset>`);
    expect(rowHeadingOnly({ el: q.getElementById("y"), question: "Are you 18 or older?" })).toBe(false);
  });

  it("the tester's real page: no box is asked 'Work Experience 1', each row's box is its own", () => {
    const saved = recording("1213-053821");
    if (!saved) return; // private recording not here (CI)
    const fields = all(parse(saved.frames[0].html));
    expect(fields.filter((f) => /^Work Experience \d/.test(f.question)).map((f) => f.question)).toEqual([]);
    expect(fields.filter((f) => f.el.name === "currentlyWorkHere").map((f) => [f.kind, f.question])).toEqual([
      ["checkbox", "I currently work here"],
      ["checkbox", "I currently work here"],
      ["checkbox", "I currently work here"],
    ]);
  });
});
