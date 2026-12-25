// Spec 091, climb round 1: the user's own self-identification answer, on a
// site that words the same status another way. Missed live on nine lists
// (0.99.0): a list that opens on click was matched by the answer's own words
// only, so "I am not a veteran" never found "I am not a protected veteran"
// (which the same answer already got on a list with its choices on show),
// "Male" never found "Man", "Hispanic or Latino" never found "Hispanic or
// Latinx". Never a guess: a choice that may be the truer one leaves it.
import { describe, expect, it } from "vitest";
import { mapKeptAnswer, sameGroupChoice } from "../src/autofill/classify/optionMatch.js";
import { sensitivePick } from "../src/autofill/resolve.js";

const opts = (...labels) => labels.map((label) => ({ label }));
const GH_VETERAN = opts("I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran", "I don't wish to answer");
const CHIME_GENDER = opts("Man", "Non-binary/third gender (Inclusive of bigender, agender, androgynous, gender fluid, gender non-conforming)", "Woman", "I prefer to self-describe", "I don't wish to answer");
const REDDIT_RACE = opts("American Indian or Alaska Native", "Black or African American", "East Asian", "South Asian", "Hispanic or Latinx", "Middle Eastern or North African", "Native Hawaiian or Other Pacific Islander", "White", "I don't wish to answer");

describe("the profile's sensitive choice, in a list read once it opens", () => {
  it("not a veteran: the list's one 'I am not a protected veteran'", () => {
    expect(sensitivePick(["I am not a veteran"], GH_VETERAN, "veteran", "Veteran Status")).toBe(0);
  });
  it("never on a list that also says 'a veteran, just not protected' (074 A4)", () => {
    expect(sensitivePick(["I am not a veteran"], [...GH_VETERAN, { label: "I identify as a veteran but not a protected veteran" }], "veteran", "Protected Veteran Status")).toBe(-1);
  });
  it("a veteran is never 'not a protected veteran'", () => {
    expect(sensitivePick(["I am a veteran"], GH_VETERAN, "veteran", "Veteran Status")).toBe(-1);
  });
  it("Male is Man; Female is Woman", () => {
    expect(sensitivePick(["Male"], CHIME_GENDER, "gender", "I identify my gender as:")).toBe(0);
    expect(sensitivePick(["Female"], CHIME_GENDER, "gender", "I identify my gender as:")).toBe(2);
    expect(sensitivePick(["Male"], opts("Man", "Non-binary", "Woman", "I prefer to self-describe", "I don't wish to answer"), "gender")).toBe(0);
  });
  it("Male is never 'Transgender (male)' (Prove run 2, a fresh page): a choice that says another identity is the user's", () => {
    const list = opts("Woman", "Man", "Non-Binary / Third Gender", "Transgender (male)", "Transgender (female)", "Prefer not to disclose", "Other");
    expect(sensitivePick(["Male"], list, "gender", "Gender identity")).toBe(-1); // "Man" beside a choice that says "male" too: the user's
    expect(sensitivePick(["Male"], opts("Female", "Trans male", "Non-binary"), "gender")).toBe(-1);
    expect(sensitivePick(["Female"], opts("Male", "Transgender female", "Non-binary"), "gender")).toBe(-1);
    // The plain choice with a note is still the answer.
    expect(sensitivePick(["Male"], opts("Female", "Male (he/him)", "Non-binary"), "gender")).toBe(1);
    // An answer that says it itself still finds its own choice.
    expect(sensitivePick(["Transgender (male)"], list, "gender")).toBe(3);
  });
  it("a choice never lands on a declining one", () => {
    expect(sensitivePick(["Male"], opts("Woman", "I don't wish to answer"), "gender")).toBe(-1);
  });
});

describe("the one choice that is the answer's group", () => {
  it("Hispanic or Latino is Hispanic or Latinx, Latino/a, Hispanic/Latine", () => {
    expect(sameGroupChoice("race", "Hispanic or Latino", REDDIT_RACE)).toBe(4);
    expect(sameGroupChoice("race", "Hispanic or Latino", opts("White", "Hispanic or Latino/a", "Asian"))).toBe(1);
    expect(sameGroupChoice("race", "Hispanic or Latino", opts("White", "Hispanic/Latine", "Asian"))).toBe(1);
    expect(sameGroupChoice("race", "Hispanic or Latino", opts("Black or of African descent", "East Asian", "Hispanic, Latinx or of Spanish Origin", "White or European", "I prefer to self-describe"))).toBe(2);
    expect(mapKeptAnswer({ answer: "Hispanic or Latino" }, { kind: "race", question: "Please select up to 2 ethnicities that you most closely identify with.", options: REDDIT_RACE })?.label).toBe("Hispanic or Latinx");
  });
  it("'Some other race, ethnicity, or origin' is not a rival of 'Hispanic, Latinx, or Spanish origin' (Prove run, a fresh page)", () => {
    const list = opts("White / Caucasian", "Hispanic, Latinx, or Spanish origin", "Black or African American", "Asian", "Native Hawaiian or other Pacific Islander", "Indigenous Peoples, First Nations, Native American, or Alaska Native", "Middle Eastern or North African", "Some other race, ethnicity, or origin", "Decline to answer");
    expect(sameGroupChoice("race", "Hispanic or Latino", list)).toBe(1);
    // A choice that says the group's own word is still a rival.
    expect(sameGroupChoice("race", "Hispanic or Latino", [...list, { label: "Afro-Latino or of Caribbean origin" }])).toBe(-1);
  });
  it("a kept Male picks Man on a list with a choice the mapper can't read", () => {
    expect(mapKeptAnswer({ answer: "Male" }, { kind: "gender", question: "I identify my gender as:", options: CHIME_GENDER })?.label).toBe("Man");
  });
  it("a choice that says the group's own word may be the truer one: left", () => {
    expect(sameGroupChoice("gender", "Male", opts("Female", "Male", "Male (transgender)"))).toBe(-1);
    expect(sameGroupChoice("race", "White", opts("White (Hispanic or Latino)", "White", "Black"))).toBe(-1);
    expect(sameGroupChoice("race", "Asian", opts("Asian", "East Asian", "White"))).toBe(-1);
    expect(sameGroupChoice("race", "Hispanic or Latino", opts("Hispanic or Latino", "Non-Hispanic White", "Afro-Latino"))).toBe(-1);
  });
  it("two that say it, none, a decline, another kind: -1", () => {
    expect(sameGroupChoice("gender", "Male", opts("Man", "Male", "Woman"))).toBe(-1);
    expect(sameGroupChoice("gender", "Male", opts("Woman", "Non-binary"))).toBe(-1);
    expect(sameGroupChoice("gender", "Prefer not to say", opts("Man", "Prefer not to say"))).toBe(-1);
    expect(sameGroupChoice("veteran", "I am not a veteran", GH_VETERAN)).toBe(-1);
  });
});
