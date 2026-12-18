// @vitest-environment happy-dom
// 080 B "panel truth": the rules behind the panel fixes from the 0.79.0
// tester's run (Grok, 2026-12-12). Each is shown on the tester's REAL saved
// pages when present (test/real-private/, git-ignored: skipped in CI), and
// on a small invented copy of the same markup. Invented applicant only.
import { describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hasValue } from "../src/autofill/widgets.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { resolve } from "../src/autofill/resolve.js";
import { inWorkdaySection } from "../src/autofill/sections/index.js";
import { HEARD_NOTE } from "../src/autofill/classify/precedence.js";
import { isSignIn } from "../src/tabJob.js";

const PRIVATE = join(dirname(fileURLToPath(import.meta.url)), "real-private");
const recording = (prefix) => {
  if (!existsSync(PRIVATE)) return null;
  const f = readdirSync(PRIVATE).find((n) => n.startsWith(prefix) && n.endsWith(".json"));
  return f ? JSON.parse(readFileSync(join(PRIVATE, f), "utf8")) : null;
};
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const seen = (el) => !el.closest("[hidden], [data-jec-hidden]");

describe("B1: Ashby's résumé box reads the file it shows attached", () => {
  // Ashby's real markup after an upload: the name in a <span>, and an
  // icon-only button named by its title="Delete file" (no words, no aria-label).
  const ashby = (attached) =>
    parse(`<div class="ashby-application-form-field-entry"><label for="_systemfield_resume">Resume</label>
      <div class="ashby-application-form-input-file"><input type="file" id="_systemfield_resume" required>
      ${attached ? `<div class="ashby-application-form-input-file-item"><p><svg></svg><span>Wren_Calloway_Resume.pdf</span></p><button title="Delete file"><svg></svg></button></div>` : ""}
      <div class="ashby-application-form-input-file-dropzone"><button>${attached ? "<span>Replace</span>" : "Upload File"}</button><p>or drag and drop here</p></div></div></div>`);
  const field = (doc) => ({ kind: "file", el: doc.getElementById("_systemfield_resume"), question: "Resume", hints: { required: true } });

  it("a name with an icon 'Delete file' button beside it: held", () => {
    expect(hasValue(field(ashby(true)))).toBe(true);
  });

  it("no file shown: still empty (never claimed attached)", () => {
    expect(hasValue(field(ashby(false)))).toBe(false);
  });

  it("the tester's real pages: after the upload held, before it empty", () => {
    const before = recording("1213-025145");
    const after = recording("1213-025206");
    if (!before || !after) return; // private recordings not here (CI)
    expect(hasValue(field(parse(after.frames[0].html)))).toBe(true);
    expect(hasValue(field(parse(before.frames[0].html)))).toBe(false);
  });
});

describe("B5: a choice group titled by a <label> of its own is asked by it", () => {
  const consent = (note) =>
    parse(`<fieldset><label for="_systemfield_recording_consent">Interview Recording Consent</label>
      <div><p>${note}</p></div>
      <div><input type="radio" id="r0" name="rc"><label for="r0">Yes, I consent to be recorded</label></div>
      <div><input type="radio" id="r1" name="rc"><label for="r1">Opt out of recording</label></div></fieldset>`);

  it("a long note between the title and the choices: the title, never 'Unlabelled field'", () => {
    const f = collectFields(consent("We record interviews to take notes. ".repeat(20)), { visible: () => true }).find((x) => x.kind === "radio");
    expect(f.question).toBe("Interview Recording Consent");
  });

  it("the tester's real Ashby page: Interview Recording Consent and Race by their titles", () => {
    const rec = recording("1213-025206");
    if (!rec) return;
    const qs = collectFields(parse(rec.frames[0].html), { visible: seen })
      .filter((f) => f.kind === "radio")
      .map((f) => f.question);
    expect(qs).toContain("Interview Recording Consent");
    expect(qs).toContain("Race");
    expect(qs.filter((q) => !q)).toEqual([]);
  });
});

describe("B3: another job's 'How did you hear' answer is never used, and said", () => {
  const copy = { values: {}, answers: [{ question_key: "@how_heard", question_text: "How did you hear about this job?", answer: "Discord careers page (QA test 079)" }] };
  const field = (kind, options = []) => ({ kind, question: "How did you hear about this opportunity?", key: "how did you hear about this opportunity", options, hints: {} });

  it("a list that shows its choices only when opened: left, the earlier answer offered on its card (089)", () => {
    const d = resolve(field("combobox"), copy);
    expect(d).toMatchObject({ skip: "unknown", key: "how_heard", note: HEARD_NOTE, hint: { how: "kept", answer: "Discord careers page (QA test 079)" } });
    expect(d.values).toBeUndefined(); // never filled by itself: a tap looks for it in the list
  });

  it("choices none of which is it: left, said the same way", () => {
    const d = resolve(field("select", ["LinkedIn", "Indeed", "Company website"].map((label) => ({ label }))), copy);
    expect(d).toMatchObject({ skip: "unknown", earlier: "Discord careers page (QA test 079)" });
  });

  it("no earlier answer: nothing said beyond the usual note", () => {
    expect(resolve(field("combobox"), { values: {}, answers: [] }).earlier).toBeUndefined();
  });
});

describe("B4: a Workday step that is all résumé sections is a step of its own", () => {
  it("the tester's Intel My Experience: named by its section boxes (Super autofill sees it come)", () => {
    const info = recording("1213-023827");
    const experience = recording("1213-023905");
    if (!info || !experience) return;
    const fp = (rec) => createSession({ doc: parse(rec.frames[0].html), send: vi.fn(async () => ({ ok: true })), visible: seen, skipField: (f) => inWorkdaySection(f.el) }).stepFingerprint();
    expect(fp(experience)).not.toBe("");
    expect(fp(experience)).not.toBe(fp(info));
  });

  it("a row added or deleted on that step is the same step (never a second fill by itself)", () => {
    const experience = recording("1213-023905");
    if (!experience) return;
    const doc = parse(experience.frames[0].html);
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: seen, skipField: (f) => inWorkdaySection(f.el) });
    const first = s.stepFingerprint();
    // Each job's own row (the innermost group around one job's boxes).
    const rows = () => [...doc.querySelectorAll('[role="group"]')].filter((g) => g.querySelectorAll('[data-automation-id="formField-jobTitle"]').length === 1);
    expect(rows().length).toBe(3);
    rows()[1].remove(); // Delete
    expect(s.stepFingerprint()).toBe(first);
    const last = rows().at(-1);
    last.after(last.cloneNode(true)); // Add
    last.after(last.cloneNode(true));
    expect(s.stepFingerprint()).toBe(first);
  });
});

describe("B6: an applicant system's own login site is a sign-in", () => {
  it("login.icims.com", () => {
    expect(isSignIn("https://login.icims.com/u/login/password")).toBe(true);
    expect(isSignIn("https://careers-northwind.icims.com/jobs/1/x/candidate")).toBe(false);
  });
});

describe("B5 review: two questions in one legend-less fieldset keep their own questions", () => {
  const two = () =>
    parse(`<fieldset>
      <label>Will you now or in the future require visa sponsorship?</label>
      <div><input type="radio" id="s0" name="spons"><label for="s0">Yes</label><input type="radio" id="s1" name="spons"><label for="s1">No</label></div>
      <label>Are you legally authorized to work in the US?</label>
      <div><input type="radio" id="a0" name="auth"><label for="a0">Yes</label><input type="radio" id="a1" name="auth"><label for="a1">No</label></div>
    </fieldset>`);

  it("authorization is never read as sponsorship", () => {
    const qs = collectFields(two(), { visible: () => true })
      .filter((f) => f.kind === "radio")
      .map((f) => f.question);
    expect(qs).toHaveLength(2);
    expect(qs[1]).not.toMatch(/sponsorship/i);
    expect(qs[0]).not.toMatch(/legally authorized/i);
  });
});
