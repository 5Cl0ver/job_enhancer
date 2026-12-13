// Spec 060: a kept answer mapped to another site's choices — strictly. The
// one choice that says the same, or null: never a guess, never across a
// "not", never by a prefix or shared words. (The long case list is
// test/option-match-strict-060.spec.js.) Invented answers only.
import { describe, expect, it } from "vitest";
import { bareYesNo, isDecline, keptOptions, keptPick, mapKeptAnswer, noMatchNote, readsAsKind } from "../src/autofill/classify/optionMatch.js";

const pick = (kept, options, extra = {}) => mapKeptAnswer(kept, { options: options.map((o) => (typeof o === "string" ? { label: o } : o)), ...extra })?.label ?? null;

// The lists sites really use for veteran status.
const OFCCP = ["I identify as one or more of the classifications of protected veteran listed above", "I am not a protected veteran", "I do not wish to self-identify"];
const PLAIN_VET = ["I am a veteran", "I am not a veteran", "I don't wish to answer"];
const WORKDAY = ["I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERANS LISTED ABOVE", "I IDENTIFY AS A VETERAN, JUST NOT A PROTECTED VETERAN", "I AM NOT A VETERAN", "I DO NOT WISH TO SELF-IDENTIFY"];
const VET_A = { answer: "I am not a protected veteran", options: OFCCP, question: "Veteran status" };
const vet = { kind: "veteran", question: "Veteran Status" };

describe("self-identification lists: closed world, identical meaning only", () => {
  it("veteran: the same meaning in other words is found", () => {
    expect(pick(VET_A, ["Select...", "Protected veteran", "Not a protected veteran", "Prefer not to say"], vet)).toBe("Not a protected veteran");
    expect(pick(VET_A, ["No, I am not a protected veteran", "Yes, I am a protected veteran", "I choose not to disclose"], vet)).toBe("No, I am not a protected veteran");
    expect(pick({ answer: "I am not a veteran" }, WORKDAY, vet)).toBe("I AM NOT A VETERAN");
    expect(pick({ answer: WORKDAY[1], options: WORKDAY }, ["Protected veteran", "I am a veteran but not a protected veteran", "Not a veteran"], vet)).toBe("I am a veteran but not a protected veteran");
  });

  it("080 A3: Intel's list (its decline says 'provide this information') takes the saved 'I am not a veteran'", () => {
    const INTEL = ["I am not a veteran", "I identify as one or more of the classifications of protected veteran listed above", "I identify as a veteran, just not a protected veteran", "I do not wish to provide this information"];
    expect(pick({ answer: "I am not a veteran", options: INTEL, question: "Please indicate your veteran status." }, ["Select One", ...INTEL], vet)).toBe("I am not a veteran");
    expect(pick({ answer: "I AM NOT A VETERAN", options: WORKDAY }, INTEL, vet)).toBe("I am not a veteran");
    expect(pick({ answer: "I do not wish to self-identify" }, INTEL, vet)).toBe("I do not wish to provide this information");
    // Never the veteran who isn't protected, nor the protected one.
    expect(pick({ answer: "I am not a protected veteran", options: OFCCP }, INTEL, vet)).toBeNull();
    expect(isDecline("I do not wish to provide this information")).toBe(true);
    expect(isDecline("I do not wish to provide information about my vehicle")).toBe(false);
  });

  it("a bare Yes / No says what a plain status question asks", () => {
    expect(pick(VET_A, ["Yes", "No", "I don't wish to answer"], { kind: "veteran", question: "Are you a protected veteran?" })).toBe("No");
    expect(pick({ answer: "No", question: "Are you a protected veteran?" }, OFCCP, vet)).toBe("I am not a protected veteran");
    // Any other question: a Yes or No there says nothing the mapper can read.
    expect(pick({ answer: "No", question: "Are you currently serving in the military?" }, OFCCP, vet)).toBeNull();
    expect(pick(VET_A, ["Yes", "No"], { kind: "veteran", question: "Have you served in the military?" })).toBeNull();
  });

  it("one implication only (071 A): not a veteran is not a protected veteran — never the other way", () => {
    // A list that asks only about protected veterans: its one "not protected" choice.
    expect(pick({ answer: "I am not a veteran", options: PLAIN_VET }, OFCCP, vet)).toBe("I am not a protected veteran");
    expect(pick({ answer: "No", question: "Are you a veteran?" }, OFCCP, vet)).toBe("I am not a protected veteran");
    // Not a protected veteran says nothing about being a veteran at all.
    expect(pick(VET_A, PLAIN_VET, vet)).toBeNull();
    expect(pick(VET_A, WORKDAY, vet)).toBeNull();
    expect(pick({ answer: "I am a protected veteran" }, PLAIN_VET, vet)).toBeNull();
    expect(pick({ answer: "I am a veteran", options: PLAIN_VET }, OFCCP, vet)).toBeNull();
  });

  it("one choice the mapper can't read leaves the whole question to the user", () => {
    expect(pick({ answer: "I am not a veteran" }, ["Veteran", "Not a veteran", "Spouse of a veteran"], vet)).toBeNull();
    expect(pick({ answer: "I am not a veteran" }, ["Sí, soy veterano", "Not a veteran"], vet)).toBeNull();
    expect(pick({ answer: "Male" }, ["Female", "Male", "Male (transgender)"], { kind: "gender" })).toBeNull();
    expect(pick({ answer: "White" }, ["White (Hispanic or Latino)", "White (Not Hispanic or Latino)", "Black"], { kind: "race" })).toBeNull();
  });

  it("two choices with the same meaning: null", () => {
    expect(pick(VET_A, ["I am not a protected veteran", "Not a protected veteran", "Decline"], vet)).toBeNull();
  });

  it("gender: Male is Man (cisgender or not said), never Female", () => {
    const g = { kind: "gender" };
    expect(pick({ answer: "Male" }, ["Woman", "Man", "Non-binary", "Prefer not to say"], g)).toBe("Man");
    expect(pick({ answer: "Woman" }, ["M", "F"], g)).toBe("F");
    expect(pick({ answer: "Cisgender man" }, ["Man", "Woman", "Non-binary"], g)).toBe("Man");
    expect(pick({ answer: "Male" }, ["Female", "Non-binary"], g)).toBeNull();
    expect(pick({ answer: "Non-binary" }, ["Male", "Female", "Other"], g)).toBeNull();
  });

  it("disability: Yes / No, and whether the list's Yes takes in the past", () => {
    const d = { kind: "disability" };
    const CC305 = ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"];
    const OLD = ["Yes, I have a disability (or previously had a disability)", "No, I don't have a disability", "I don't wish to answer"];
    expect(pick({ answer: CC305[1], options: CC305 }, OLD, d)).toBe(OLD[1]);
    expect(pick({ answer: OLD[0], options: OLD }, CC305, d)).toBe(CC305[0]);
    expect(pick({ answer: "I have never had a disability" }, CC305, d)).toBe(CC305[1]);
    // A plain "No, I don't have one" (no list kept with it) says nothing about the past.
    expect(pick({ answer: "No, I don't have a disability" }, CC305, d)).toBeNull();
    expect(pick({ answer: CC305[0], options: CC305 }, ["I have a disability", "I do not have a disability", "Decline"], d)).toBeNull();
    expect(pick({ answer: "I have a disability" }, ["I have a disability", "I do not have a disability", "Decline"], d)).toBe("I have a disability");
    expect(pick({ answer: CC305[1], options: CC305 }, ["Yes, I currently have a disability", "No, but I have had a disability in the past", "Decline"], d)).toBeNull();
  });

  it("race and Hispanic or Latino: the same group, the safe aside apart", () => {
    const r = { kind: "race" };
    expect(pick({ answer: "White" }, ["Asian (Not Hispanic or Latino)", "White (Not Hispanic or Latino)", "Two or More Races (Not Hispanic or Latino)"], r)).toBe("White (Not Hispanic or Latino)");
    expect(pick({ answer: "Black or African American" }, ["American Indian / Alaska Native", "Black / African American", "White"], r)).toBe("Black / African American");
    expect(pick({ answer: "No", question: "Are you Hispanic or Latino?" }, ["Hispanic or Latino", "Not Hispanic or Latino", "Decline to self-identify"], { kind: "hispanic" })).toBe("Not Hispanic or Latino");
    expect(pick({ answer: "Not Hispanic or Latino" }, ["Yes", "No"], { kind: "hispanic", question: "Are you Hispanic or Latino?" })).toBe("No");
    expect(pick({ answer: "Asian" }, ["Asian Pacific Islander", "White"], r)).toBeNull();
    expect(pick({ answer: "White" }, ["Hispanic or Latino", "Not Hispanic or Latino"], r)).toBeNull();
  });

  it("an answer is of its kind only when it can be read", () => {
    expect(readsAsKind("veteran", "I am not a protected veteran")).toBe(true);
    expect(readsAsKind("veteran", "Army")).toBe(false);
    expect(readsAsKind("veteran", "No", "Are you currently serving in the military?")).toBe(false);
    expect(readsAsKind("disability", "Not sure whether I have a disability")).toBe(false);
    expect(readsAsKind("", "anything")).toBe(true);
  });
});

describe("T2: prefer not to say", () => {
  it("any site's way of declining is found for an answer that declined", () => {
    expect(pick({ answer: "I do not wish to self-identify", options: OFCCP }, PLAIN_VET, vet)).toBe("I don't wish to answer");
    expect(pick({ answer: "Prefer not to say" }, ["Male", "Female", "Decline to self-identify"], { kind: "gender" })).toBe("Decline to self-identify");
    expect(pick({ answer: "Decline to answer" }, ["Morning", "Evening", "I prefer not to answer"])).toBe("I prefer not to answer");
  });

  it("an answer that didn't decline never lands on a declining choice; none or two such choices: null", () => {
    expect(pick({ answer: "No" }, ["Yes", "I do not wish to answer"])).toBeNull();
    expect(pick({ answer: "Prefer not to say" }, ["Male", "Female"], { kind: "gender" })).toBeNull();
    expect(pick({ answer: "Prefer not to say" }, ["Yes", "Decline to answer", "I don't wish to answer"])).toBeNull();
  });

  it("only a whole label declines", () => {
    expect(isDecline("I do not wish to answer")).toBe(true);
    expect(isDecline("Prefer not to say")).toBe(true);
    expect(isDecline("I prefer not to relocate")).toBe(false);
    expect(isDecline("No answer")).toBe(false);
    expect(isDecline("Undeclared")).toBe(false);
    expect(isDecline("Not Declared")).toBe(false);
    expect(isDecline("Not Declared", { sensitive: true })).toBe(true);
    expect(pick({ answer: "Prefer not to say" }, ["Yes", "I prefer not to relocate"])).toBeNull();
  });
});

describe("T3: a bare Yes / No", () => {
  it("bare, or followed only by words that restate it", () => {
    expect(pick({ answer: "No" }, ["Yes, I do", "No, I do not"])).toBe("No, I do not");
    expect(pick({ answer: "No, I do not" }, ["Yes", "No"])).toBe("No");
    expect(bareYesNo("No, I don't")).toBe("no");
    expect(bareYesNo("Yes, I am")).toBe("yes");
    expect(bareYesNo("No longer employed")).toBeNull();
    expect(bareYesNo("I am not")).toBeNull();
  });

  it("any other word after it is another answer", () => {
    for (const [answer, options] of [
      ["Yes", ["Yes, with sponsorship", "No"]],
      ["No", ["Yes", "No, I will in the future"]],
      ["Yes", ["Yes, Saturdays only", "No"]],
      ["No", ["Yes", "No answer"]],
      ["No", ["Yes", "No (record expunged)"]],
      ["Yes", ["Yes (requires sponsorship)", "No"]],
      ["No", ["Yes", "No longer employed"]],
      ["No", ["Yes", "No, but I have before"]],
      ["No", ["None", "Not applicable", "Other"]],
      ["Yes", ["Full-time", "Part-time"]],
      ["Yes", ["Yes, with accommodation", "No"]],
    ])
      expect(pick({ answer }, options), `${answer} → ${options.join(" | ")}`).toBeNull();
    expect(pick({ answer: "Yes, with assistance" }, ["Yes", "No"])).toBeNull();
  });

  it("two choices that say the same Yes: null; a statement is never read as a Yes", () => {
    expect(pick({ answer: "Yes" }, ["Yes", "Yes, I do", "No"])).toBe("Yes"); // the same label wins (T1)
    expect(pick({ answer: "Yes, I am" }, ["Yes", "Yes, I do", "No"])).toBeNull();
    expect(pick({ answer: "I am employed" }, ["Yes", "No"])).toBeNull();
    expect(pick({ answer: "Yes" }, ["I have restrictions", "I have no restrictions"])).toBeNull();
  });
});

describe("T1: the same label", () => {
  it("case, spacing and punctuation apart", () => {
    expect(pick({ answer: "bachelor's degree" }, ["High School", "Bachelor’s Degree", "Master’s Degree"])).toBe("Bachelor’s Degree");
    expect(pick({ answer: "  MORNING \n" }, ["morning", "Evening"])).toBe("morning");
    expect(pick({ answer: "White" }, ["Asian", "White (Not Hispanic or Latino)"])).toBe("White (Not Hispanic or Latino)");
  });

  it("digits and comparison signs are part of it", () => {
    expect(pick({ answer: "> 5 years" }, ["< 5 years", "> 5 years"])).toBe("> 5 years");
    expect(pick({ answer: "<1 year" }, [">1 year", "None"])).toBeNull();
    expect(pick({ answer: "5+ years" }, ["5 years", "4 years"])).toBeNull();
    expect(pick({ answer: "C#" }, ["C", "Java"])).toBeNull();
    expect(pick({ answer: "3-5 years" }, ["1-3 years", "5-7 years", "7+ years"])).toBeNull();
  });

  it("never a prefix, shared words, another bracket, or an option's hidden value", () => {
    expect(pick({ answer: "Morning" }, ["Morning (6am-2pm)", "Evening (2pm-10pm)"])).toBeNull();
    expect(pick({ answer: "Bachelor's Degree" }, ["Bachelor's Degree in progress", "Master's Degree"])).toBeNull();
    expect(pick({ answer: "High School" }, ["Some High School", "College"])).toBeNull();
    expect(pick({ answer: "Authorized to work" }, ["Not authorized to work", "Other"])).toBeNull();
    expect(pick({ answer: "3" }, [{ label: "0-1 years", value: "1" }, { label: "5-10 years", value: "3" }])).toBeNull();
    expect(pick({ answer: "Yes" }, [{ label: "No", value: "yes" }, { label: "Maybe", value: "m" }])).toBeNull();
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
