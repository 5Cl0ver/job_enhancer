// Spec 060 (PR A), review fixes: a wrong fill is worse than a blank. Choices
// that turn a meaning around, a Yes or No with a "but", a sponsorship answer
// about now reused for the future, a contact form taken for an application,
// a drawn list the user never touched, a batch too big for the app.
// Invented answers only.
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { mapKeptAnswer, readsAsKind } from "../src/autofill/classify/optionMatch.js";
// (How the profile's own sensitive choices are read: the kept-answer mapper has its own, stricter reading.)
import { disabilityMeaning, veteranMeaning } from "../src/autofill/classify/sensitiveMeaning.js";
import { normalizeQuestion, ownKey } from "../src/autofill/classify/answers.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { learnsHere } from "../src/autofill/hosts.js";
import { resolve } from "../src/autofill/resolve.js";
import { createSession, ownQuestionKey } from "../src/autofill/session.js";
import { saveInChunks } from "../src/background/answerSaves.js";

const pick = (kept, options, extra = {}) => mapKeptAnswer(kept, { options: options.map((label) => ({ label })), ...extra })?.label ?? null;
const vet = { kind: "veteran", question: "Veteran status" };
const dis = { kind: "disability", question: "Disability status" };
const NOT_PROTECTED = { answer: "I am not a protected veteran", question: "Veteran status" };
const CC305 = ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"];

describe("B1: a veteran who is not protected is not 'not a protected veteran'", () => {
  const WORKDAY = ["I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERANS LISTED ABOVE", "I IDENTIFY AS A VETERAN, JUST NOT A PROTECTED VETERAN", "I AM NOT A VETERAN", "I DO NOT WISH TO SELF-IDENTIFY"];

  it("a choice that affirms veteran and says 'not protected' is its own meaning", () => {
    expect(veteranMeaning("I IDENTIFY AS A VETERAN, JUST NOT A PROTECTED VETERAN")).toBe("veteran_not_protected");
    expect(veteranMeaning("I am a veteran but I am not a protected veteran")).toBe("veteran_not_protected");
    expect(veteranMeaning("I served in the military but am not a protected veteran")).toBe("veteran_not_protected");
    expect(veteranMeaning("I am not a protected veteran")).toBe("not_protected");
    expect(veteranMeaning("I am not a veteran and not a protected veteran")).not.toBe("veteran_not_protected");
  });

  it("a kept 'not a protected veteran' never fills it", () => {
    expect(pick(NOT_PROTECTED, WORKDAY, vet)).toBeNull();
    expect(pick(NOT_PROTECTED, ["I am a protected veteran", "I am a veteran but I am not a protected veteran", "Decline"], vet)).toBeNull();
  });

  it("a list with both 'not a veteran' and 'not a protected veteran': each finds only its own", () => {
    const both = ["I am a protected veteran", "I am not a protected veteran", "I am not a veteran"];
    expect(pick(NOT_PROTECTED, both, vet)).toBe("I am not a protected veteran");
    expect(pick({ answer: "I am not a veteran" }, both, vet)).toBe("I am not a veteran");
    // With only one of them on the list, the other answer is never taken for it.
    expect(pick(NOT_PROTECTED, ["I am a veteran", "I am not a veteran"], vet)).toBeNull();
    // …except the one way that always holds (071 A): not a veteran is not a protected veteran.
    expect(pick({ answer: "I am not a veteran" }, ["I am a protected veteran", "I am not a protected veteran"], vet)).toBe("I am not a protected veteran");
  });
});

describe("B2: a 'not' the meanings don't know is unknown, never the opposite", () => {
  it("veteran", () => {
    expect(veteranMeaning("I am not a U.S. military veteran")).toBe("not_veteran");
    expect(veteranMeaning("Non-protected veteran")).toBe("not_protected");
    expect(veteranMeaning("I have never been a veteran of any kind")).not.toBe("veteran");
    expect(veteranMeaning("No longer a protected veteran")).not.toBe("protected");
    expect(pick({ answer: "I am not a U.S. military veteran" }, ["Yes, I am a veteran", "No, I am not a veteran"], vet)).toBe("No, I am not a veteran");
    expect(pick({ answer: "I have never been in any veteran category" }, ["Yes, I am a veteran", "Prefer not to say"], vet)).toBeNull();
  });

  it("disability", () => {
    for (const a of ["I have never had a disability", "I do not currently have a disability", "I have not had a disability", "Non-disabled"]) {
      expect(disabilityMeaning(a), a).toBe("has_not");
      // Never the Yes; the No only where the mapper is sure it says the same.
      expect([null, CC305[1]], a).toContain(pick({ answer: a }, CC305, dis));
      expect(pick({ answer: a }, [CC305[0], CC305[2]], dis), a).toBeNull();
    }
    expect(pick({ answer: "I have never had a disability" }, CC305, dis)).toBe(CC305[1]);
    expect(pick({ answer: "I am disabled" }, ["Disabled", "Non-disabled"], dis)).toBe("Disabled");
    expect(pick({ answer: CC305[0] }, ["Non-disabled", "Prefer not to say"], dis)).toBeNull();
    // A "not" it can't read: unknown, never "has".
    expect(disabilityMeaning("Not sure whether I have a disability")).toBe("");
    expect(readsAsKind("disability", "Not sure whether I have a disability")).toBe(false);
    expect(readsAsKind("veteran", "I have never been in any veteran category")).toBe(false);
  });
});

describe("S2: a bare Yes / No and a starts-with match, strictly", () => {
  it("a bare No or Yes matches a bare choice or its plain restatement only", () => {
    expect(pick({ answer: "No" }, ["Yes", "No longer employed"])).toBeNull();
    expect(pick({ answer: "No" }, ["Yes", "No preference"])).toBeNull();
    expect(pick({ answer: "No" }, ["Yes", "No, but I will in the future"])).toBeNull();
    expect(pick({ answer: "Yes" }, ["Yes, but I require sponsorship", "No"])).toBeNull();
    expect(pick({ answer: "No" }, ["Yes, I do", "No, I do not"])).toBe("No, I do not");
  });

  it("a longer choice that adds 'in progress', 'some', 'only', 'with', 'but' or 'not' is another answer", () => {
    expect(pick({ answer: "Bachelor's Degree" }, ["Bachelor's Degree in progress", "Master's Degree"])).toBeNull();
    expect(pick({ answer: "High School" }, ["Some High School", "College"])).toBeNull();
    expect(pick({ answer: "Agree" }, ["Agree to disagree", "Neutral"])).toBeNull();
    expect(pick({ answer: "Full-time" }, ["Full-time only", "Part-time"])).toBeNull();
    // No longer wording at all is taken for the answer: only the same label.
    expect(pick({ answer: "Bachelor's" }, ["Bachelor's Degree", "Master's Degree"])).toBeNull();
    expect(pick({ answer: "Bachelor's Degree" }, ["bachelor’s degree", "Master's Degree"])).toBe("bachelor’s degree");
  });
});

describe("B3: sponsorship and work authorization are kept by the very question", () => {
  const VALUES = profileValues({ first_name: "Wren" }, "wren@example.com");
  const field = (question) => ({ question, key: normalizeQuestion(question), kind: "radio", options: [{ label: "Yes" }, { label: "No" }], hints: {} });
  const copy = (answers) => ({ values: VALUES, answers, site: "quillmont.example.com", host: "quillmont.example.com" });
  const NOW = "Do you currently require sponsorship?";
  const FUTURE = "Will you now or in the future require sponsorship?";
  const kept = (q, answer) => ({ question_key: ownQuestionKey(field(q)), question_text: q, answer, options: ["Yes", "No"] });

  it("the key is the question's own", () => {
    expect(ownQuestionKey(field(NOW))).toBe(ownKey(normalizeQuestion(NOW)));
    expect(ownQuestionKey(field("Are you legally authorized to work in the United States?"))).toBe(ownKey("are you legally authorized to work in the united states"));
  });

  it("'currently' is never reused for 'now or in the future', nor the other way", () => {
    expect(resolve(field(FUTURE), copy([kept(NOW, "No")])).values).toBeUndefined();
    expect(resolve(field(NOW), copy([kept(FUTURE, "No")])).values).toBeUndefined();
  });

  it("the same wording on another site still fills", () => {
    expect(resolve(field(NOW), copy([kept(NOW, "No")]))).toMatchObject({ values: ["No"], source: "learned" });
    expect(resolve(field(FUTURE), copy([kept(FUTURE, "Yes")]))).toMatchObject({ values: ["Yes"], source: "learned" });
  });
});

describe("B4: answers are kept without a fill only on a page that is clearly an application", () => {
  it("an applicant system or an apply address: yes; any other form only after a fill there", () => {
    const app = true;
    expect(learnsHere({ app, usedHere: false, url: "https://boards.greenhouse.io/quillmont/jobs/123" })).toBe(true);
    expect(learnsHere({ app, usedHere: false, url: "https://careers.quillmont.example/apply/123" })).toBe(true);
    expect(learnsHere({ app, usedHere: false, url: "https://shop.quillmont.example/contact-us" })).toBe(false);
    expect(learnsHere({ app, usedHere: false, url: "https://shop.quillmont.example/checkout" })).toBe(false);
    expect(learnsHere({ app, usedHere: true, url: "https://shop.quillmont.example/careers/form" })).toBe(true);
    expect(learnsHere({ app: false, usedHere: true, url: "https://boards.greenhouse.io/quillmont/jobs/123" })).toBe(false);
  });
});

describe("S1: a drawn list is the user's only when they pressed that list", () => {
  const build = (touched) => {
    const w = new Window({ url: "https://careers.quillmont.example/apply" });
    const doc = w.document;
    doc.body.innerHTML = `<form><label id="l">Veteran status</label><button id="vet" aria-haspopup="listbox" aria-labelledby="l">Select One</button><button id="next" type="button">Next</button></form>`;
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true, userEdited: () => false, userTouchedSince: (el) => touched(el, doc) });
    s.scan();
    doc.getElementById("vet").textContent = "I am not a protected veteran";
    return s.typedAnswers();
  };

  it("pressed: kept; the site put it there (or only Next was pressed): never", () => {
    expect(build((el, doc) => el === doc.getElementById("vet"))).toMatchObject([{ question_key: "@sensitive_veteran", own: true }]);
    expect(build(() => false)).toEqual([]);
    expect(build((el, doc) => el === doc.getElementById("next"))).toEqual([]);
  });
});

describe("S5: a big batch of answers is sent in pieces", () => {
  const answers = Array.from({ length: 250 }, (_, i) => ({ question_key: `q${i}`, question_text: `Q ${i}?`, answer: "Yes" }));

  it("at most 100 at a time, in order", async () => {
    const sent = [];
    const out = await saveInChunks(answers, async (chunk) => (sent.push(chunk), true));
    expect(sent.map((c) => c.length)).toEqual([100, 100, 50]);
    expect(sent.flat().map((a) => a.question_key)).toEqual(answers.map((a) => a.question_key));
    expect(out).toEqual({ saved: 250, failed: [], refused: [] });
  });

  it("a piece that fails is the only one kept for later", async () => {
    let n = 0;
    const out = await saveInChunks(answers, async () => ++n !== 2);
    expect(out.saved).toBe(150);
    expect(out.failed.map((a) => a.question_key)).toEqual(answers.slice(100, 200).map((a) => a.question_key));
  });
});
