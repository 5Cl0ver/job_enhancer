// Spec 060 (PR A), the strict mapper through the fill decision: the review's
// end-to-end cases. A kept answer either fills the choice that says the same
// or the box is left with why — never another choice. Invented people only.
import { describe, expect, it } from "vitest";
import { normalizeQuestion, ownKey } from "../src/autofill/classify/answers.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { ownSensitiveKind, resolve } from "../src/autofill/resolve.js";
import { ownQuestionKey } from "../src/autofill/session.js";

const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway", phone: "555-010-4477" }, "wren@example.com");
const field = (question, options, extra = {}) => ({ question, key: normalizeQuestion(question), kind: "select", options: options.map((o) => (typeof o === "string" ? { label: o } : o)), hints: {}, ...extra });
const copy = (answers) => ({ values: VALUES, answers, site: "quillmont.example.com", host: "quillmont.example.com" });
const K = (kind, answer, options, q) => ({ question_key: `@sensitive_${kind}`, question_text: q || kind, answer, options });
const YN = ["Yes", "No"];
const CC = ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"];
const GH = ["I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran", "I don't wish to answer"];

describe("self-identification: nothing is filled unless every choice is read and one says the same", () => {
  it.each([
    ["not a veteran → [Veteran, No answer]", field("Veteran status", ["Veteran", "No answer"]), K("veteran", "I am not a veteran", [])],
    ["disability No → [Yes, No answer]", field("Disability status", ["Yes", "No answer"]), K("disability", "No", YN, "Do you have a disability?")],
    ["CC-305 No → 'No, but I have had one'", field("Disability status", ["Yes, I currently have a disability", "No, but I have had a disability in the past", "I don't wish to answer"]), K("disability", CC[1], CC)],
    ["CC-305 Yes (past too) → 'Yes, currently'", field("Disability status", ["Yes, I currently have a disability", "No, but I have had a disability in the past", "No, never"]), K("disability", CC[0], CC)],
    ["not a veteran → 'not a protected veteran' beside 'I am a veteran'", field("Veteran status", ["I am a protected veteran", "I am a veteran", "I am not a protected veteran"]), K("veteran", "I am not a veteran", [])],
    ["not a veteran → 'Not a protected veteran, but I am a veteran'", field("Veteran status", ["Protected veteran", "Not a protected veteran, but I am a veteran", "Decline to answer"]), K("veteran", "I am not a veteran", [])],
    ["Man → 'Man (transgender)'", field("Gender", ["Woman", "Man (transgender)", "Non-binary"]), K("gender", "Man", [])],
    ["a veteran → 'Disabled veteran'", field("Veteran status", ["Disabled veteran", "Not a veteran", "Decline to answer"]), K("veteran", "I am a veteran", [])],
    ["White → a list with 'White (Hispanic or Latino)'", field("Race", ["White (Hispanic or Latino)", "White (Not Hispanic or Latino)", "Black"]), K("race", "White", [])],
    ["White → only 'White (Hispanic or Latino)'", field("Race", ["White (Hispanic or Latino)", "Black"]), K("race", "White", [])],
    ["Other → 'Other Pacific Islander'", field("Race", ["White", "Asian", "Native Hawaiian", "Other Pacific Islander"]), K("race", "Other", [])],
    ["Asian → 'Asian Pacific Islander'", field("Race", ["Native Hawaiian or Other Pacific Islander", "Asian Pacific Islander", "White"]), K("race", "Asian", [])],
    ["Black or African American → '… and White'", field("Race", ["Black or African American and White", "Asian", "White"]), K("race", "Black or African American", [])],
    ["a Yes to 'prevent … essential functions'", field("Do you have a disability that would prevent you from performing the essential functions of this job?", YN, { kind: "radio" }), K("disability", CC[0], CC)],
    ["a No kept from 'currently serving?'", field("Veteran Status", GH), K("veteran", "No", YN, "Are you currently serving in the military?")],
    ["a list in another language", field("Veteran status", ["Sí, soy veterano", "No deseo responder"]), K("veteran", "I am not a veteran", [])],
  ])("%s: left", (_name, box, kept) => {
    expect(resolve(box, copy([kept])).values).toBeUndefined();
  });

  it("a question that only mentions the topic is never kept as (or answered from) the status", () => {
    for (const q of [
      "Do you have a disability that would prevent you from performing the essential functions of this job?",
      "Are you currently serving in the military?",
      "Are you active duty military?",
      "Have you ever received disability benefits?",
      "Are you a member of the armed forces reserve?",
      "Do you have a long-term disability insurance policy?",
      "Is your military discharge honorable?",
      "Are you a military spouse?",
      "Have you ever been disabled due to a workplace injury?",
      "Are you a veteran of this company's training program?",
      "Gender of your emergency contact",
      "Are you related to anyone of Hispanic origin employed here?",
    ]) {
      const box = field(q, YN, { kind: "radio" });
      expect(ownSensitiveKind(box), q).toBe("");
      expect(String(ownQuestionKey(box) || ""), q).not.toMatch(/^@sensitive_/);
    }
  });
});

describe("any other kept answer, same question, other choices", () => {
  const L = (q, answer, options) => ({ question_key: normalizeQuestion(q), question_text: q, answer, options });
  const g = (q, answer, ko, po, kind = "select") => resolve(field(q, po, { kind }), copy([L(q, answer, ko)]));

  it("the very same label fills, signs and all", () => {
    expect(g("How long have you used forklifts?", "> 5 years", ["< 5 years", "> 5 years"], ["< 5 years", "> 5 years"])).toMatchObject({ values: ["> 5 years"] });
  });

  it.each([
    ["More than → Less than", "Forklift experience level", "More than 5 years of experience", [], ["Less than 5 years of experience", "No experience"]],
    ["Certified → Certified (in progress)", "What is your certification level in welding?", "Certified", [], ["Certified (in progress)", "None"]],
    ["Yes → 'Yes, Saturdays only'", "Can you work weekends?", "Yes", YN, ["Yes, Saturdays only", "No"]],
    ["'3' → an option whose hidden value is 3", "How many forklifts have you operated?", "3", ["1", "2", "3"], [{ label: "0-1", value: "1" }, { label: "1-2", value: "2" }, { label: "5-10", value: "3" }]],
    ["Yes → 'I have restrictions' / 'I have no restrictions'", "Can you work without restrictions?", "Yes", YN, ["I have restrictions", "I have no restrictions"]],
    ["full time → part time", "What is your current work status?", "Currently employed full time", [], ["Currently employed part time", "Unemployed", "Student"]],
    ["Yes → label No with hidden value yes", "Can you drive a forklift?", "Yes", YN, [{ label: "No", value: "yes" }, { label: "Maybe", value: "m" }]],
    ["No → 'No, I will in the future'", "Do you hold a forklift licence?", "No", YN, ["Yes", "No, I will in the future"]],
  ])("%s: left", (_name, q, answer, ko, po) => {
    expect(g(q, answer, ko, po).values).toBeUndefined();
  });
});

describe("the user's own answer to a legal question, same question, other choices", () => {
  const O = (q, answer, options) => ({ question_key: ownKey(normalizeQuestion(q)), question_text: q, answer, options });
  const o = (q, answer, po, keptQ = q) => resolve(field(q, po, { kind: "radio" }), copy([O(keptQ, answer, YN)]));
  const AUTH = "Are you legally authorized to work in the United States?";
  const FUTURE = "Will you now or in the future require sponsorship for employment visa status?";

  it.each([
    ["authorized Yes → 'Yes, with sponsorship'", AUTH, "Yes", ["Yes, with sponsorship", "No"]],
    ["authorized Yes → 'Yes, I will require sponsorship'", AUTH, "Yes", ["Yes, I will require sponsorship", "No"]],
    ["authorized Yes → 'Yes (requires sponsorship)'", AUTH, "Yes", ["Yes (requires sponsorship)", "No"]],
    ["sponsorship No → 'No, I will in the future'", "Do you require sponsorship?", "No", ["Yes", "No, I will in the future"]],
    ["sponsorship No → 'No (not now, but I will in the future)'", "Do you require sponsorship?", "No", ["Yes", "No (not now, but I will in the future)"]],
    ["convicted No → 'No (record expunged)'", "Have you ever been convicted of a felony?", "No", ["Yes", "No (record expunged)"]],
  ])("%s: left", (_name, q, answer, po) => {
    expect(o(q, answer, po).values).toBeUndefined();
  });

  it("the same question and a plain Yes / No list: filled; a 'currently' answer never fills 'now or in the future'", () => {
    expect(o(FUTURE, "No", YN)).toMatchObject({ values: ["No"], source: "learned" });
    expect(o(FUTURE, "No", YN, "Do you currently require sponsorship?").values).toBeUndefined();
  });

  it("an answer kept for the kind of box (before 060) never fills another wording, whoever's it is", () => {
    for (const source of [undefined, "you"]) {
      const legacy = { question_key: "@requires_sponsorship", question_text: "Do you currently require sponsorship?", answer: "No", options: YN, source };
      expect(resolve(field(FUTURE, YN, { kind: "radio" }), copy([legacy])).values).toBeUndefined();
    }
  });
});
