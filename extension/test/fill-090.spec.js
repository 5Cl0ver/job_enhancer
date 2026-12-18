// Spec 090: fills from the profile Grok's 0.97.0 run missed or got wrong.
//
// - FR-107: "Do you have N+ / at least N / more than N years?" is Yes or
//   No from the years in all (4), only for experience in all and a sure
//   number; a range, "preferred" or a skill's years give no fill.
// - FR-405: a remembered other degree is never filled into Anova's
//   "Highest Education Obtained" when the résumé says Bachelor of Science.
// Made-up applicant and wordings only.
import { describe, expect, it } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { yearsThreshold } from "../src/autofill/classify/years.js";
import { resolve } from "../src/autofill/resolve.js";

const opts = (...labels) => labels.map((label) => ({ label }));
const key = (q) => q.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const field = (question, kind = "radio", options = opts("Yes", "No")) => ({ id: "f1", question, kind, key: key(question), options, hints: {} });
const copyOf = (extra = {}) => ({ values: profileValues({ first_name: "Wren" }, "wren@example.com"), answers: [], taught: [], history: null, languages: [], ...extra });

describe("years thresholds (FR-107)", () => {
  it.each([
    ["Do you have 2+ years of experience?", "Yes"],
    ["Do you have at least 5 years of experience?", "No"],
    ["Do you have more than 3 years of professional experience?", "Yes"],
    ["Do you have a minimum of 4 years of work experience?", "Yes"],
  ])("%s → %s (4 years)", (q, want) => {
    expect(resolve(field(q), copyOf({ years: 4 })).values).toEqual([want]);
  });
  it.each([
    ["Do you have 2-5 years of experience?"],
    ["5+ years of experience preferred. Do you have it?"],
    ["Do you have 2+ years of experience in customer support?"],
  ])("no fill: %s", (q) => {
    expect(resolve(field(q), copyOf({ years: 4 })).values).toBeUndefined();
  });
  it("no years known: nothing", () => {
    expect(resolve(field("Do you have 2+ years of experience?"), copyOf({ years: null })).values).toBeUndefined();
  });
  it("reads the number only when sure", () => {
    expect(yearsThreshold("Do you have 2+ years of experience?")).toBe(2);
    expect(yearsThreshold("more than 3 years")).toBe(4);
    expect(yearsThreshold("2 to 5 years")).toBe(null);
  });
});

describe("the résumé's degree wins on every education question (FR-405)", () => {
  const history = { work: [], education: [{ school: "State University", degree: "Bachelor of Science", field_of_study: "Computer Science" }], skills: [], certifications: [], websites: [] };
  const LEVELS = opts("–Select–", "High School", "Associate Degree", "Bachelor of Science", "Master of Science", "Doctorate");
  const copy = (answers) => ({ values: profileValues({ first_name: "Wren" }, "wren@example.com", new Date(), history), answers, taught: [], history, languages: [] });
  const remembered = (q) => [{ question_key: key(q), question_text: q, answer: "Doctorate" }, { question_key: "@education_level", question_text: q, answer: "Doctorate" }];

  it("Anova's 'Highest Education Obtained': a remembered Doctorate is not filled (the real Medical Doctor: needs the tester to confirm)", () => {
    const q = "Highest Education Obtained";
    const d = resolve(field(q, "select", LEVELS), copy(remembered(q)));
    expect(d.values?.[0]).not.toBe("Doctorate");
    expect(d.skip).toBe("no_option");
  });
});
