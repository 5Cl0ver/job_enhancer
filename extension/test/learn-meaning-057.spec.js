// Spec 057 J3: learning by meaning. What the user answers on one site is kept
// under what the question means, so another site's other wording gets it —
// only for a question asked the plain way about the user; never another
// number or unit, another task, a need, a limit, consent, health, someone
// else, or a legal fact (the profile's). Invented people and companies only.
import { describe, expect, it } from "vitest";
import { factFor, isCompoundQuestion, isHealthQuestion, isLegalQuestion, meaningAnswer, meaningKeyFor, numbersIn } from "../src/autofill/classify/learnMeaning.js";
import { plainQuestion } from "../src/autofill/classify/plainQuestion.js";
import { questionKind } from "../src/autofill/classify/kinds.js";
import { closestAnswer, matchOption, normalizeQuestion, subjectSwap } from "../src/autofill/classify/answers.js";
import { learnKeyFor, learnedFor, resolve } from "../src/autofill/resolve.js";
import { keptAnswers } from "../src/autofill/session.js";

const field = (question, extra = {}) => ({
  question,
  key: normalizeQuestion(question),
  kind: "radio",
  options: [{ label: "Yes" }, { label: "No" }],
  hints: {},
  ...extra,
});
const copy = (answers, site = "quillmont.example.com") => ({ answers, values: {}, site, host: site });

describe("one key per meaning, with its numbers, units and kind of task", () => {
  it("every plain way of asking the same thing is one key", () => {
    const lift = ["4) Are you comfortable lifting 50 lbs?", "Can you lift up to 50 pounds?", "Are you able to lift fifty pounds?", "Will you be able to lift 50 lb?"];
    for (const q of lift) expect(meaningKeyFor(q, "radio"), q).toBe("@m:lift_weight#50lb");
    expect(meaningKeyFor("Are you willing to travel up to 25% of the time?", "select")).toBe("@m:willing_travel#25%");
    expect(meaningKeyFor("Q2. Can you travel up to 25%?", "radio")).toBe("@m:willing_travel#25%");
    expect(meaningKeyFor("Are you willing to travel internationally up to 25% of the time?", "radio")).toBeNull();
    expect(meaningKeyFor("Can you perform the essential functions of this role with or without accommodation?", "radio")).toBe("@m:physical_requirements");
  });

  it("another number, unit or task is another question; no unit, no key", () => {
    expect(meaningKeyFor("Can you lift up to 75 pounds?", "radio")).toBe("@m:lift_weight#75lb");
    expect(meaningKeyFor("Can you lift 50 kg?", "radio")).toBe("@m:lift_weight#50kg");
    for (const q of ["Can you lift 50?", "Can you lift 50 lbs overhead?", "Can you repeatedly lift 50 lbs?", "Can you lift 50 lbs from a ladder?", "Can you lift 50 pounds per day?", "Can you frequently lift 50 pounds?"])
      expect(meaningKeyFor(q, "radio"), q).toBeNull();
    expect(numbersIn("Can you lift seventy-five pounds, or 30 kg?")).toEqual(["30", "75"]);
  });

  it("only the plain shape: never a need, a limit, consent, the past, someone else, a lead-in or a follow-up", () => {
    for (const q of [
      "Do you need help to lift 50 lbs?",
      "Is there any reason you cannot lift 50 lbs?",
      "Would lifting 50 lbs be a problem for you?",
      "Can your spouse lift 50 lbs?",
      "This job involves heavy boxes. Can you lift 50 lbs?",
      "Can you lift 50 lbs? If no, explain.",
      "This role requires travel of about 25%. Are you able to travel?",
      "Are you unable to travel 25% of the time?",
      "Can you perform the essential functions of this job with an accommodation?",
      "Do you need an accommodation to perform the essential functions of this job?",
    ])
      expect(meaningKeyFor(q, "radio"), q).toBeNull();
    // A text box never gets a key: no Yes or No learned into one.
    expect(meaningKeyFor("Can you lift 50 lbs?", "text")).toBeNull();
    expect(plainQuestion("Are you willing to undergo a background check if required?")).toEqual({ id: "background_check", detail: "" });
    for (const q of ["Do you consent to a background check?", "Can you clear a background check?", "Are you willing to travel and relocate?", "Can you lift 50 lbs with one arm?", "Please confirm you can lift 50 lbs"]) expect(plainQuestion(q), q).toBeNull();
  });

  it("a background check, a drug test, a licence: a kind only when asked plainly", () => {
    expect(questionKind("Are you willing to undergo a background check?", "radio")).toBe("background_check");
    expect(questionKind("Would you be willing to take a pre-employment drug screen?", "select")).toBe("drug_test");
    expect(questionKind("Do you have a valid driver's license?", "radio")).toBe("license");
    for (const q of [
      "Is there anything in your background check we should know about?",
      "Would a background check reveal anything?",
      "Do you consent to a background and credit check?",
      "Are you taking any substances that would show on a drug screen?",
      "Is there any reason you would not pass a drug test?",
      "Do you have a valid driver's license from Mexico?",
      "Do you have a valid driver's license in another state?",
    ])
      expect(questionKind(q, "radio"), q).toBe("");
    expect(plainQuestion("Do you hold a valid driver's licence?")?.id).toBe("drivers_license");
    expect(plainQuestion("Do you currently hold a valid driver's licence?")).toBeNull();
  });

  it("a Yes or No however it's said is kept as Yes or No", () => {
    expect(meaningAnswer("Yes, I can travel")).toBe("Yes");
    expect(meaningAnswer("No, I cannot")).toBe("No");
    expect(meaningAnswer("Python, SQL")).toBe("Python, SQL");
  });
});

describe("what an answer keeps, and where it's used", () => {
  it("an answer on site A is kept by meaning and fills site B's other wording", () => {
    const kept = keptAnswers(field("4) Are you comfortable lifting 50 lbs?"), "Yes", "brightfold.example.com");
    expect(kept).toEqual([{ question_key: "@m:lift_weight#50lb", question_text: "4) Are you comfortable lifting 50 lbs?", answer: "Yes" }]);
    const d = resolve(field("Can you lift up to 50 pounds?"), copy(kept));
    expect(d.values).toEqual(["Yes"]);
    expect(d.source).toBe("learned");
    // 75 pounds: nothing, not even offered.
    const other = resolve(field("Can you lift up to 75 pounds?"), copy(kept));
    expect(other.values).toBeUndefined();
    expect(other.offer).toBeUndefined();
  });

  it("a choice's words are kept as its meaning", () => {
    const f = field("Can you travel 25% of the time?", { kind: "select", options: [{ label: "Yes, I can travel" }, { label: "No, I cannot travel" }] });
    expect(keptAnswers(f, "Yes, I can travel", "a.example.com")[0]).toMatchObject({ question_key: "@m:willing_travel#25%", answer: "Yes" });
    expect(learnKeyFor(f, "a.example.com")).toEqual({ scope: "all", key: "@m:willing_travel#25%", meaning: true });
  });

  it("a legal fact, a conviction or a health question is never kept as an answer", () => {
    expect(isLegalQuestion("Are you legally authorized to work in Canada?", "radio")).toBe(true);
    expect(isLegalQuestion("Will you now or in the future require visa sponsorship?", "radio")).toBe(true);
    expect(keptAnswers(field("Are you legally authorized to work in Canada?"), "Yes", "a.example.com")).toEqual([]);
    expect(keptAnswers(field("Are you a citizen of Canada?"), "Yes", "a.example.com")).toEqual([]);
    expect(keptAnswers(field("Have you been convicted of a felony?"), "No", "a.example.com")).toEqual([]);
    expect(isHealthQuestion("Do you have any medical conditions we should know about?")).toBe(true);
    expect(isHealthQuestion("Can you perform the essential functions of this job with or without reasonable accommodation?")).toBe(false);
    expect(keptAnswers(field("Do you have any medical conditions we should know about?"), "No", "a.example.com")).toEqual([]);
    // An old answer to one is never used either.
    const old = [{ question_key: normalizeQuestion("Do you have any physical limitations?"), answer: "No" }];
    expect(learnedFor(field("Do you have any physical limitations?"), copy(old), null)).toBeNull();
    expect(isLegalQuestion("Are you willing to work weekends?", "radio")).toBe(false);
  });

  it("a code or password box is never kept", () => {
    expect(keptAnswers(field("Verification code", { kind: "text", options: [] }), "123456", "a.example.com")).toEqual([]);
  });

  it("the same wording with its number in front is the same question", () => {
    const kept = keptAnswers(field("3) Do you have hands-on experience with Kubernetes?"), "Yes", "a.example.com");
    expect(learnedFor(field("Do you have hands-on experience with Kubernetes?"), copy(kept), null)?.tier).toBe("exact");
  });

  it("a Yes or No from another wording is only offered in a box you type in", () => {
    const kept = keptAnswers(field("3) Do you have hands-on experience with Kubernetes?"), "Yes", "a.example.com");
    expect(learnedFor(field("Do you have experience with Kubernetes?", { kind: "text", options: [] }), copy(kept), null)?.tier).toBe("offer");
  });
});

describe("similar wording: offered only, never another subject", () => {
  it("one word apart on what it's about is another question", () => {
    const words = (q) => normalizeQuestion(q).split(" ");
    expect(subjectSwap(words("Do you have hands-on experience with Kubernetes?"), words("Do you have hands-on experience with Terraform?"))).toBe(true);
    expect(subjectSwap(words("Are you available to work night shifts?"), words("Are you available to work weekend shifts?"))).toBe(true);
    expect(subjectSwap(words("Which shift do you prefer working?"), words("Which shift do you prefer to work?"))).toBe(false);
    expect(subjectSwap(words("Are you willing to work weekends?"), words("Are you able to work weekends?"))).toBe(false);
    const answers = [{ question_key: normalizeQuestion("Do you have hands-on experience with Kubernetes?"), answer: "Yes" }];
    expect(closestAnswer(normalizeQuestion("Do you have hands-on experience with Terraform?"), answers)).toBeNull();
    expect(closestAnswer(normalizeQuestion("Do you have experience with Kubernetes?"), answers)?.score).toBeGreaterThan(0.6);
  });
});

describe("a Yes keeps how it was said (spec 057 J3 review)", () => {
  const QUAL = [{ label: "Yes, without assistance" }, { label: "Yes, with assistance" }, { label: "No" }];
  it("a plain Yes never picks one of two qualified Yeses by its length", () => {
    expect(matchOption("Yes", QUAL)).toBe(-1);
    expect(matchOption("Yes, with assistance", QUAL)).toBe(1);
    expect(matchOption("Yes, with assistance", [{ label: "Yes" }, { label: "No" }])).toBe(-1);
    expect(matchOption("Yes", [{ label: "Yes, I can" }, { label: "No, I cannot" }])).toBe(0);
    expect(meaningAnswer("Yes, with assistance")).toBe("Yes, with assistance");
    expect(meaningAnswer("Yes, I can do it without help")).toBe("Yes, without assistance");
  });

  it("choices that ask about an accommodation or help: never answered from memory", () => {
    const kept = keptAnswers(field("Can you lift 50 lbs.?"), "Yes", "a.example.com");
    expect(kept[0].question_key).toBe("@m:lift_weight#50lb");
    expect(resolve(field("Can you lift up to 50 lb."), copy(kept)).values).toEqual(["Yes"]);
    for (const options of [["Yes", "Yes, with accommodation", "No"], ["I can", "I need an accommodation", "I cannot"]]) {
      const d = resolve(field("Can you lift up to 50 pounds?", { options: options.map((label) => ({ label })) }), copy(kept));
      expect(d.values).toBeUndefined();
      expect(d.note).toMatch(/accommodation/);
    }
  });

  it("two things asked at once are the user's", () => {
    expect(isCompoundQuestion("Are you willing to travel and relocate?", "radio")).toBe(true);
    expect(isCompoundQuestion("Are you willing to travel 25% or relocate?", "radio")).toBe(true);
    expect(isCompoundQuestion("Are you willing to travel up to 25% of the time?", "radio")).toBe(false);
    expect(resolve(field("Are you willing to travel and relocate?"), { ...copy([]), values: { willing_to_relocate: ["No"] } }).skip).toBe("unknown");
  });
});

describe("a profile fact typed into a box teaches that box", () => {
  const values = { phone: ["555-010-4477"], email: ["wren@example.com"], city: ["Harborview"], current_company: ["Harborview"], postal_code: ["97000"] };
  it("the one fact it is", () => {
    expect(factFor("555 010 4477", values)).toBe("phone");
    expect(factFor("(555) 010-4477", values)).toBe("phone");
    expect(factFor("WREN@example.com", values)).toBe("email");
    expect(factFor("97000", values)).toBe("postal_code");
  });
  it("never a short answer, a Yes, or two facts alike", () => {
    expect(factFor("Yes", values)).toBeNull();
    expect(factFor("Harborview", values)).toBe("current_company"); // city isn't a fact this teaches
    expect(factFor("Harborview", { ...values, school: ["Harborview"] })).toBeNull();
    expect(factFor("12", values)).toBeNull();
  });
});
