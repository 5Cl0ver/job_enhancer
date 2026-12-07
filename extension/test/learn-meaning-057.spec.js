// Spec 057 J3: learning by meaning. What the user answers on one site is kept
// under what the question means, so another site's other wording gets it —
// never another number, a question turned around, another subject, or a
// legal fact (the profile's). Invented people and companies only.
import { describe, expect, it } from "vitest";
import { factFor, isLegalQuestion, meaningAnswer, meaningKeyFor, numbersIn } from "../src/autofill/classify/learnMeaning.js";
import { closestAnswer, normalizeQuestion, subjectSwap } from "../src/autofill/classify/answers.js";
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

describe("one key per meaning, with its numbers", () => {
  it("every way of asking the same thing is one key", () => {
    const lift = ["4) Are you comfortable lifting 50 lbs?", "Can you lift up to 50 pounds on a regular basis?", "Are you able to lift fifty pounds?"];
    for (const q of lift) expect(meaningKeyFor(q, "radio"), q).toBe("@m:lift_weight#50");
    expect(meaningKeyFor("Are you willing to travel up to 25% of the time?", "select")).toBe("@m:willing_travel#25");
    expect(meaningKeyFor("This role requires travel of about 25%. Are you able to travel?", "select")).toBe("@m:willing_travel#25");
    expect(meaningKeyFor("Can you perform the essential functions of this role with or without accommodation?", "radio")).toBe("@m:physical_requirements");
  });

  it("another number is another question", () => {
    expect(meaningKeyFor("Can you lift up to 75 pounds?", "radio")).toBe("@m:lift_weight#75");
    expect(numbersIn("Can you lift seventy-five pounds, or 30 kg?")).toEqual(["30", "75"]);
  });

  it("never a question turned around, the past, a licence's details, or a tick box", () => {
    for (const q of [
      "Have you ever failed a background check?",
      "Are you unable to travel 25% of the time?",
      "Are you not willing to travel?",
      "Have you ever tested positive on a drug test?",
      "Has your driver's license ever been suspended?",
      "Driver's license number",
      "Do you have a commercial driver's license (CDL)?",
      "Have you passed a background check in the last year?",
    ])
      expect(meaningKeyFor(q, "radio"), q).toBeNull();
    expect(meaningKeyFor("I am able to lift 50 lbs", "checkbox")).toBeNull();
  });

  it("never the user's own other questions: degrees, shifts, clearance, years with a skill", () => {
    for (const q of ["Do you have a bachelor's degree?", "Are you available to work night shifts?", "Do you hold an active security clearance?", "How many years of experience do you have with Python?"])
      expect(meaningKeyFor(q, "radio"), q).toBeNull();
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
    expect(kept).toEqual([{ question_key: "@m:lift_weight#50", question_text: "4) Are you comfortable lifting 50 lbs?", answer: "Yes" }]);
    const d = resolve(field("Can you lift up to 50 pounds on a regular basis?"), copy(kept));
    expect(d.values).toEqual(["Yes"]);
    expect(d.source).toBe("learned");
    // 75 pounds: nothing, not even offered.
    const other = resolve(field("Can you lift up to 75 pounds?"), copy(kept));
    expect(other.values).toBeUndefined();
    expect(other.offer).toBeUndefined();
  });

  it("a choice's words are kept as its meaning", () => {
    const f = field("This role requires travel of about 25%. Are you able to travel?", { kind: "select", options: [{ label: "Yes, I can travel" }, { label: "No, I cannot travel" }] });
    expect(keptAnswers(f, "Yes, I can travel", "a.example.com")[0]).toMatchObject({ question_key: "@m:willing_travel#25", answer: "Yes" });
    expect(learnKeyFor(f, "a.example.com")).toEqual({ scope: "all", key: "@m:willing_travel#25", meaning: true });
  });

  it("a legal fact is never kept as an answer, in any country", () => {
    expect(isLegalQuestion("Are you legally authorized to work in Canada?", "radio")).toBe(true);
    expect(isLegalQuestion("Will you now or in the future require visa sponsorship?", "radio")).toBe(true);
    expect(isLegalQuestion("Are you a citizen of Canada?", "radio")).toBe(true);
    expect(keptAnswers(field("Are you legally authorized to work in Canada?"), "Yes", "a.example.com")).toEqual([]);
    expect(keptAnswers(field("Are you a citizen of Canada?"), "Yes", "a.example.com")).toEqual([]);
    expect(isLegalQuestion("Are you willing to work weekends?", "radio")).toBe(false);
  });

  it("a code or password box is never kept", () => {
    expect(keptAnswers(field("Verification code", { kind: "text", options: [] }), "123456", "a.example.com")).toEqual([]);
  });

  it("the same wording with its number in front is the same question", () => {
    const kept = keptAnswers(field("3) Do you have hands-on experience with Kubernetes?"), "Yes", "a.example.com");
    expect(learnedFor(field("Do you have hands-on experience with Kubernetes?"), copy(kept), null)?.tier).toBe("exact");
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
