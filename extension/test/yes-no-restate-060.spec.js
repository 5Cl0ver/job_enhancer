// Spec 060 (PR A): a bare Yes / No and a choice that only restates the
// question. "No, I will not require sponsorship" under "Will you … require
// sponsorship?" is the No; a choice that says anything the question doesn't
// ("in the future", "with sponsorship", "Saturdays only") is another answer.
// Invented answers only.
import { describe, expect, it } from "vitest";
import { mapKeptAnswer } from "../src/autofill/classify/optionMatch.js";
import { normalizeQuestion, ownKey } from "../src/autofill/classify/answers.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";

const pick = (answer, question, options) => mapKeptAnswer({ answer, question }, { question, options: options.map((label) => ({ label })) })?.label ?? null;

const FUTURE = "Will you now or in the future require sponsorship for employment visa status?";
const NOW = "Do you currently require sponsorship?";
const AUTH = "Are you legally authorized to work in the United States?";
const TRAVEL = "Can you travel 25% of the time?";

describe("a choice that only restates the question is the bare Yes / No", () => {
  it.each([
    ["No", FUTURE, ["Yes, I will require sponsorship", "No, I will not require sponsorship"], "No, I will not require sponsorship"],
    ["No", FUTURE, ["Yes, I require sponsorship now or in the future", "No, I do not require sponsorship now or in the future"], "No, I do not require sponsorship now or in the future"],
    ["Yes", FUTURE, ["Yes, I will require sponsorship", "No, I will not require sponsorship"], "Yes, I will require sponsorship"],
    ["Yes", FUTURE, ["Yes, I will require sponsorship in the future", "No"], "Yes, I will require sponsorship in the future"],
    ["Yes", AUTH, ["Yes, I am authorized to work in the United States", "No, I am not authorized to work in the United States"], "Yes, I am authorized to work in the United States"],
    ["No", AUTH, ["Yes, I am authorized to work in the United States", "No, I am not authorized to work in the United States"], "No, I am not authorized to work in the United States"],
    ["Yes", AUTH, ["Yes, I am legally authorized", "No"], "Yes, I am legally authorized"],
    ["Yes", TRAVEL, ["Yes, I can travel", "No, I cannot travel"], "Yes, I can travel"],
    ["No", TRAVEL, ["Yes, I can travel", "No, I cannot travel"], "No, I cannot travel"],
    ["Yes", TRAVEL, ["Yes - I can travel 25% of the time", "No"], "Yes - I can travel 25% of the time"],
    ["No", NOW, ["Yes, I require sponsorship", "No, I don't require sponsorship"], "No, I don't require sponsorship"],
    ["Yes", "Do you have a valid driver's license?", ["Yes, I have a valid driver's license", "No, I do not have a valid driver's license"], "Yes, I have a valid driver's license"],
    ["No", "Are you willing to relocate?", ["Yes, I am willing to relocate", "No, I am not willing to relocate"], "No, I am not willing to relocate"],
    // (Word endings apart: "requires" / "require", "relocating" / "relocate".)
    ["Yes", "Does this role require relocating?", ["Yes, it requires relocation", "No"], null],
    ["Yes", "Are you authorized to work?", ["Yes, authorized", "No, not authorized"], "Yes, authorized"],
  ])("%s to “%s”", (answer, question, options, want) => {
    expect(pick(answer, question, options)).toBe(want);
  });
});

describe("a choice that says anything more is another answer: left", () => {
  it.each([
    ["Yes", AUTH, ["Yes, with sponsorship", "No"]],
    ["Yes", NOW, ["Yes, I will require sponsorship in the future", "No"]],
    ["No", NOW, ["Yes", "No, I will in the future"]],
    ["No", FUTURE, ["Yes", "No, I will in the future"]], // no "not": it says the opposite of a No
    ["No", "Do you have a disability?", ["Yes", "No, but I have had a disability in the past"]],
    ["Yes", "Can you work weekends?", ["Yes, Saturdays only", "No"]],
    ["Yes", "Can you work weekends only?", ["Yes, weekends only", "No"]], // "only" never
    ["No", "Do you have any questions?", ["Yes", "No answer"]],
    ["No", "Are you employed?", ["Yes", "No longer employed"]],
    ["No", "Do you have a shift preference?", ["Yes", "No preference"]],
    ["Yes", FUTURE, ["Yes, I do not require sponsorship", "No"]], // a "not" under Yes
    ["Yes", "Are you able to work without sponsorship?", ["Yes, I am able to work without sponsorship", "No"]], // the same
    ["No", FUTURE, ["Yes, I will require sponsorship", "No, I require sponsorship"]], // a No that restates without a "not"
    ["Yes", NOW, ["Yes, I currently require sponsorship", "No, however I am eligible"]], // the other choice can't be read
    ["No", NOW, ["Yes, but only for travel", "No, I do not require sponsorship"]], // the same, the other way
    ["Yes", TRAVEL, ["Yes, I can travel", "Yes, I can travel 25% of the time", "No"]], // two that say Yes
    ["Yes", TRAVEL, ["Yes, I can travel 50% of the time", "No"]], // a number the question doesn't say
    ["No", "Have you ever been convicted of a felony?", ["Yes", "No (record expunged)"]],
    ["Yes", "Do you hold a clearance?", ["Yes, previously", "No"]],
    ["No", "Do you require sponsorship?", ["Yes", "No, unless required later"]],
    ["Yes", "Are you authorized to work in the US?", ["Yes, except in some states", "No"]],
    ["Yes", TRAVEL, ["Yes, I cannot travel", "No"]],
  ])("%s to “%s” with %j", (answer, question, options) => {
    expect(pick(answer, question, options)).toBeNull();
  });

  it("with no question to read, only a bare or plainly restated Yes / No (as before)", () => {
    expect(mapKeptAnswer({ answer: "No" }, { options: [{ label: "Yes, I will require sponsorship" }, { label: "No, I will not require sponsorship" }] })).toBeNull();
    expect(mapKeptAnswer({ answer: "No" }, { options: [{ label: "Yes, I do" }, { label: "No, I do not" }] })?.label).toBe("No, I do not");
  });
});

describe("through the fill decision", () => {
  const VALUES = profileValues({ first_name: "Wren" }, "wren@example.com");
  const field = (question, options) => ({ question, key: normalizeQuestion(question), kind: "radio", options: options.map((label) => ({ label })), hints: {} });
  const copy = (answers) => ({ values: VALUES, answers, site: "quillmont.example.com", host: "quillmont.example.com" });

  it("the user's own No to the sponsorship question fills its restated No; a kept travel Yes fills 'Yes, I can travel'", () => {
    const mine = { question_key: ownKey(normalizeQuestion(FUTURE)), question_text: FUTURE, answer: "No", options: ["Yes", "No"] };
    expect(resolve(field(FUTURE, ["Yes, I will require sponsorship", "No, I will not require sponsorship"]), copy([mine]))).toMatchObject({ values: ["No, I will not require sponsorship"], source: "learned" });
    expect(resolve(field(FUTURE, ["Yes", "No, I will in the future"]), copy([mine]))).toMatchObject({ skip: "no_option_match" });
    const travel = { question_key: "@m:willing_travel#25%", question_text: "Are you willing to travel up to 25% of the time?", answer: "Yes" };
    expect(resolve({ ...field(TRAVEL, ["Yes, I can travel", "No, I cannot travel"]), kind: "select" }, copy([travel]))).toMatchObject({ values: ["Yes, I can travel"] });
  });
});
