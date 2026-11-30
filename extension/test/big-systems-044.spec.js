// @vitest-environment happy-dom
// Spec 044 (US4, FR-017): the big systems fill like the simple ones — by
// kind of box. iCIMS's drawn lists over hidden <select>s, Oracle's Country
// code box and its résumé cards, Taleo's switched-off résumé box and its "Not
// Specified" lists, a lone email box on an applicant system, numbered link
// boxes, Workday rows that never stay empty. Invented applicant and
// companies only.
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { collectFields, hasFormHere, standIn, uploadSwitch } from "../src/autofill/scan.js";
import { fillSections } from "../src/autofill/sections/index.js";
import { checkOracleTiles } from "../src/autofill/sections/oracle.js";
import { fillWorkday } from "../src/autofill/sections/workday.js";
import { createSession } from "../src/autofill/session.js";
import { FILE_WAITS, readField, writeField } from "../src/autofill/widgets.js";

const page = (html, url = "https://example.com/apply") => {
  const w = new Window({ url });
  w.document.write(`<!doctype html><html><body>${html}</body></html>`);
  return w.document;
};
const seen = () => true;
const fieldsOf = (doc) => collectFields(doc, { visible: seen });
const copyOf = (history = {}, profile = {}) => ({
  values: profileValues({ first_name: "Wren", last_name: "Calloway", linkedin_url: "https://www.linkedin.com/in/wren-example", ...profile }, "wren@example.com"),
  answers: [],
  taught: [],
  history,
});

describe("iCIMS: a drawn list over a hidden <select>", () => {
  const ICIMS = `<fieldset><legend><span>Education (1)</span></legend>
    <label for="-1_School">School</label>
    <select id="-1_School" class="form-control dropdown-hide" aria-label="School"><option value=""></option></select><a id="-1_School_icimsDropdown" role="combobox" aria-label="School" tabindex="0"><span class="dropdown-text"><span class="dropdown-placeholder">— Make a Selection —</span></span></a><div class="dropdown-container dropdown-invisible"><input type="text" class="dropdown-search" role="combobox" aria-autocomplete="list" placeholder="— Type to Search —"><ul role="listbox"><li role="option">Maplewood Community College</li></ul></div>
  </fieldset>`;

  it("fills the drawn list (asked by its own name), never the hidden <select> or the list's search box", () => {
    const doc = page(ICIMS);
    expect(standIn(doc.querySelector("select"))).toBe(doc.querySelector("a"));
    const f = fieldsOf(doc);
    expect(f.map((x) => [x.kind, x.question])).toEqual([["combobox", "School"]]);
    // "— Make a Selection —" is nothing chosen yet.
    expect(readField(f[0])).toBe("");
  });
});

describe("Oracle", () => {
  it("the Country code box inside the Phone Number group asks its own question", () => {
    const doc = page(`<label for="cc" id="grp">Phone Number</label>
      <div role="group" aria-labelledby="grp"><span id="cc-l">Country code</span><input id="cc" role="combobox" aria-labelledby="cc-l">
      <input type="tel" aria-label="Phone Number"></div>`);
    expect(fieldsOf(doc).map((x) => x.question)).toEqual(["Country code", "Phone Number"]);
  });

  const TILES = `<div class="apply-flow-block apply-flow-block--tile-profile-items"><h2 class="apply-flow-block__title"><span>Experience</span></h2>
      <article class="apply-flow-profile-item-tile"><div class="apply-flow-profile-item-tile__summary" role="group" aria-label="IT Support Specialist Cedarline Tech Solutions 03/2022 - Present"></div></article>
      <article class="apply-flow-profile-item-tile"><div class="apply-flow-profile-item-tile__summary" role="group" aria-label="IT Intern Example Cloud Co. 01/2021 - 12/2022"></div></article></div>
    <div class="apply-flow-block apply-flow-block--tile-profile-items"><h2 class="apply-flow-block__title"><span>Licenses and Certificates</span></h2>
      <article class="apply-flow-profile-item-tile apply-flow-profile-item-tile--invalid"><div class="apply-flow-profile-item-tile__summary" role="group" aria-label="Unnamed License"></div></article></div>`;

  it("cards from Oracle's own résumé reading that don't match the résumé are listed to check, never deleted", () => {
    const doc = page(TILES);
    const leave = vi.fn();
    const n = checkOracleTiles(doc, { work: [{ title: "IT Support Specialist", company: "Cedarline Tech Solutions" }], certifications: ["CompTIA A+"] }, { leave });
    expect(n).toBe(2);
    expect(leave.mock.calls.map(([f, why]) => [f.question, why])).toEqual([
      ["Experience: IT Intern Example Cloud Co. 01/2021 - 12/2022", "check_entry"],
      ["License: Unnamed License", "check_entry"],
    ]);
    expect(doc.querySelectorAll("article")).toHaveLength(3);
  });

  it("a press lists them in Needs you, and Link 1 gets the user's LinkedIn", async () => {
    const doc = page(`${TILES}<label for="l1">Link 1</label><input id="l1" type="url" aria-label="Education Link 1"><button type="button">Add Another Link</button>`);
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: seen });
    await fillSections(doc, copyOf({ work: [{ title: "IT Support Specialist", company: "Cedarline Tech Solutions" }], certifications: ["CompTIA A+"] }), {
      session,
      auto: false,
      userEdited: () => false,
      wait: () => Promise.resolve(),
    });
    expect(doc.getElementById("l1").value).toBe("https://www.linkedin.com/in/wren-example");
    expect(session.report().need_you.map((n) => n.reason)).toEqual(["check_entry", "check_entry"]);
  });
});

describe("Taleo", () => {
  const UPLOAD = `<span class="block"><fieldset><legend><label class="hidden-audible">Resume Upload Selection</label></legend>
      <label><input type="radio" name="indeed" value="7" title="Upload data from Indeed"><span> </span></label></fieldset>
    <h3>Or upload a resume</h3>
    <span><fieldset><legend><label class="hidden-audible">Resume Upload Selection</label></legend>
      <label><input type="radio" name="upload" id="up" value="2"><span> Select the resume file to upload</span></label></fieldset></span>
    <span><input type="file" id="file" title="Select a file" disabled></span></span>`;

  it("the résumé box switched off until 'upload a resume' is picked is listed; that choice is part of it", () => {
    const doc = page(UPLOAD);
    expect(uploadSwitch(doc.getElementById("file"))).toBe(doc.getElementById("up"));
    const f = fieldsOf(doc);
    expect(f.filter((x) => x.kind === "file")).toHaveLength(1);
    expect(f.some((x) => x.el.id === "up")).toBe(false);
  });

  it("writing the file picks the choice first, then attaches it", async () => {
    const doc = page(UPLOAD);
    doc.getElementById("up").addEventListener("click", () => setTimeout(() => (doc.getElementById("file").disabled = false), 50));
    const field = fieldsOf(doc).find((x) => x.kind === "file");
    const waits = { ...FILE_WAITS };
    Object.assign(FILE_WAITS, { listMs: 200, stepMs: 20 });
    try {
      const file = new (doc.defaultView.File)(["%PDF"], "Wren_Calloway.pdf", { type: "application/pdf" });
      const res = await writeField(field, [file]);
      expect(doc.getElementById("up").checked).toBe(true);
      expect(res.ok).toBe(true);
    } finally {
      Object.assign(FILE_WAITS, waits);
    }
  });

  it("another choice of the same question already made (paste, don't attach) is the user's: never switched", async () => {
    const doc = page(UPLOAD.replace('<input type="radio" name="upload" id="up" value="2">', '<input type="radio" name="upload" id="paste" value="3" checked><input type="radio" name="upload" id="up" value="2">'));
    const field = fieldsOf(doc).find((x) => x.kind === "file");
    const file = new (doc.defaultView.File)(["%PDF"], "Wren_Calloway.pdf", { type: "application/pdf" });
    expect(await writeField(field, [file])).toMatchObject({ ok: false, reason: "rejected" });
    expect(doc.getElementById("paste").checked).toBe(true);
    expect(doc.getElementById("up").checked).toBe(false);
  });

  it("a list showing 'Not Specified' (value -1000) holds no answer yet; a real 'Not Specified' chosen does", () => {
    const doc = page(`<label for="c">Country</label><select id="c"><option value="-1000">Not Specified</option><option value="x1">United States</option></select>
      <label for="v">Veteran</label><select id="v"><option value="ns">Not Specified</option><option value="y">Yes</option></select>`);
    const [f, v] = fieldsOf(doc);
    expect(readField(f)).toBe("");
    doc.getElementById("c").value = "x1";
    expect(readField(f)).toBe("United States");
    expect(readField(v)).toBe("Not Specified");
  });
});

describe("iCIMS: 'Enter Your Information' (one email box)", () => {
  it("is a form on an applicant system, not elsewhere", () => {
    const html = `<h1>Enter Your Information</h1><label for="e">Email</label><input id="e" type="email"><button>Next</button>`;
    const opts = { isApplication: () => false };
    expect(hasFormHere(fieldsOf(page(html, "https://careers-lakeview.icims.com/jobs/1234/login")), opts)).toBe(true);
    expect(hasFormHere(fieldsOf(page(html, "https://news.example.com/subscribe")), opts)).toBe(false);
    // Another applicant system, or iCIMS's job-alert sign-up: not a form.
    expect(hasFormHere(fieldsOf(page(html, "https://hartwell.taleo.net/careersection/login")), opts)).toBe(false);
    const alerts = `<form><h2>Sign up for job alerts</h2><label for="e">Email</label><input id="e" type="email"></form>`;
    expect(hasFormHere(fieldsOf(page(alerts, "https://careers-lakeview.icims.com/jobs/intro")), opts)).toBe(false);
  });
});

describe("Workday rows: one per entry, never left empty", () => {
  // Certifications: a search prompt that offers only what's in its catalog;
  // each row has its own Delete button.
  function workdayPage() {
    const doc = page(`<div aria-labelledby="Certifications-section"><h3 id="Certifications-section">Certifications</h3><div id="rows"></div>
      <button type="button" data-automation-id="add-button">Add</button></div>
      <div data-automation-id="formField-skills"><label>Skills</label><input></div>`);
    let n = 0;
    doc.querySelector('[data-automation-id="add-button"]').addEventListener("click", () => {
      n++;
      doc.getElementById("rows").insertAdjacentHTML(
        "beforeend",
        `<div role="group" aria-labelledby="Certifications-${n}-panel"><h4 id="Certifications-${n}-panel">Certifications ${n}</h4>
          <div data-automation-id="formField-certification"><label>Certification</label><input id="c${n}"></div>
          <button type="button" data-automation-id="panel-set-delete-button">Delete</button></div>`,
      );
      const row = doc.getElementById("rows").lastElementChild;
      row.querySelector("button").addEventListener("click", () => row.remove());
    });
    return doc;
  }

  const ctx = (put) => ({ wait: () => Promise.resolve(), auto: false, put, leave: () => {}, undo: async () => 0, userEdited: () => false });

  it("a certification nothing went into takes its row back; a nameless one never gets one", async () => {
    const doc = workdayPage();
    // The site takes "CompTIA A+" only (anything else: nothing goes in).
    const put = vi.fn(async (field, [v]) => {
      if (v !== "CompTIA A+") return { ok: false, reason: "no_option" };
      field.el.value = v;
      return { ok: true };
    });
    const res = await fillWorkday(doc, { certifications: [{ name: "Unknown Cert" }, "", { name: "CompTIA A+", year: 2020 }, { name: "Not Offered" }] }, ctx(put));
    expect(res.filled).toBe(1);
    const rows = [...doc.querySelectorAll('[role="group"]')];
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector("input").value).toBe("CompTIA A+");
    // Asked for the named ones only: never "", never "[object Object]".
    expect(put.mock.calls.map(([, [v]]) => v)).toEqual(["Unknown Cert", "CompTIA A+", "Not Offered"]);
  });
});
