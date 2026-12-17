// @vitest-environment happy-dom
// 085 B1 — any box, never seen before. With the answer matcher's switch on
// (`universal`), boxes drawn with ARIA roles alone are read as the boxes they
// stand for (Headless UI's radio group and switch, Radix's checkbox, switch
// and checkbox group, Ant's switch, an always-open listbox), a box that says
// its date format is a date, and a box no driver works (flatpickr's read-only
// box, MUI's drawn date sections, a slider, a drawn text box) is listed as
// "unknown" with its shape for the fill record. Off, none of it: every box
// as before. Each writer reads back; what doesn't hold is put back.
// Library markup copied from each library's rendered DOM
// (test/fixtures/*-085.html), with scripts that do what the library does.
// Invented companies and questions only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { answerKey, normalizeQuestion } from "../src/autofill/classify/answers.js";
import { siteKey } from "../src/autofill/hosts.js";
import { cleanRecord } from "../src/autofill/fillRecord.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { SUGGEST_WAITS, readField, restore, snapshot, writeField } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const visible = (el) => !el.closest("[hidden], [aria-hidden='true']");

/** A fixture page in the test's document, its script run (as the library would). */
function load(name) {
  // The scripts run once, after the page is in place (happy-dom's parser would run them mid-parse).
  const scripts = [];
  const html = readFileSync(join(here, "fixtures", name), "utf8").replace(/<script>([\s\S]*?)<\/script>/g, (_, text) => (scripts.push(text), ""));
  const doc = new DOMParser().parseFromString(html, "text/html");
  document.title = doc.title;
  // A new body each time: the last page's listeners go with the old one.
  const body = document.createElement("body");
  body.innerHTML = doc.body.innerHTML;
  document.body.replaceWith(body);
  for (const text of scripts) new Function(text)();
  return document;
}
const scan = (name, universal = true, opts = {}) => collectFields(load(name), { visible, universal, ...opts });
const find = (fields, start) => fields.find((f) => f.question.startsWith(start));
const shape = (f) => f && { kind: f.kind, question: f.question, options: (f.options || []).map((o) => o.label) };

describe("the reader, switch off: every box as before", () => {
  it("drawn radios, switches, listboxes, dates in parts and odd widgets are not read", () => {
    for (const name of ["headlessui-085.html", "radix-085.html", "antd-085.html", "aria-085.html", "mui-085.html", "flatpickr-085.html", "split-date-085.html"]) {
      const fields = scan(name, false);
      expect(fields.some((f) => f.kind === "unknown" || f.parts || f.typedDate || f.universal), name).toBe(false);
      expect(fields.some((f) => f.el.getAttribute("role") && f.el.tagName !== "BUTTON" && f.el.tagName !== "INPUT"), name).toBe(false);
    }
    // Headless UI's radio group and switches, Radix's checkboxes: not seen at all.
    expect(find(scan("headlessui-085.html", false), "Which shift")).toBeUndefined();
    expect(find(scan("radix-085.html", false), "Do you hold")).toBeUndefined();
  });
});

describe("the reader, switch on: drawn boxes by their role and name", () => {
  it("Headless UI: the radio group is a group of choices, each switch a tick box named by its label", () => {
    const fields = scan("headlessui-085.html");
    expect(shape(find(fields, "Which shift"))).toEqual({ kind: "buttons", question: "Which shift do you prefer?", options: ["Day shift", "Night shift"] });
    expect(shape(find(fields, "Are you willing"))).toEqual({ kind: "checkbox", question: "Are you willing to relocate?", options: ["Are you willing to relocate?"] });
    expect(find(fields, "I agree")?.kind).toBe("checkbox");
  });

  it("Radix: a checkbox and a switch each once (never their hidden copy too), a named group of checkboxes one list", () => {
    // Every box "on screen", the hidden copies too: they're left out by what they are.
    const fields = scan("radix-085.html", true, { visible: () => true });
    expect(shape(find(fields, "Do you hold"))).toMatchObject({ kind: "checkbox" });
    expect(shape(find(fields, "Can you work weekends"))).toMatchObject({ kind: "checkbox" });
    expect(shape(find(fields, "Which languages"))).toEqual({ kind: "checkbox_list", question: "Which languages do you speak?", options: ["English", "Spanish", "French"] });
    expect(fields.filter((f) => f.el.matches('input[aria-hidden="true"]'))).toEqual([]);
    // Off, the hidden copies were the only ones read (two nameless tick boxes).
    expect(scan("radix-085.html", false, { visible: () => true }).filter((f) => f.el.matches('input[aria-hidden="true"]'))).toHaveLength(2);
  });

  it("Ant Design: the switch is a tick box named by its form item; its native radios read as before", () => {
    const fields = scan("antd-085.html");
    expect(shape(find(fields, "Are you available for overtime"))).toMatchObject({ kind: "checkbox" });
    const before = scan("antd-085.html", false).find((f) => f.kind === "radio");
    expect(shape(find(fields, "Preferred shift"))).toEqual(shape(before));
  });

  it("an always-open listbox is a group of choices; a slider and a drawn text box are 'unknown', with a shape and no words", () => {
    const fields = scan("aria-085.html");
    expect(shape(find(fields, "Where would you like"))).toEqual({ kind: "radio", question: "Where would you like to work?", options: ["Remote", "Hybrid", "On-site"] });
    const slider = find(fields, "How much travel");
    const notes = find(fields, "Anything else");
    expect([slider.kind, notes.kind]).toEqual(["unknown", "unknown"]);
    expect([slider.driverId, notes.driverId]).toEqual(["u_div_sl_v", "u_div_tb"]);
    // A search box's own suggestion list is never a question of its own.
    expect(fields.filter((f) => f.mark?.id === "school-list" || f.mark?.id === "cert-list")).toEqual([]);
  });

  it("MUI: a box that says MM/DD/YYYY is a date; its drawn date sections are one 'unknown' box, named by their label", () => {
    const fields = scan("mui-085.html");
    expect(find(fields, "When can you start")).toMatchObject({ kind: "date", typedDate: true, driverId: "typed_date" });
    const grad = fields.filter((f) => f.question === "Expected graduation date");
    expect(grad.map((f) => [f.kind, f.driverId, f.pieces.length])).toEqual([["unknown", "u_span_sb_cg", 3]]);
  });

  it("flatpickr: the read-only box is 'unknown' (never typed), the typed one a date in its own format", () => {
    const fields = scan("flatpickr-085.html");
    expect(find(fields, "Date available")).toMatchObject({ kind: "unknown", driverId: "u_input_ro_r" });
    expect(find(fields, "Preferred interview date")).toMatchObject({ kind: "date", typedDate: true });
  });
});

describe("a date asked in parts is one date", () => {
  it("a Month / Day / Year fieldset, and an MM / DD / YYYY row, each one date box asked by its own question", () => {
    const fields = scan("split-date-085.html");
    const avail = find(fields, "Date available to start");
    expect(avail).toMatchObject({ kind: "date", driverId: "split_date" });
    expect(Object.keys(avail.parts)).toEqual(["month", "day", "year"]);
    const iv = find(fields, "Earliest interview date");
    expect(Object.keys(iv.parts)).toEqual(["month", "day", "year"]);
    expect(fields.filter((f) => /^(Month|Day|Year|DD|YYYY)$/.test(f.question))).toHaveLength(2); // the past job's two, below
  });

  it("a date of birth is one date box too, and only the user's (never filled or sent)", async () => {
    const doc = load("split-date-085.html");
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible, universal: () => true });
    await s.fillKnown({ values: { ...profileValues({ first_name: "Wren" }, "wren@example.com"), date_of_birth: ["1991-03-04"] }, answers: [] });
    expect(s.report().need_you.find((n) => n.label === "Date of birth")?.reason).toBe("sensitive");
    expect([...doc.querySelectorAll("#dob select")].map((sel) => sel.selectedIndex)).toEqual([0, 0, 0]);
  });

  it("Workday's month / year spin boxes are never joined: they keep their own writer", () => {
    for (const name of ["fixtures/workday-experience.html", "lab/workday.html"]) {
      const html = readFileSync(join(here, name), "utf8").replace(/<script>[\s\S]*?<\/script>/g, "");
      const doc = new DOMParser().parseFromString(html, "text/html");
      const fields = collectFields(doc, { visible, universal: true });
      expect(fields.some((f) => f.parts), name).toBe(false);
    }
  });

  it("in a fill: the notice period's date goes into the parts, marked to check", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 16, 9, 0));
    try {
      const doc = load("split-date-085.html");
      const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible, universal: () => true });
      await s.fillKnown({ values: profileValues({ first_name: "Wren", notice_period: "2 weeks" }, "wren@example.com"), answers: [] });
      expect(["avail_m", "avail_d", "avail_y"].map((id) => doc.getElementById(id).selectedOptions[0].textContent)).toEqual(["December", "30", "2026"]);
      const entry = s.report().entries.find((f) => f.label === "Date available to start");
      expect(entry).toMatchObject({ value: "2026-12-30", unsure: true });
      expect(entry.check_note).toMatch(/notice period/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a past job's dates (its Employment History section) stay part by part, for the résumé sections", () => {
    const fields = scan("split-date-085.html");
    const job = fields.filter((f) => /^job1_start/.test(f.hints.name));
    expect(job.map((f) => [f.kind, f.question])).toEqual([
      ["select", "Month"],
      ["select", "Year"],
    ]);
  });
});

describe("the writers read back, and put back what didn't hold", () => {
  afterEach(() => vi.useRealTimers());

  it("a drawn radio: the very choice is pressed and read back; Undo presses the earlier one", async () => {
    const f = find(scan("headlessui-085.html"), "Which shift");
    const res = await writeField(f, ["Night shift"]);
    expect(res).toMatchObject({ ok: true, actual: "Night shift" });
    expect(document.getElementById("headlessui-radio-r4").getAttribute("aria-checked")).toBe("true");
    const snap = snapshot(f);
    await writeField(f, ["Day shift"]);
    await restore(f, snap);
    expect(readField(f)).toBe("Night shift");
  });

  it("a drawn switch is read by aria-checked, never by its Tailwind 'data-[checked]:' class", async () => {
    const f = find(scan("headlessui-085.html"), "Are you willing");
    expect(readField(f)).toBe("");
    const snap = snapshot(f);
    expect(await writeField(f, ["Yes"])).toMatchObject({ ok: true, actual: "Yes" });
    expect(f.el.getAttribute("aria-checked")).toBe("true");
    await restore(f, snap);
    expect(f.el.getAttribute("aria-checked")).toBe("false");
  });

  it("a Radix checkbox group ticks each answer named", async () => {
    const f = find(scan("radix-085.html"), "Which languages");
    expect(await writeField(f, ["English, Spanish"])).toMatchObject({ ok: true, actual: "English, Spanish" });
    expect(readField(f)).toBe("English, Spanish");
  });

  it("an always-open listbox's choice is selected and read back", async () => {
    const f = find(scan("aria-085.html"), "Where would you like");
    expect(await writeField(f, ["Hybrid"])).toMatchObject({ ok: true, actual: "Hybrid" });
    expect(document.getElementById("opt-hybrid").getAttribute("aria-selected")).toBe("true");
  });

  it("a date in parts: each part chosen by its own words, read back as one date; put back as it was", async () => {
    const f = find(scan("split-date-085.html"), "Date available to start");
    const snap = snapshot(f);
    expect(await writeField(f, ["2026-12-08"])).toMatchObject({ ok: true, actual: "2026-12-08" });
    expect([...f.el.parentElement.querySelectorAll("select")].map((s) => s.options[s.selectedIndex].textContent)).toEqual(["December", "8", "2026"]);
    await restore(f, snap);
    expect(readField(f)).toBe("");
    const row = find(scan("split-date-085.html"), "Earliest interview date");
    expect(await writeField(row, ["2027-01-15"])).toMatchObject({ ok: true, actual: "2027-01-15" });
    expect([...document.querySelectorAll(".date-row input")].map((i) => i.value)).toEqual(["01", "15", "2027"]);
  });

  it("a date in parts the page can't hold, or one the answer doesn't fully say, is never half written", async () => {
    const f = find(scan("split-date-085.html"), "Date available to start");
    // 2031 isn't on its Year list: not taken.
    const res = await writeField(f, ["2031-02-03"]);
    expect(res.ok).toBe(false);
    // No day is made up for a month and year.
    expect(await writeField(f, ["2026-12"])).toMatchObject({ ok: false, reason: "no_data" });
  });

  it("a typed date box gets the date in the format it shows, read back exactly", async () => {
    const mui = find(scan("mui-085.html"), "When can you start");
    expect(await writeField(mui, ["2026-12-08"])).toMatchObject({ ok: true, actual: "12/08/2026" });
    const fp = find(scan("flatpickr-085.html"), "Preferred interview date");
    expect(await writeField(fp, ["2026-12-08"])).toMatchObject({ ok: true, actual: "08.12.2026" });
  });

  it("a box no driver works is never written", async () => {
    const f = find(scan("flatpickr-085.html"), "Date available");
    expect(await writeField(f, ["2026-12-08"])).toMatchObject({ ok: false, reason: "unknown_widget" });
    expect(f.el.value).toBe("");
  });
});

describe("a search box with suggestions: only the suggestion that is the answer", () => {
  afterEach(() => {
    SUGGEST_WAITS.ms = 2500;
  });

  it("picks the suggestion that is the answer, and reads it back", async () => {
    SUGGEST_WAITS.ms = 600;
    const f = find(scan("aria-085.html"), "School");
    expect(await writeField(f, ["Fernwick State University"])).toMatchObject({ ok: true, actual: "Fernwick State University" });
  });

  it("suggestions show and none is the answer: what was typed is taken out, the box is the user's", async () => {
    SUGGEST_WAITS.ms = 600;
    const f = find(scan("aria-085.html"), "Certification");
    expect(await writeField(f, ["Certified Fleet Manager"])).toMatchObject({ ok: false, reason: "no_option" });
    expect(f.el.value).toBe("");
  });
});

describe("in a fill: guarded like any box, and a box no driver works is listed with why", () => {
  const copy = (answers = []) => ({ values: profileValues({ first_name: "Wren", last_name: "Calloway" }, "wren@example.com"), answers, site: "jobs.fernwick.example" });
  const kept = (q, a) => ({ question_key: normalizeQuestion(q), question_text: q, answer: a });
  // A tick box is ticked only from this site's own answer (spec 034): kept for this page's site.
  const keptHere = (q, a) => ({ ...kept(q, a), question_key: answerKey("site", siteKey(document.location.href), normalizeQuestion(q)) });

  it("an agreement switch is never ticked; a kept yes/no and a kept choice fill drawn boxes", async () => {
    const doc = load("headlessui-085.html");
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible, universal: () => true });
    await s.fillKnown(copy([kept("Which shift do you prefer?", "Night shift"), keptHere("Are you willing to relocate?", "Yes"), keptHere("I agree to the privacy policy", "Yes")]));
    expect(doc.getElementById("headlessui-radio-r4").getAttribute("aria-checked")).toBe("true");
    expect(doc.getElementById("headlessui-switch-r6").getAttribute("aria-checked")).toBe("true");
    expect(doc.getElementById("headlessui-switch-r8").getAttribute("aria-checked")).toBe("false");
    expect(s.report().need_you.find((n) => n.label === "I agree to the privacy policy")?.reason).toBe("consent");
    // Off: none of the drawn boxes is touched.
    const off = load("headlessui-085.html");
    await createSession({ doc: off, send: vi.fn(async () => ({ ok: true })), visible }).fillKnown(copy([kept("Which shift do you prefer?", "Night shift")]));
    expect(off.getElementById("headlessui-radio-r4").getAttribute("aria-checked")).toBe("false");
  });

  it("Radix's 'I certify' box is never ticked", async () => {
    const doc = load("radix-085.html");
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible, universal: () => true });
    await s.fillKnown(copy([keptHere("I certify that the information above is true and complete", "Yes")]));
    expect(doc.getElementById("radix-r6").getAttribute("aria-checked")).toBe("false");
  });

  it("a slider and a drawn text box are listed 'unknown_widget'; the record keeps their shape, never their words", async () => {
    const doc = load("aria-085.html");
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible, universal: () => true });
    await s.fillKnown(copy());
    // A box beside the always-open list is a plain box: never taken for a search box with suggestions.
    expect([doc.getElementById("fn").value, doc.getElementById("em").value]).toEqual(["Wren", "wren@example.com"]);
    const need = s.report().need_you.filter((n) => n.reason === "unknown_widget").map((n) => n.label);
    expect(need).toEqual(["How much travel are you open to?", "Anything else we should know?"]);
    const boxes = cleanRecord({ client_record_id: "fr_0123456789ab", host: "jobs.fernwick.example", boxes: s.fillOutcomes() }).boxes.filter((b) => b.reason_code === "unknown_widget");
    expect(boxes.map((b) => [b.widget, b.outcome, b.driver])).toEqual([
      ["other", "left_no_answer", "u_div_sl_v"],
      ["other", "left_no_answer", "u_div_tb"],
    ]);
    expect(JSON.stringify(boxes)).not.toMatch(/travel|Anything/i);
  });
});

// 085 B1 review: the form itself sits in a modal (role=dialog) with a
// role=grid that is no calendar. Typing a date there never sends Escape (it
// would close the modal and lose the form); each box's own calendar is still
// closed with Escape.
describe("a typed date in a form inside a modal: Escape only for this box's own calendar (review repro)", () => {
  const modalBox = (start) => find(scan("modal-date-085.html"), start);

  it("no calendar of this box shows (only the form's dialog and an unrelated grid): no Escape, the modal stays", async () => {
    const f = modalBox("When can you start");
    expect(f.kind).toBe("date");
    expect(await writeField(f, ["2026-12-08"])).toMatchObject({ ok: true, actual: "12/08/2026" });
    expect(window.__escapes).toEqual([]);
    expect(document.getElementById("modal")).not.toBeNull();
  });

  it("a flatpickr box's own calendar is closed with Escape, at the box; the modal stays", async () => {
    const f = modalBox("Preferred interview date");
    expect(await writeField(f, ["2026-12-08"])).toMatchObject({ ok: true, actual: "08.12.2026" });
    expect(window.__escapes).toEqual(["interview"]);
    expect(document.getElementById("fp-cal").classList.contains("open")).toBe(false);
    expect(document.getElementById("modal")).not.toBeNull();
  });

  it("a calendar the box names as its own (aria-controls), drawn inside the modal, is closed with Escape", async () => {
    const f = modalBox("Date of your last day");
    expect(await writeField(f, ["2026-12-08"])).toMatchObject({ ok: true, actual: "2026-12-08" });
    expect(window.__escapes).toEqual(["lastday"]);
    expect(document.getElementById("lastday-cal")).toBeNull();
    expect(document.getElementById("modal")).not.toBeNull();
  });

  it("a react-datepicker box's own popper is closed with Escape, at the box; the modal stays", async () => {
    const f = modalBox("Date you can interview on site");
    expect(await writeField(f, ["2026-12-08"])).toMatchObject({ ok: true, actual: "12/08/2026" });
    expect(window.__escapes).toEqual(["onsite"]);
    expect(document.getElementById("onsite-cal")).toBeNull();
    expect(document.getElementById("modal")).not.toBeNull();
  });

  it("a calendar in its own small dialog (outside the form's) is closed with Escape", async () => {
    const f = modalBox("Earliest shift date");
    expect(await writeField(f, ["2026-12-08"])).toMatchObject({ ok: true, actual: "12/08/2026" });
    expect(window.__escapes).toEqual(["shift"]);
    expect(document.getElementById("shift-cal")).toBeNull();
    expect(document.getElementById("modal")).not.toBeNull();
  });
});
