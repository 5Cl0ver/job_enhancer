// Spec 091, climb round 1: years WITH something are the user's to say, never
// written from the résumé's total. But what the total already says is one
// tap away: fewer years in all than a "do you have at least N years of…?"
// asks about is a No; a list of ranges gets the range the total falls in.
// Cards only. Made-up applicant with 4 years of work in all.
import { describe, expect, it } from "vitest";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";

const copy = (years = 4) => ({ values: profileValues({ first_name: "Wren", last_name: "Calloway", country: "United States" }, "wren@example.com", new Date("2026-12-24T12:00:00")), answers: [], taught: [], years });
const opts = (...labels) => labels.map((label) => ({ label }));
const box = (question, kind, options = []) => ({ id: "b", key: normalizeQuestion(question), question, kind, options, hints: {} });

describe("years of something, and the résumé's years in all", () => {
  it("fewer in all than it asks about: No, on a card", () => {
    const d = resolve(box("Do you have at least 5 years of IT support experience?", "radio", opts("Yes", "No")), copy());
    expect(d.values).toBeUndefined();
    expect(d.offer).toBe("No");
    expect(d.note).toContain("4 years");
    // A list that shows its choices only when opened.
    expect(resolve(box("Do you have at least 5 years of IT support experience?", "combobox"), copy()).offer).toBe("No");
  });
  it("enough in all says nothing about years of that one thing: the user's, no card", () => {
    const d = resolve(box("Do you have at least one year of desktop support experience?", "radio", opts("Yes", "No")), copy());
    expect(d.values).toBeUndefined();
    expect(d.offer).toBeUndefined();
    const e = resolve(box("Do you have at least 3 years of IT support experience?", "radio", opts("Yes", "No")), copy());
    expect(e.values).toBeUndefined();
    expect(e.offer).toBeUndefined();
  });
  it("a list of ranges: the range the total falls in, on a card", () => {
    const d = resolve(box("How many years of relevant professional experience do you have?", "radio", opts("1-2 years", "3-5 years", "6-8 years", "8+ years")), copy());
    expect(d.values).toBeUndefined();
    expect(d.offer).toBe("3-5 years");
  });
  it("years of one skill, or a question that only mentions years: no card", () => {
    const ranges = opts("Less than 2 years", "2 to 4 years", "5 to 7 years", "8+ years");
    expect(resolve(box("How many years have you worked professionally building and running production backend services?", "radio", ranges), copy()).offer).toBeUndefined();
    expect(resolve(box("How many years of experience in the software industry do you have?", "select", opts("0-2", "2-5", "5+")), copy()).offer).toBeUndefined();
    const gpa = opts("N/A - I have more than 2 years of professional experience", "3.5 - 4.0", "3.0 - 3.4", "Below 3.0");
    expect(resolve(box("If you have under 2 years of related professional experience, please provide your GPA.", "select", gpa), copy()).offer).toBeUndefined();
  });
  it("a box to type in stays the user's, and its note reads plainly", () => {
    const d = resolve(box("How many years of experience do you have working in help desk, desktop support, or similar technical support roles?", "text"), copy());
    expect(d.values).toBeUndefined();
    expect(d.offer).toBeUndefined();
    const n = resolve(box("Do you have at least 3 years of IT support experience?", "radio", opts("Yes", "No")), copy()).note;
    expect(n).toContain("IT support");
    expect(n).not.toMatch(/at least|\b3\b/);
  });
  it("no dated jobs: nothing offered", () => {
    expect(resolve(box("Do you have at least 5 years of IT support experience?", "radio", opts("Yes", "No")), copy(null)).offer).toBeUndefined();
  });
});
