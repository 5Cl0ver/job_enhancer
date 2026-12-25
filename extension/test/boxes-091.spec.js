// @vitest-environment happy-dom
// Spec 091 Area H (US8): boxes that fill. Made-up pages and values only.
import { describe, expect, it } from "vitest";
import { degreePick } from "../src/autofill/classify/degree.js";
import { pointerClick } from "../src/autofill/widgets.js";

describe("091 FR-802: a degree list that names the kind of school", () => {
  const opts = (labels) => labels.map((label) => ({ label }));
  const LIST = opts(["High School", "Some College", "College - Associates", "College - Bachelor of Arts", "College - Bachelor of Science", "College - Master of Arts", "College Degree", "Medical Doctor"]);

  it("an associate degree picks 'College - Associates'", () => {
    for (const d of ["A.A.S.", "Associate of Applied Science", "Associate"]) expect(LIST[degreePick(d, LIST)]?.label, d).toBe("College - Associates");
  });

  it("never 'Some College', 'College Degree' or another level", () => {
    const got = degreePick("Associate of Applied Science", opts(["High School", "Some College", "College Degree", "Medical Doctor"]));
    expect(got).toBe(-1);
  });
});

describe("091 FR-801: a scripted click is one counted click", () => {
  it("click, mousedown and mouseup carry detail 1", () => {
    const b = document.createElement("button");
    document.body.append(b);
    const seen = [];
    for (const t of ["mousedown", "mouseup", "click"]) b.addEventListener(t, (e) => seen.push([t, e.detail]));
    pointerClick(b);
    expect(seen).toEqual([["mousedown", 1], ["mouseup", 1], ["click", 1]]);
  });
});
