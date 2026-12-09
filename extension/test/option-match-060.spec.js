// Spec 060: a kept answer mapped to another site's choices. The one choice
// that means what the user said, or null — never a guess, never across a
// "not". Invented answers only.
import { describe, expect, it } from "vitest";
import { isDecline, keptOptions, keptPick, mapKeptAnswer, noMatchNote } from "../src/autofill/classify/optionMatch.js";

const pick = (kept, options, extra = {}) => mapKeptAnswer(kept, { options: options.map((label) => ({ label })), ...extra })?.label ?? null;

// The lists sites really use for veteran status.
const OFCCP = ["I identify as one or more of the classifications of protected veteran listed above", "I am not a protected veteran", "I do not wish to self-identify"];
const PLAIN_VET = ["I am a veteran", "I am not a veteran", "I don't wish to answer"];
const FOUR_VET = ["I am a protected veteran", "I am a veteran, but not a protected veteran", "I am not a veteran", "Decline to self-identify"];
const VET_A = { answer: "I am not a protected veteran", options: OFCCP, question: "Veteran status" };

describe("veteran status: by meaning only", () => {
  const vet = { kind: "veteran", question: "Veteran Status" };

  it("the same meaning in other words is found", () => {
    expect(pick(VET_A, ["Select...", "Protected veteran", "Not a protected veteran", "Prefer not to say"], vet)).toBe("Not a protected veteran");
    expect(pick(VET_A, ["No, I am not a protected veteran", "Yes, I am a protected veteran", "I choose not to disclose"], vet)).toBe("No, I am not a protected veteran");
  });

  it("a plain No to 'Are you a protected veteran?' is 'not a protected veteran'", () => {
    expect(pick(VET_A, ["Yes", "No", "I don't wish to answer"], { kind: "veteran", question: "Are you a protected veteran?" })).toBe("No");
    expect(pick({ answer: "No", question: "Are you a protected veteran?" }, OFCCP, vet)).toBe("I am not a protected veteran");
  });

  it("'not a veteran' is also 'not a protected veteran' where the list has no closer choice", () => {
    expect(pick({ answer: "No", question: "Are you a veteran?" }, OFCCP, vet)).toBe("I am not a protected veteran");
    expect(pick({ answer: "I am not a veteran", options: PLAIN_VET }, OFCCP, vet)).toBe("I am not a protected veteran");
    // …and the closer choice wins where there is one.
    expect(pick({ answer: "I am not a veteran", options: PLAIN_VET }, FOUR_VET, vet)).toBe("I am not a veteran");
  });

  it("'not a protected veteran' is never taken for 'not a veteran' (a veteran may be unprotected): null", () => {
    expect(pick(VET_A, PLAIN_VET, vet)).toBeNull();
    expect(pick(VET_A, ["Yes", "No"], { kind: "veteran", question: "Have you served in the military?" })).toBeNull();
    expect(pick(VET_A, FOUR_VET, vet)).toBeNull();
  });

  it("never across: a non-veteran's answer never lands on a veteran's choice, nor the other way", () => {
    expect(pick({ answer: "I am not a veteran", options: PLAIN_VET }, ["I am a veteran", "Prefer not to say"], vet)).toBeNull();
    expect(pick({ answer: "I am a veteran", options: PLAIN_VET }, ["I am not a veteran", "I am not a protected veteran"], vet)).toBeNull();
    expect(pick({ answer: "I am a veteran", options: PLAIN_VET }, OFCCP, vet)).toBeNull(); // protected or not: unsaid
    expect(pick({ answer: "I am a protected veteran" }, PLAIN_VET, vet)).toBe("I am a veteran");
  });

  it("two choices that both say it: null", () => {
    expect(pick(VET_A, ["I am not a protected veteran", "Not a protected veteran (civilian)", "Decline"], vet)).toBeNull();
  });
});

describe("prefer not to say", () => {
  it("any site's way of declining is found for an answer that declined", () => {
    const kept = { answer: "I do not wish to self-identify", options: OFCCP };
    expect(pick(kept, PLAIN_VET, { kind: "veteran" })).toBe("I don't wish to answer");
    expect(pick({ answer: "Prefer not to say" }, ["Male", "Female", "Decline to self-identify"], { kind: "gender" })).toBe("Decline to self-identify");
    expect(pick({ answer: "Decline to answer" }, ["White", "Asian", "I prefer not to answer"])).toBe("I prefer not to answer");
  });

  it("an answer that didn't decline never lands on a declining choice; no declining choice: null", () => {
    expect(pick({ answer: "No" }, ["Yes", "I do not wish to answer"])).toBeNull();
    expect(pick({ answer: "Prefer not to say" }, ["Male", "Female"], { kind: "gender" })).toBeNull();
    expect(pick({ answer: "Not specified" }, ["Not Declared", "Male", "Female"])).toBeNull();
  });

  it("'I do not wish to relocate' is an answer, never a decline", () => {
    expect(isDecline("I do not wish to relocate")).toBe(false);
    expect(isDecline("I do not wish to answer")).toBe(true);
    expect(isDecline("Not Declared")).toBe(true);
  });
});

describe("Yes / No, never across", () => {
  const SPONSOR = ["Yes, I will require sponsorship", "No, I will not require sponsorship"];

  it("a kept No finds the one choice that says No; a kept Yes the one that says Yes", () => {
    expect(pick({ answer: "No" }, SPONSOR)).toBe("No, I will not require sponsorship");
    expect(pick({ answer: "Yes" }, SPONSOR)).toBe("Yes, I will require sponsorship");
    expect(pick({ answer: "No, I do not" }, ["Yes", "No"])).toBe("No");
    expect(pick({ answer: "No" }, ["I am 18 or older", "I am not 18 or older"])).toBe("I am not 18 or older");
  });

  it("a statement and its 'not': Yes is the statement, No the 'not'", () => {
    expect(pick({ answer: "No" }, ["Hispanic or Latino", "Not Hispanic or Latino", "Decline to self-identify"], { kind: "hispanic" })).toBe("Not Hispanic or Latino");
    expect(pick({ answer: "Yes" }, ["Hispanic or Latino", "Not Hispanic or Latino"], { kind: "hispanic" })).toBe("Hispanic or Latino");
    // The answer was the "not" one of such a pair on the first site.
    const kept = { answer: "Not Hispanic or Latino", options: ["Hispanic or Latino", "Not Hispanic or Latino", "I don't wish to answer"] };
    expect(pick(kept, ["Yes", "No", "Decline to answer"], { kind: "hispanic" })).toBe("No");
    expect(pick(kept, ["Hispanic/Latino", "Not Hispanic/Latino"], { kind: "hispanic" })).toBe("Not Hispanic/Latino");
  });

  it("two choices say the same Yes (or No): null", () => {
    expect(pick({ answer: "Yes" }, ["Yes, without sponsorship", "Yes, on a temporary visa", "No"])).toBeNull();
    expect(pick({ answer: "No" }, ["No, never", "No, not currently", "Yes"])).toBeNull();
  });

  it("'Yes, with assistance' is never a plain Yes, nor the other way", () => {
    expect(pick({ answer: "Yes" }, ["Yes, with accommodation", "No"])).toBeNull();
    expect(pick({ answer: "Yes, with assistance" }, ["Yes", "No"])).toBeNull();
    expect(pick({ answer: "Yes, without assistance" }, ["Yes, with accommodation", "Yes, without accommodation", "No"])).toBe("Yes, without accommodation");
  });

  it("a bare No is never matched by its letters, a placeholder, or a list with no No", () => {
    expect(pick({ answer: "No" }, ["None", "Not applicable", "Other"])).toBeNull();
    expect(pick({ answer: "No" }, ["No Selection", "Yes"])).toBeNull();
    expect(pick({ answer: "Yes" }, ["Full-time", "Part-time"])).toBeNull();
  });

  it("a sentence is never read as a Yes: 'I am employed' is not 'Yes', nor the list's other statement", () => {
    expect(pick({ answer: "I am employed" }, ["Student", "Not a student"])).toBeNull();
    expect(pick({ answer: "I am employed" }, ["Yes", "No"])).toBeNull();
  });
});

describe("the same words, and one clear closest", () => {
  it("case, punctuation and a bracketed aside apart", () => {
    expect(pick({ answer: "White" }, ["Asian (Not Hispanic or Latino)", "White (Not Hispanic or Latino)", "Two or More Races"])).toBe("White (Not Hispanic or Latino)");
    expect(pick({ answer: "White (Not Hispanic or Latino)" }, ["Asian", "White", "Black or African American"])).toBe("White");
    expect(pick({ answer: "bachelor's degree" }, ["High School", "Bachelor’s Degree", "Master’s Degree"])).toBe("Bachelor’s Degree");
    expect(pick({ answer: "Black or African American" }, ["American Indian / Alaska Native", "Black / African American", "White"])).toBe("Black / African American");
  });

  it("gender: Male is Man, never Female", () => {
    const g = { kind: "gender" };
    expect(pick({ answer: "Male" }, ["Woman", "Man", "Non-binary", "Prefer not to say"], g)).toBe("Man");
    expect(pick({ answer: "Woman" }, ["M", "F"], g)).toBe("F");
    expect(pick({ answer: "Male" }, ["Female", "Non-binary"], g)).toBeNull();
  });

  it("disability: has / has not, never across", () => {
    const d = { kind: "disability" };
    const CC305 = ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"];
    expect(pick({ answer: "No" }, CC305, d)).toBe(CC305[1]);
    expect(pick({ answer: CC305[1], options: CC305 }, ["I have a disability", "I do not have a disability", "Decline"], d)).toBe("I do not have a disability");
    expect(pick({ answer: CC305[1], options: CC305 }, ["I have a disability", "Decline"], d)).toBeNull();
  });

  it("a different number, a 'not', or two equally close choices: null", () => {
    expect(pick({ answer: "3-5 years" }, ["1-3 years", "5-7 years", "7+ years"])).toBeNull();
    expect(pick({ answer: "Authorized to work" }, ["Not authorized to work", "Other"])).toBeNull();
    expect(pick({ answer: "Morning shift" }, ["Morning shift weekdays", "Morning shift weekends"])).toBeNull();
    expect(pick({ answer: "Evening" }, ["Morning", "Afternoon"])).toBeNull();
  });

  it("nothing to match with: null", () => {
    expect(mapKeptAnswer({ answer: "" }, { options: [{ label: "Yes" }] })).toBeNull();
    expect(mapKeptAnswer({ answer: "Yes" }, { options: [] })).toBeNull();
    expect(mapKeptAnswer({ answer: "Yes" }, { options: [{ label: "Select One" }, { label: "" }] })).toBeNull();
  });
});

describe("helpers", () => {
  it("a list drawn when opened is picked the same way", () => {
    const choose = keptPick(VET_A, { kind: "veteran" });
    expect(choose(OFCCP.map((label) => ({ label })))).toBe(1);
    expect(choose(PLAIN_VET.map((label) => ({ label })))).toBe(-1);
  });

  it("kept choices are bounded: 40 at most, 120 characters each, no placeholders or repeats", () => {
    const many = Array.from({ length: 60 }, (_, i) => `Choice ${i}`);
    expect(keptOptions(many)).toHaveLength(40);
    expect(keptOptions(["Select One", "  Yes ", "Yes", "", "x".repeat(300)])).toEqual(["Yes", "x".repeat(120)]);
  });

  it("the reason is said in plain words", () => {
    expect(noMatchNote("I am not a protected veteran")).toBe("None of the choices matched your saved answer “I am not a protected veteran”.");
  });
});
