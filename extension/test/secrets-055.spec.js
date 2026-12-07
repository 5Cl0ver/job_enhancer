// Spec 055 row 1: one-time codes, passwords, PINs, security answers, cards and
// SSNs are never filled, offered, learned or sent — one rule
// (src/autofill/classify/secrets.js), checked here on its own and through the
// real fill engine and learning path. Invented people and companies only.
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { secretAnswer, secretField, secretKind, secretText, withoutSecrets } from "../src/autofill/classify/secrets.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { learnKeyFor, resolve } from "../src/autofill/resolve.js";
import { createSession, taughtDecision } from "../src/autofill/session.js";
import { pageAnswers } from "../src/autofill/applyPage.js";
import { sheetable } from "../src/autofill/stepSheet.js";
import { stepReportParts } from "../src/background/stepReport.js";

const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway", phone: "555-010-4477" }, "wren@example.com");
const field = (question, extra = {}) => ({ question, kind: "text", key: normalizeQuestion(question), hints: {}, ...extra });
const OLD = "399723";

// One table, run here and by the app's tests (backend/tests/test_secret_answers_055.py).
const TABLE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "secret-questions.json"), "utf8"));

describe("the words (the shared table)", () => {
  it.each(TABLE.secret.map((x) => [x.q, x.kind]))("%s is a secret (%s)", (q, kind) => {
    expect(secretKind(q)).toBe(kind);
    expect(secretText(q)).toBe(true);
    expect(secretAnswer({ question_key: normalizeQuestion(q), question_text: q })).toBe(true);
  });

  it.each(TABLE.not_secret)("%s is not a secret", (q) => {
    expect(secretKind(q)).toBe("");
    expect(secretText(q)).toBe(false);
    expect(secretAnswer({ question_key: normalizeQuestion(q), question_text: q })).toBe(false);
    expect(secretAnswer({ question_key: `careers.example|${normalizeQuestion(q)}`, question_text: q })).toBe(false);
  });
});

describe("screening questions about the person stay fillable and are kept", () => {
  const SCREENING = TABLE.screening;
  it.each(SCREENING)("%s: a remembered answer fills it; it's never dropped from storage", (q) => {
    const kept = [{ question_key: normalizeQuestion(q), question_text: q, answer: "Yes" }];
    expect(withoutSecrets(kept)).toEqual(kept);
    expect(secretField(field(q))).toBe("");
    expect(resolve(field(q), { values: VALUES, answers: kept })).toMatchObject({ values: ["Yes"], source: "learned" });
    expect(learnKeyFor(field(q), "careers.example")).not.toBeNull();
    expect(sheetable(field(q))).toBe(true);
  });

  it("typed on a page, each is learned like any answer", async () => {
    const w = new Window({ url: "https://careers.example/apply" });
    const doc = w.document;
    doc.body.innerHTML = `<form>${SCREENING.map((q, i) => `<label for="s${i}">${q}</label><input id="s${i}">`).join("")}</form>`;
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true });
    await s.fillKnown({ values: VALUES, answers: [], taught: [] });
    SCREENING.forEach((_, i) => (doc.getElementById(`s${i}`).value = "Yes"));
    expect(s.typedAnswers().map((a) => a.question_text).sort()).toEqual([...SCREENING].sort());
  });
});

describe("the boxes (no words of their own: the HTML says it)", () => {
  it("autocomplete one-time-code, a password box, a name or id, a short box under a code heading", () => {
    expect(secretField(field("Code", { hints: { autocomplete: "one-time-code" } }))).toBe("code");
    expect(secretField(field("", { hints: { type: "password" } }))).toBe("password");
    expect(secretField(field("", { hints: { name: "otp", placeholder: "123456" } }))).toBe("code");
    expect(secretField(field("", { hints: { id: "verificationCode" } }))).toBe("code");
    expect(secretField(field("", { hints: { name: "user_pin" } }))).toBe("private");
    expect(secretField(field("", { hints: { inputMode: "numeric", maxLength: 6, group: "Enter the Verification Code" } }))).toBe("code");
    expect(secretField(field("Code", { hints: { section: "Verify your email" } }))).toBe("");
    expect(secretField(field("Code", { hints: { group: "Enter the verification code" } }))).toBe("code");
  });

  it("an ordinary box beside a code heading, a postal box, a list: not secrets", () => {
    expect(secretField(field("Email", { hints: { group: "Enter the Verification Code", type: "email" } }))).toBe("");
    expect(secretField(field("Zip Code", { hints: { name: "zip", maxLength: 5, inputMode: "numeric" } }))).toBe("");
    expect(secretField(field("PIN code", { hints: { name: "pin_code" } }))).toBe("");
    expect(secretField(field("Do you have a Social Security Number?", { kind: "radio", options: [{ label: "Yes" }, { label: "No" }] }))).toBe("");
  });
});

describe("remembered answers (read back from storage)", () => {
  it("a code kept by an older version is dropped, however it's keyed", () => {
    const kept = [
      { question_key: "verification code", question_text: "Verification Code", answer: OLD },
      { question_key: "careers.example|enter the verification code", question_text: "Enter the Verification Code", answer: OLD },
      { question_key: "one time passcode", answer: OLD },
      { question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Mornings" },
    ];
    expect(kept.filter(secretAnswer).length).toBe(3);
    expect(withoutSecrets(kept).map((a) => a.answer)).toEqual(["Mornings"]);
    expect(withoutSecrets(null)).toEqual([]);
  });
});

describe("the fill engine (resolve)", () => {
  it("a code box is never filled from a remembered answer, exact or near; it says why", () => {
    const answers = [
      { question_key: "verification code", question_text: "Verification Code", answer: OLD },
      { question_key: "enter verification code", question_text: "Enter verification code", answer: OLD },
    ];
    const d = resolve(field("Verification Code"), { values: VALUES, answers, site: "careers.example" });
    expect(d).toMatchObject({ skip: "secret", note: expect.stringMatching(/^A code the site sent you/) });
    expect(d.offer).toBeUndefined();
  });

  it("a code stored under an ordinary-looking question is never typed into a code box", () => {
    const d = resolve(field("Code", { hints: { autocomplete: "one-time-code" } }), { values: VALUES, answers: [{ question_key: "code", answer: OLD }] });
    expect(d.skip).toBe("secret");
  });

  it("an old code is never offered for any near wording elsewhere", () => {
    const d = resolve(field("Enter the code"), { values: VALUES, answers: [{ question_key: "enter the code", question_text: "Enter the code", answer: OLD }] });
    expect(d.values).toBeUndefined();
    expect(d.offer).toBeUndefined();
  });

  it("never a key to learn under, never a taught answer", () => {
    expect(learnKeyFor(field("Verification Code"), "careers.example")).toBeNull();
    expect(learnKeyFor(field("Password"), "careers.example")).toBeNull();
    expect(taughtDecision(field("Verification Code"), { answer: OLD }, { values: VALUES, answers: [] })).toEqual({ skip: "secret" });
  });

  it("everyday answers still fill", () => {
    const d = resolve(field("Which shift do you prefer?"), { values: VALUES, answers: [{ question_key: "which shift do you prefer", answer: "Mornings" }, { question_key: "verification code", answer: OLD }] });
    expect(d).toMatchObject({ values: ["Mornings"], source: "learned" });
  });
});

// The lab page's pop-up, without its script (happy-dom).
function codePage(box) {
  const w = new Window({ url: "https://careers.example/apply" });
  const doc = w.document;
  doc.body.innerHTML = `
    <form id="guest"><h2>Tell us about yourself.</h2>
      <label for="first">First Name</label><input id="first" autocomplete="given-name">
      <label for="last">Last Name</label><input id="last" autocomplete="family-name">
      <label for="email">Email</label><input id="email" type="email" autocomplete="email">
    </form>
    <div role="dialog"><h2>Enter the Verification Code</h2>
      <form id="verify"><p>Verification Code sent to your email address</p>${box}<button type="submit">Verify</button></form>
    </div>`;
  return doc;
}

describe("the learning path (a real session)", () => {
  const BOXES = {
    label: `<label for="vcode">Verification Code</label><input id="vcode" maxlength="6">`,
    autocomplete: `<input id="vcode" aria-label="Code" autocomplete="one-time-code">`,
    name: `<input id="vcode" name="otp" placeholder="123456">`,
  };
  for (const [how, box] of Object.entries(BOXES)) {
    it(`a code the user typed (${how}) is never remembered, never filled, and listed with why`, async () => {
      const doc = codePage(box);
      const sent = [];
      const s = createSession({ doc, send: async (m) => (sent.push(m), { ok: true }), visible: () => true });
      const copy = { values: VALUES, answers: [{ question_key: "verification code", question_text: "Verification Code", answer: OLD }, { question_key: "code", answer: OLD }], taught: [] };
      await s.fillKnown(copy);
      expect(doc.querySelector("#first").value).toBe("Wren");
      expect(doc.querySelector("#vcode").value).toBe("");
      const listed = s.report().need_you.find((n) => n.reason === "secret");
      expect(listed).toBeTruthy();
      expect(listed.saved).toBeUndefined();
      expect(listed.note).toMatch(/^A code the site sent you/);
      // The user types the real code: never an answer to keep.
      doc.querySelector("#vcode").value = "254073";
      expect(s.typedAnswers()).toEqual([]);
      expect(s.rememberable([]).map((a) => a.answer)).not.toContain("254073");
      // The panel's Answer / Fix for it is refused, and nothing is sent.
      expect(await s.fix(listed.id, "254073")).toMatchObject({ ok: false, reason: "secret" });
      expect(sent.filter((m) => m.type === "saveCustomAnswers")).toEqual([]);
      // Never read out to the app or Claude either.
      const rows = pageAnswers(s.scan(), (f) => f.el.value);
      expect(rows.map((r) => r.a)).not.toContain("254073");
    });
  }
});

describe("Apply with Claude's sheets and reports use the same rule", () => {
  it("a code box is never on the step sheet or in a step report", () => {
    expect(sheetable(field("Verification Code"))).toBe(false);
    expect(sheetable(field("", { hints: { autocomplete: "one-time-code" } }))).toBe(false);
    expect(sheetable(field("Which shift do you prefer?"))).toBe(true);
    const parts = stepReportParts({ url: "https://careers.example/apply", frames: [{ frameId: 0, boxes: [{ q: "Enter the Verification Code", a: OLD }, { q: "First Name", a: "Wren" }] }] });
    expect(JSON.stringify(parts)).not.toContain(OLD);
  });
});
