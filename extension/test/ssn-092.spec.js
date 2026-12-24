// Spec 092: a Social Security number is never learned, kept, filled, shown,
// sent to the app, put in a saved page or handed to the AI, whatever its box
// is called. The incident: a box labelled "Identification Number", a value
// typed as ###-##-####. Only made-up numbers (123-45-6789, 900-12-4471).
// The cases are the app's too (backend/tests/data/ssn_cases.json).
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { REMOVED, SSN_SHAPE, hasSsnShape, idBoxWords, idNumberWords, isSsnValue, scrubDeep, scrubSsn, strongIdWords } from "../src/autofill/classify/ssn.js";
import { secretAnswer, secretField, secretKind, secretText, secretValue, withoutSecrets } from "../src/autofill/classify/secrets.js";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";
import { createSession, keptAnswers } from "../src/autofill/session.js";
import { scrub, snapshotHtml } from "../src/autofill/recording.js";
import { refusedTopic } from "../src/background/aiAnswer.js";
import { guardFetch, purgeStorage, purgeValue, scrubBody } from "../src/background/ssnNet.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CASES = JSON.parse(readFileSync(join(HERE, "..", "..", "backend", "tests", "data", "ssn_cases.json"), "utf8"));
const PY = readFileSync(join(HERE, "..", "..", "backend", "app", "services", "ssn_guard.py"), "utf8");

const FAKE = "123-45-6789";
const FAKE2 = "900-12-4471";
const PHONE = "503-555-0199";
const ZIP4 = "97201-1234";
const SITE = "careers.example";
const ORDINARY = "Do you have experience with password resets?";
const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway", phone: "555-010-4477" }, "wren@example.com");
const field = (question, extra = {}) => ({ question, kind: "text", key: normalizeQuestion(question), hints: {}, ...extra });
const has = (v, ...n) => (n.length ? n : [FAKE, FAKE2, "123456789"]).some((x) => JSON.stringify(v ?? "").includes(x));

describe("the rule (the cases shared with the app)", () => {
  it.each(CASES.shape_yes)("%j is one, whatever the box said", (v) => {
    expect(hasSsnShape(v)).toBe(true);
    expect(isSsnValue(v, "Favourite number")).toBe(true);
    expect(scrubSsn(v)).not.toBe(v);
    expect(hasSsnShape(scrubSsn(v))).toBe(false);
  });
  it.each(CASES.shape_no)("%j is never one (a phone, a ZIP+4, a date, pay)", (v) => {
    expect(hasSsnShape(v)).toBe(false);
    expect(isSsnValue(v, "Phone")).toBe(false);
    expect(scrubSsn(v)).toBe(v);
  });
  it.each(CASES.masked_yes)("%s (masked) counts", (v) => expect(isSsnValue(v)).toBe(true));
  it.each(CASES.named_nine_yes)("%s: nine digits beside its name", (v) => {
    expect(isSsnValue(v, "Anything else we should know?")).toBe(true);
    expect(has(scrubSsn(v), "123456789", "900124471")).toBe(false);
  });
  it.each(CASES.named_nine_no)("%s: nine digits of something else", (v) => {
    expect(isSsnValue(v, "Anything else we should know?")).toBe(false);
    expect(scrubSsn(v)).toBe(v);
  });
  it.each(CASES.nine_with_words)("%s under %j: %s", (v, words, want) => expect(isSsnValue(v, words)).toBe(want));
  it.each(CASES.strong_yes)("%s names it outright", (w) => {
    expect(strongIdWords(w)).toBe(true);
    expect(secretKind(w)).toBe("private");
  });
  it.each(CASES.id_number_yes)("%s makes the box private", (w) => {
    expect(idNumberWords(w) || strongIdWords(w)).toBe(true);
    expect(secretText(w)).toBe(true);
    expect(secretField(field(w))).toBe("private");
  });
  it.each(CASES.words_no)("%s stays an ordinary question", (w) => {
    expect(strongIdWords(w)).toBe(false);
    expect(idNumberWords(w)).toBe(false);
    expect(secretText(w)).toBe(false);
    expect(secretAnswer({ question_key: normalizeQuestion(w), question_text: w, answer: "Yes" })).toBe(false);
  });
  it.each(CASES.scrub)("%j is scrubbed to %j", (text, want) => expect(scrubSsn(text)).toBe(want));

  it("names like id_zip are not an ID box", () => {
    expect(isSsnValue("612 345 678", "id_zip")).toBe(false);
    expect(isSsnValue("612 345 678", "voluntary self-identification")).toBe(false);
    expect(idBoxWords("nationalId")).toBe(true);
  });

  it("is the app's pattern, character for character", () => {
    // The Python source builds SSN_SHAPE from the same pieces; the built
    // pattern is checked against the same cases on both sides, and here the
    // pieces themselves are compared.
    for (const piece of [String.raw`(?<![0-9])(?<![0-9][-./_])(?<![+])`, String.raw`(?![0-9])(?![-./_][0-9])`, String.raw`[-./_\u00b7\u00ad\u2010-\u2015\u2212]`, String.raw`[ \t\r\n\u00a0]`]) {
      expect(PY.includes(piece)).toBe(true);
      expect(SSN_SHAPE.includes(piece)).toBe(true);
    }
  });

  it("scrubDeep walks everything and leaves the rest as it was", () => {
    expect(scrubDeep({ a: [`x ${FAKE}`, { b: "900.12.4471" }], c: 5 })).toEqual({ a: [`x ${REMOVED}`, { b: REMOVED }], c: 5 });
    const same = { phone: PHONE, zip: ZIP4 };
    expect(scrubDeep(same)).toBe(same);
  });
});

describe("the incident: a box called Identification Number, a value typed as ###-##-####", () => {
  const LABELS = ["Identification Number", "Favourite number", "Anything else?"];

  it.each(LABELS)("typed under %j: never learned", async (label) => {
    const w = new Window({ url: `https://${SITE}/apply` });
    const doc = w.document;
    doc.body.innerHTML = `<form><label for="a">${label}</label><input id="a"><label for="b">${ORDINARY}</label><input id="b"></form>`;
    const sent = [];
    const s = createSession({ doc, send: async (m) => (sent.push(m), { ok: true }), visible: () => true });
    await s.fillKnown({ values: VALUES, answers: [], taught: [] });
    doc.getElementById("a").value = FAKE;
    doc.getElementById("b").value = "Yes";
    const typed = s.typedAnswers();
    expect(has(typed)).toBe(false);
    expect(typed.map((a) => a.answer)).toEqual(["Yes"]);
    expect(has(sent)).toBe(false);
  });

  it.each(LABELS)("the box that holds one is a private box (%j): not shown, not sent to the AI", (label) => {
    const w = new Window();
    const el = w.document.createElement("input");
    el.value = FAKE2;
    expect(secretField({ ...field(label), el })).toBe("private");
    el.value = PHONE;
    expect(secretField({ ...field("Emergency contact phone"), el })).toBe("");
  });

  it("is never kept as an answer, by any wording", () => {
    for (const label of LABELS) {
      for (const v of [FAKE, "900 12 4471", "900.12.4471"]) {
        expect(keptAnswers(field(label), v, SITE)).toEqual([]);
        expect(secretValue(v, label)).toBe(true);
      }
    }
    expect(keptAnswers(field(ORDINARY), "Yes", SITE).length).toBeGreaterThan(0);
  });

  it("one an older version kept is never filled, offered or sent", () => {
    const q = "Identification Number";
    const bad = { question_key: normalizeQuestion("Lucky number"), question_text: "Lucky number", answer: FAKE };
    const ok = { question_key: normalizeQuestion("Emergency contact phone"), question_text: "Emergency contact phone", answer: PHONE };
    expect(withoutSecrets([bad, ok])).toEqual([ok]);
    expect(resolve(field("Lucky number"), { values: VALUES, answers: [bad, ok] })?.values?.includes(FAKE) ?? false).toBe(false);
    expect(secretAnswer({ question_key: normalizeQuestion(q), question_text: q, answer: "anything" })).toBe(true);
    expect(secretAnswer({ question_key: "custom", question_text: "National ID", answer: "123456789" })).toBe(true);
    expect(secretAnswer({ question_key: "zip", question_text: "ZIP code", answer: ZIP4 })).toBe(false);
  });

  it("Use AI refuses the box", () => {
    expect(refusedTopic("Identification Number")).toBeTruthy();
    expect(refusedTopic("Last 4 of your social")).toBeTruthy();
    expect(refusedTopic(`Confirm ${FAKE}`)).toBeTruthy();
  });
});

describe("a page saved for testing never holds one", () => {
  it("the box's value and a textarea's text are replaced as the page is read", () => {
    const w = new Window({ url: `https://${SITE}/apply` });
    const doc = w.document;
    doc.body.innerHTML = `<form><label for="a">Favourite number</label><input id="a"><textarea id="t"></textarea><input id="p"></form>`;
    doc.getElementById("a").value = FAKE;
    doc.getElementById("t").value = `note ${FAKE2}`;
    doc.getElementById("p").value = PHONE;
    const html = snapshotHtml(doc);
    expect(has(html)).toBe(false);
    expect(html).toContain(PHONE);
  });

  it("and again before anything leaves, whoever it belongs to", () => {
    const raw = { kind: "job_catcher_recording", frames: [{ html: `<p>${FAKE}</p><p>${PHONE}</p>`, boxes: [{ label: "ID", value: FAKE2 }] }] };
    const { recording } = scrub(raw, []);
    expect(has(recording)).toBe(false);
    expect(JSON.stringify(recording)).toContain("<p>[PHONE]</p>"); // the rest of the scrub is as it was
  });
});

describe("the nets under every path", () => {
  it("every body sent to the app is scrubbed; the sign-in and other bodies are untouched", async () => {
    const calls = [];
    const scope = { fetch: async (url, init) => (calls.push([url, init]), { ok: true }) };
    guardFetch(scope, "https://api.example");
    guardFetch(scope, "https://api.example"); // once only
    const body = JSON.stringify({ answers: [{ question_text: "Lucky number", answer: FAKE }], note: `it is ${FAKE2}`, phone: PHONE });
    await scope.fetch("https://api.example/v1/users/me/custom-answers", { method: "PUT", body });
    await scope.fetch("https://auth.example/token", { method: "POST", body });
    await scope.fetch("https://api.example/v1/health");
    expect(has(calls[0][1].body)).toBe(false);
    expect(calls[0][1].body).toContain(PHONE);
    expect(calls[1][1].body).toBe(body);
    expect(calls).toHaveLength(3);
    const clean = JSON.stringify({ phone: PHONE, zip: ZIP4 });
    expect(scrubBody(clean)).toBe(clean);
  });

  it("at start, Job Catcher's own storage loses any it held, and nothing else", async () => {
    const store = {
      je_autofill: {
        answers: [
          { question_key: "identification number", question_text: "Identification Number", answer: FAKE },
          { question_key: "phone2", question_text: "Other phone", answer: PHONE },
        ],
        taught: [
          { site: SITE, fingerprint: { label: "Lucky number" }, answer: FAKE2 },
          { site: SITE, fingerprint: { label: "zip code", id: "id_zip" }, answer: ZIP4 },
        ],
        profile: { phone: PHONE, postal_code: ZIP4 },
      },
      je_answer_queue: [{ question_key: "q", question_text: "National ID", answer: "123456789" }],
      je_review: { lines: [`typed ${FAKE} in a box`, "pressed Next"] },
      je_site_answers: { "lucky number": FAKE, "zip code": ZIP4 },
      je_plain: FAKE,
      je_token: FAKE, // sign-in state is never read as an answer
      je_other: { n: 3, list: ["a", "b"] },
    };
    const area = {
      get: async () => JSON.parse(JSON.stringify(store)),
      set: async (o) => Object.assign(store, o),
      remove: async (keys) => keys.forEach((k) => delete store[k]),
    };
    expect(await purgeStorage(area)).toBe(5);
    const { je_token, ...rest } = store;
    expect(has(rest)).toBe(false);
    expect(je_token).toBe(FAKE);
    expect(store.je_autofill.answers).toEqual([{ question_key: "phone2", question_text: "Other phone", answer: PHONE }]);
    expect(store.je_autofill.taught).toEqual([{ site: SITE, fingerprint: { label: "zip code", id: "id_zip" }, answer: ZIP4 }]);
    expect(store.je_autofill.profile).toEqual({ phone: PHONE, postal_code: ZIP4 });
    expect(store.je_answer_queue).toEqual([]);
    expect(store.je_review.lines).toEqual([`typed ${REMOVED} in a box`, "pressed Next"]);
    expect(store.je_site_answers).toEqual({ "zip code": ZIP4 });
    expect("je_plain" in store).toBe(false);
    expect(store.je_other).toEqual({ n: 3, list: ["a", "b"] });
    expect(await purgeStorage(area)).toBe(0); // a second run finds nothing
  });

  it("an ordinary stored value comes back the very same object", () => {
    const v = { answers: [{ question_text: "Phone", answer: PHONE }], zip: ZIP4, when: "12/24/2026" };
    expect(purgeValue(v)).toEqual({ value: v, changed: false });
  });
});
