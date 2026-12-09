// Spec 060 (PR A): every answer the user gives on an application is kept —
// with the list it was chosen from — and fills every later application that
// asks it, mapped to that site's own choices. Self-identification, work
// authorization, sponsorship and health answers are kept only when the user
// chose them themselves, and never inferred. Invented people only.
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { isOwnKey, isUsersOwn, normalizeQuestion, ownKey } from "../src/autofill/classify/answers.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { learnedFor, resolve } from "../src/autofill/resolve.js";
import { createSession, ownQuestionKey } from "../src/autofill/session.js";

const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway", phone: "555-010-4477" }, "wren@example.com");
const field = (question, options, extra = {}) => ({
  question,
  key: normalizeQuestion(question),
  kind: "select",
  options: options.map((label) => ({ label })),
  hints: {},
  ...extra,
});
const copy = (answers, values = VALUES) => ({ values, answers, site: "quillmont.example.com", host: "quillmont.example.com" });

// Site A's veteran list, and the answer the user chose there.
const A_LIST = ["I identify as one or more of the classifications of protected veteran listed above", "I am not a protected veteran", "I do not wish to self-identify"];
const VETERAN = { question_key: "@sensitive_veteran", question_text: "Veteran status", answer: "I am not a protected veteran", options: A_LIST, widget: "select" };

describe("an answer given once fills the next site, mapped to its own choices", () => {
  it("veteran status answered on site A fills site B's differently worded choice", () => {
    const b = field("Are you a protected veteran?", ["Please select", "Yes, I am a protected veteran", "No, I am not a protected veteran", "I choose not to disclose"]);
    expect(resolve(b, copy([VETERAN]))).toMatchObject({ values: ["No, I am not a protected veteran"], source: "learned", learnKey: "@sensitive_veteran", sensitive: true });
    // A plain Yes / No list under the same question.
    expect(resolve(field("Are you a protected veteran?", ["Yes", "No"], { kind: "radio" }), copy([VETERAN]))).toMatchObject({ values: ["No"] });
    // With nothing kept it is the user's, as always.
    expect(resolve(b, copy([]))).toMatchObject({ skip: "sensitive" });
  });

  it("no choice means the same: left for the user, saying why", () => {
    const b = field("Veteran status", ["I am a veteran", "I am not a veteran", "Prefer not to say"]);
    const d = resolve(b, copy([VETERAN]));
    expect(d).toMatchObject({ skip: "no_option_match" });
    expect(d.note).toBe("None of the choices matched your saved answer “I am not a protected veteran”.");
  });

  it("a list drawn only when opened is picked by meaning once it shows", () => {
    const d = resolve(field("Veteran status", [], { kind: "combobox" }), copy([VETERAN]));
    expect(d).toMatchObject({ source: "learned", sensitive: true });
    expect(d.pick([{ label: "Not a protected veteran" }, { label: "Protected veteran" }])).toBe(0);
    expect(d.pick([{ label: "I am a veteran" }, { label: "I am not a veteran" }])).toBe(-1);
  });

  it("gender, race and Hispanic or Latino the same way", () => {
    const kept = [
      { question_key: "@sensitive_gender", question_text: "Gender", answer: "Male", options: ["Male", "Female", "Decline to self-identify"] },
      { question_key: "@sensitive_race", question_text: "Race", answer: "White", options: ["White", "Asian"] },
      { question_key: "@sensitive_hispanic", question_text: "Are you Hispanic or Latino?", answer: "No", options: ["Yes", "No"] },
    ];
    expect(resolve(field("What is your gender?", ["Woman", "Man", "Non-binary"]), copy(kept))).toMatchObject({ values: ["Man"] });
    expect(resolve(field("Race", ["Asian (Not Hispanic or Latino)", "White (Not Hispanic or Latino)"]), copy(kept))).toMatchObject({ values: ["White (Not Hispanic or Latino)"] });
    expect(resolve(field("Hispanic or Latino?", ["Hispanic or Latino", "Not Hispanic or Latino"]), copy(kept))).toMatchObject({ values: ["Not Hispanic or Latino"] });
  });
});

describe("only the user's own answer, never an inferred one", () => {
  it("an answer Claude or an AI gave is never used for a self-identification question", () => {
    const b = field("Veteran status", A_LIST);
    for (const source of ["claude", "ai"]) expect(resolve(b, copy([{ ...VETERAN, source }]))).toMatchObject({ skip: "sensitive" });
    expect(isUsersOwn({ source: null })).toBe(true);
    expect(isUsersOwn({ source: "claude" })).toBe(false);
  });

  it("the profile's own sensitive answers (turned on in the app) still come first", () => {
    const values = profileValues({ sensitive_answers: { veteran: { on: true, choices: ["Decline to answer"] } } }, "wren@example.com");
    expect(resolve(field("Veteran status", A_LIST), copy([VETERAN], values))).toMatchObject({ values: ["I do not wish to self-identify"], source: "profile" });
  });

  it("never a box you type in, a tick, a 'select all' list or a text-message opt-in", () => {
    const answers = [VETERAN, { question_key: "@sensitive_sms_consent", question_text: "Text me updates", answer: "Yes" }];
    expect(resolve(field("Veteran status", [], { kind: "text" }), copy(answers)).skip).toBe("sensitive");
    expect(resolve(field("Veteran status", A_LIST, { kind: "checkbox_list" }), copy(answers)).skip).toBe("sensitive");
    expect(resolve(field("May we text you updates about your application?", ["Yes", "No"], { kind: "radio" }), copy(answers)).values).toBeUndefined();
  });

  it("a question that only mentions the topic is never the user's status, either way", () => {
    // Never answered from the kept status…
    for (const q of ["Are you a military spouse?", "Are you the dependent of a veteran?", "Branch of military service"])
      expect(resolve(field(q, ["Yes", "No"], { kind: "radio" }), copy([VETERAN])).values, q).toBeUndefined();
    const disability = { question_key: "@sensitive_disability", question_text: "Disability status", answer: "No, I do not have a disability", options: [] };
    expect(resolve(field("Do you require an accommodation for a disability?", ["Yes", "No"], { kind: "radio" }), copy([disability])).values).toBeUndefined();
    // …and never kept as one.
    for (const q of ["Are you a military spouse?", "Branch of military service", "Do you require an accommodation for a disability?"])
      expect(ownQuestionKey(field(q, ["Yes", "No"], { kind: "radio" })), q).toBeNull();
    expect(ownQuestionKey(field("Veteran status", ["Yes", "No"], { kind: "radio" }))).toBe("@sensitive_veteran");
    expect(ownQuestionKey(field("Do you have a disability?", ["Yes", "No"], { kind: "radio" }))).toBe("@sensitive_disability");
    // A form's own long notice says "accommodation" or "discharge" and still asks for the status.
    const notice = "Voluntary Self-Identification of Disability. We are required to ask applicants whether they have a disability, and to provide reasonable accommodation to those who need one. Please check one of the boxes below:";
    const CC305 = ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"];
    expect(ownQuestionKey(field(notice, CC305, { kind: "radio" }))).toBe("@sensitive_disability");
    expect(resolve(field(notice, CC305, { kind: "radio" }), copy([{ ...disability, answer: CC305[1], options: CC305 }]))).toMatchObject({ values: [CC305[1]] });
  });

  it("health: the user's own answer to the very same question, never another wording", () => {
    const q = "Do you have any medical conditions we should know about?";
    const mine = { question_key: ownKey(normalizeQuestion(q)), question_text: q, answer: "No", options: ["Yes", "No"] };
    expect(isOwnKey(mine.question_key)).toBe(true);
    expect(resolve(field(q, ["Yes", "No"], { kind: "radio" }), copy([mine]))).toMatchObject({ values: ["No"], source: "learned" });
    // Another wording of a health question: nothing, not even offered.
    const other = field("Do you have a medical condition that we should be aware of?", ["Yes", "No"], { kind: "radio" });
    expect(learnedFor(other, copy([mine]))).toBeNull();
    expect(resolve(other, copy([mine])).values).toBeUndefined();
    expect(resolve(other, copy([mine])).offer).toBeUndefined();
    // Claude's answer to it: never.
    expect(resolve(field(q, ["Yes", "No"], { kind: "radio" }), copy([{ ...mine, source: "claude" }])).values).toBeUndefined();
    // A plain-key answer (kept before 060, or by any other path) still never fills a health question.
    expect(resolve(field(q, ["Yes", "No"], { kind: "radio" }), copy([{ question_key: normalizeQuestion(q), question_text: q, answer: "No" }])).values).toBeUndefined();
  });

  it("a kept Yes is never 'Yes, with accommodation'", () => {
    const q = "Are you able to perform the duties of this job, and do you need any accommodation?";
    const mine = { question_key: ownKey(normalizeQuestion(q)), question_text: q, answer: "Yes", options: ["Yes", "No"] };
    const d = resolve(field(q, ["Yes, with accommodation", "Yes, without accommodation", "No"], { kind: "radio" }), copy([mine]));
    expect(d.values).toBeUndefined();
  });

  it("sponsorship and work authorization: the profile's fact wins; with none, the user's own answer to that very question, by the one plain choice that says it", () => {
    const q = "Will you now or in the future require sponsorship for employment visa status?";
    const key = ownKey(normalizeQuestion(q));
    expect(ownQuestionKey(field(q, ["Yes", "No"], { kind: "radio" }))).toBe(key);
    const mine = { question_key: key, question_text: q, answer: "No", options: ["Yes", "No"] };
    const box = field(q, ["Yes", "No"], { kind: "radio" });
    expect(resolve(box, copy([mine]))).toMatchObject({ values: ["No"], source: "learned" });
    // The same question with other choices: a No only restated is it; a No that says more is the user's.
    expect(resolve(field(q, ["Yes, I will", "No, I will not"], { kind: "radio" }), copy([mine]))).toMatchObject({ values: ["No, I will not"], source: "learned" });
    for (const list of [["Yes", "No, I will in the future"], ["Yes", "No (not now, but I will in the future)"], ["Yes", "No, I am a citizen", "No, I hold a green card"]])
      expect(resolve(field(q, list, { kind: "radio" }), copy([mine])), list.join(" | ")).toMatchObject({ skip: "no_option_match" });
    // The profile's fact always wins over what a box once held.
    const needs = profileValues({ requires_sponsorship: true, country: "United States" }, "wren@example.com");
    expect(resolve(box, copy([mine], needs))).toMatchObject({ values: ["Yes"], source: "profile" });
    // Another wording, or the question the other way round, is another question.
    expect(resolve(field("Do you require visa sponsorship?", ["Yes", "No"], { kind: "radio" }), copy([mine])).values).toBeUndefined();
    expect(resolve(field("Are you able to work without sponsorship?", ["Yes", "No"], { kind: "radio" }), copy([mine])).values).toBeUndefined();
    // Claude's answer is never used for it.
    expect(resolve(box, copy([{ ...mine, source: "claude" }])).values).toBeUndefined();
  });

  it("an answer kept for the kind of box (before 060) never fills a legal question: only the profile or that very question's own answer", () => {
    const us = "Are you legally authorized to work in the United States?";
    for (const source of [undefined, "you", "claude"]) {
      const kind = { question_key: "@authorized_to_work", question_text: us, answer: "Yes", options: ["Yes", "No"], source };
      expect(resolve(field(us, ["Yes", "No"], { kind: "radio" }), copy([kind])).values).toBeUndefined();
      const sponsor = { question_key: "@requires_sponsorship", question_text: "Do you currently require sponsorship?", answer: "No", options: ["Yes", "No"], source };
      expect(resolve(field("Will you now or in the future require sponsorship for employment visa status?", ["Yes", "No"], { kind: "radio" }), copy([sponsor])).values).toBeUndefined();
    }
    // The profile's fact still fills it.
    const allowed = profileValues({ authorized_to_work: true, country: "United States" }, "wren@example.com");
    expect(resolve(field(us, ["Yes", "No"], { kind: "radio" }), copy([], allowed))).toMatchObject({ values: ["Yes"], source: "profile" });
    // The user's own Yes to that very question never becomes "Yes, with sponsorship".
    const mine = { question_key: ownKey(normalizeQuestion(us)), question_text: us, answer: "Yes", options: ["Yes", "No"] };
    expect(resolve(field(us, ["Yes", "No"], { kind: "radio" }), copy([mine]))).toMatchObject({ values: ["Yes"], source: "learned" });
    for (const list of [["Yes, with sponsorship", "No"], ["Yes, I will require sponsorship", "No"], ["Yes (requires sponsorship)", "No"]])
      expect(resolve(field(us, list, { kind: "radio" }), copy([mine])), list[0]).toMatchObject({ skip: "no_option_match" });
  });

  it("any other legal fact: the user's own answer to that very question only", () => {
    const q = "Have you ever been convicted of a felony?";
    const mine = { question_key: ownKey(normalizeQuestion(q)), question_text: q, answer: "No", options: ["Yes", "No"] };
    expect(ownQuestionKey(field(q, ["Yes", "No"], { kind: "radio" }))).toBe(mine.question_key);
    expect(resolve(field(q, ["Yes", "No"], { kind: "radio" }), copy([mine]))).toMatchObject({ values: ["No"], source: "learned" });
    expect(resolve(field("Have you been convicted of a crime in the last 7 years?", ["Yes", "No"], { kind: "radio" }), copy([mine])).values).toBeUndefined();
  });

  it("any other kept answer in a list: its one matching choice, else left saying why (never a near guess)", () => {
    const q = "Which shift do you prefer?";
    const kept = { question_key: normalizeQuestion(q), question_text: q, answer: "Morning", options: ["Morning", "Evening"] };
    expect(resolve(field(q, ["EVENING", "MORNING"]), copy([kept]))).toMatchObject({ values: ["MORNING"], learnKey: kept.question_key });
    // Another wording of a choice is never guessed at.
    expect(resolve(field(q, ["Morning (6am-2pm)", "Evening (2pm-10pm)"]), copy([kept]))).toMatchObject({ skip: "no_option_match" });
    expect(resolve(field(q, ["Morning weekdays", "Morning weekends"]), copy([kept]))).toMatchObject({ skip: "no_option_match" });
    // "> 5 years" is never "< 5 years"; a list's hidden values never decide.
    const yrs = "How long have you used forklifts?";
    const over = { question_key: normalizeQuestion(yrs), question_text: yrs, answer: "> 5 years", options: ["< 5 years", "> 5 years"] };
    expect(resolve(field(yrs, ["< 5 years", "> 5 years"]), copy([over]))).toMatchObject({ values: ["> 5 years"] });
    const count = { question_key: normalizeQuestion(yrs), question_text: yrs, answer: "3", options: ["1", "2", "3"] };
    expect(resolve({ ...field(yrs, []), options: [{ label: "0-1", value: "1" }, { label: "5-10", value: "3" }] }, copy([count]))).toMatchObject({ skip: "no_option_match" });
  });
});

// ---- On a page: capture as the user moves on, and the fill -------------------

const page = (html, url = "https://careers.quillmont.example/apply") => {
  const w = new Window({ url });
  w.document.body.innerHTML = `<form>${html}</form>`;
  return w.document;
};
// (A list's "Select..." line holds no value, as on real sites.)
const select = (id, label, options) => `<label for="${id}">${label}</label><select id="${id}">${options.map((o) => (/^(select|please select)/i.test(o) ? `<option value="">${o}</option>` : `<option>${o}</option>`)).join("")}</select>`;
const choose = (doc, id, text) => {
  const el = doc.getElementById(id);
  el.value = [...el.options].find((o) => o.textContent === text).value;
};
const A_PAGE =
  `<label for="fn">First name</label><input id="fn"><label for="em">Email</label><input id="em" type="email">` +
  select("vet", "Veteran status", ["Select...", ...A_LIST]) +
  select("med", "Do you have any medical conditions we should know about?", ["Select...", "Yes", "No"]) +
  select("shift", "Which shift do you prefer?", ["Select...", "Morning", "Evening"]) +
  `<label for="pw">Verification code</label><input id="pw">`;

describe("capture: every answered question, on a page Job Catcher never filled", () => {
  it("the user's own choices are kept with the list they were chosen from", () => {
    const doc = page(A_PAGE);
    const edited = new Set();
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true, userEdited: (el) => edited.has(el) });
    s.scan(); // the page as it first showed (no fill pressed, ever)
    for (const [id, text] of [["vet", "I am not a protected veteran"], ["med", "No"], ["shift", "Morning"]]) {
      choose(doc, id, text);
      edited.add(doc.getElementById(id));
    }
    doc.getElementById("pw").value = "399723";
    edited.add(doc.getElementById("pw"));
    const got = s.typedAnswers();
    const by = Object.fromEntries(got.map((a) => [a.question_key, a]));
    expect(by["@sensitive_veteran"]).toEqual({ question_key: "@sensitive_veteran", question_text: "Veteran status", answer: "I am not a protected veteran", own: true, options: A_LIST, widget: "select" });
    expect(by[ownKey("do you have any medical conditions we should know about")]).toMatchObject({ answer: "No", own: true, options: ["Yes", "No"], widget: "select" });
    expect(by["which shift do you prefer"]).toMatchObject({ answer: "Morning", options: ["Morning", "Evening"], widget: "select" });
    // Never a code, and nothing from the boxes left empty.
    expect(got).toHaveLength(3);
    // "Remember what I typed" lists the everyday one only.
    expect(s.rememberable().map((a) => a.question_key)).toEqual(["which shift do you prefer"]);
  });

  it("a page's own default (no choice by the user) is never taken for theirs", () => {
    const doc = page(select("vet", "Veteran status", A_LIST) + select("med", "Do you have any medical conditions we should know about?", ["No", "Yes"]));
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true, userEdited: () => false });
    expect(s.typedAnswers()).toEqual([]);
  });

  it("a drawn list (no change event to trust): kept only when it changed after the user pressed it", () => {
    const html = (shown) => `<label id="l">Veteran status</label><button id="vet" aria-haspopup="listbox" aria-labelledby="l">${shown}</button>`;
    const build = (acted) => {
      const doc = page(html("Select One"));
      const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true, userEdited: () => false, userTouchedSince: () => acted });
      s.scan();
      doc.getElementById("vet").textContent = "I am not a protected veteran";
      return s.typedAnswers();
    };
    expect(ownQuestionKey({ question: "Veteran status", key: "veteran status", kind: "combobox", options: [], hints: {} })).toBe("@sensitive_veteran");
    expect(build(true)).toMatchObject([{ question_key: "@sensitive_veteran", answer: "I am not a protected veteran", own: true }]);
    expect(build(false)).toEqual([]); // the page set it itself
  });
});

describe("the fill on the next site", () => {
  const B_PAGE = select("vet2", "Veteran status", ["Please select", "Protected veteran", "Not a protected veteran", "Prefer not to say"]) + select("shift2", "Which shift do you prefer?", ["Select...", "EVENING", "MORNING"]) + select("yrs2", "How long have you used forklifts?", ["Select...", "< 5 years", "> 5 years"]);
  const SHIFT = { question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Morning", options: ["Morning", "Evening"] };

  it("fills the matching choices, counts the kept answers as used, and sees them again when left as they are", async () => {
    const doc = page(B_PAGE, "https://jobs.harborlane.example/apply/7");
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true, userEdited: () => false });
    const OVER = { question_key: "how long have you used forklifts", question_text: "How long have you used forklifts?", answer: "> 5 years", options: ["< 5 years", "> 5 years"] };
    await s.fillKnown({ values: VALUES, answers: [VETERAN, SHIFT, OVER], taught: [] });
    expect(doc.getElementById("vet2").selectedOptions[0].textContent).toBe("Not a protected veteran");
    expect(doc.getElementById("shift2").selectedOptions[0].textContent).toBe("MORNING");
    // The writer picks the very label: "> 5 years", never the "< 5 years" above it.
    expect(doc.getElementById("yrs2").selectedOptions[0].textContent).toBe("> 5 years");
    expect(s.usedAnswers().sort()).toEqual(["@sensitive_veteran", "how long have you used forklifts", "which shift do you prefer"]);
    // Left as Job Catcher filled them: seen again (never a new answer, never anyone else's).
    expect(s.typedAnswers()).toEqual([
      { confirm: "@sensitive_veteran", question_text: "Veteran status" },
      { confirm: "which shift do you prefer", question_text: "Which shift do you prefer?" },
      { confirm: "how long have you used forklifts", question_text: "How long have you used forklifts?" },
    ]);
  });

  it("no choice matches: under Needs you with the reason, the answer and the choices it saw", async () => {
    const doc = page(select("vet3", "Veteran status", ["Please select", "I am a veteran", "I am not a veteran"]), "https://jobs.harborlane.example/apply/8");
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true, userEdited: () => false });
    await s.fillKnown({ values: VALUES, answers: [VETERAN], taught: [] });
    expect(doc.getElementById("vet3").selectedIndex).toBe(0);
    const need = s.report().need_you;
    expect(need).toHaveLength(1);
    expect(need[0]).toMatchObject({ reason: "no_option_match", only_you: true, note: "None of the choices matched your saved answer “I am not a protected veteran”.", options: ["Please select", "I am a veteran", "I am not a veteran"] });
    expect(s.usedAnswers()).toEqual([]);
  });

  it("what Job Catcher filled from Claude's answer and the user left alone never becomes the user's own", async () => {
    const q = "Which shift do you prefer?";
    const doc = page(select("shift4", q, ["Select...", "Morning", "Evening"]) + select("vet4", "Veteran status", ["Select...", ...A_LIST]), "https://jobs.harborlane.example/apply/9");
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true, userEdited: () => false });
    await s.fillKnown({ values: VALUES, answers: [{ ...SHIFT, source: "claude" }, { ...VETERAN, source: "claude" }], taught: [] });
    expect(doc.getElementById("vet4").selectedIndex).toBe(0); // Claude's self-ID answer is never filled
    expect(doc.getElementById("shift4").selectedOptions[0].textContent).toBe("Morning");
    // Only "seen again" for the everyday one: no answer of the user's own is made from it.
    expect(s.typedAnswers()).toEqual([{ confirm: SHIFT.question_key, question_text: q }]);
  });
});
