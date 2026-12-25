// @vitest-environment happy-dom
// Spec 091, climb 2: repeat questions that got nothing at all on live sites
// now get a one-tap card (never a fill). Made-up applicant and wordings.
import { describe, expect, it } from "vitest";
import { buildCards } from "../panel/src/lib/quickCards.ts";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { isoOfCountry, pickItiCountry } from "../src/autofill/itiPicker.js";
import { resolve } from "../src/autofill/resolve.js";
import { collectFields, itiDialCode } from "../src/autofill/scan.js";
import { shortLabel } from "../src/autofill/session.js";

const PROFILE = { first_name: "Wren", last_name: "Calloway", city: "Harborview", state: "OR", country: "United States" };
const YN = [{ label: "Yes" }, { label: "No" }];
const values = (more = {}) => profileValues({ ...PROFILE, ...more }, "wren@example.com", new Date("2026-12-24T12:00:00"));
const box = (question, kind = "radio", options = YN) => ({ id: "b", key: question.toLowerCase(), question, kind, options, hints: {} });

describe("would you relocate, asked with a condition or a place", () => {
  const ask = (q, more = { willing_to_relocate: false }) => resolve(box(q), { values: values(more), answers: [], taught: [] });

  it.each([
    "Our team works in a few states. If you live outside of these areas, would you be open to relocating to an eligible location at your own expense?",
    "If not currently in the Bay Area, are you willing to relocate near our Foster City, CA Office?",
    "Are you based in New York or willing to relocate to work in Lower Manhattan?",
  ])("%s: the profile's answer on a card, never written", (q) => {
    const d = ask(q);
    expect(d.values).toBeUndefined();
    expect(d).toMatchObject({ skip: "unknown", key: "willing_to_relocate", offer: "No" });
    expect(d.note).toBeTruthy();
  });

  it.each([
    "Will you require relocation assistance if you are willing to relocate?",
    "Have you relocated before, and would you be open to relocating again?",
    "Are you unable or not willing to relocate?",
    "Are you based in Harborview or willing to relocate to Harborview?",
  ])("%s: no relocation card", (q) => {
    const d = ask(q);
    expect(d.values).toBeUndefined();
    expect(d.offer).toBeUndefined();
  });

  it("nothing is offered when the profile does not say", () => {
    const d = ask("If not currently in the Bay Area, are you willing to relocate near our office?", {});
    expect(d.values).toBeUndefined();
    expect(d.offer).toBeUndefined();
  });

  it("a text box never gets the card", () => {
    const d = resolve(box("If not local, are you willing to relocate near our office? Tell us more.", "text", []), { values: values({ willing_to_relocate: false }), answers: [], taught: [] });
    expect(d.offer).toBeUndefined();
  });
});

describe("years of the résumé's own kind of work", () => {
  const history = {
    work: [
      { title: "IT Support Specialist", company: "Example Cloud Co.", start_year: 2024, start_month: 7, current: true, description: "Tier 1 and 2 help desk for 300 staff." },
      { title: "Help Desk Technician", company: "Example College", start_year: 2023, start_month: 1, end_year: 2024, end_month: 6, description: "Desktop support for students and staff." },
    ],
  };
  const now = new Date("2026-12-24T12:00:00");
  const ask = (q, kind = "radio", options = YN) => resolve(box(q, kind, options), { values: values(), answers: [], taught: [], years: 4, history, now });

  it("a job of that kind, a year or more: Yes on a card, never written", () => {
    const d = ask("Do you have at least one year of desktop support experience?");
    expect(d.values).toBeUndefined();
    expect(d).toMatchObject({ skip: "unknown", key: "years_experience", offer: "Yes" });
    expect(d.note).toMatch(/1 year of this kind of work \(Help Desk Technician\)/);
  });

  it("jobs of that kind: their years on a typed box's card", () => {
    const d = ask("How many years of experience do you have working in help desk, desktop support, or similar technical support roles?", "text", []);
    expect(d.values).toBeUndefined();
    expect(d).toMatchObject({ skip: "unknown", offer: "4" });
  });

  it("jobs of that kind: their range on a list's card", () => {
    const d = ask("How many years of help desk experience do you have?", "radio", [{ label: "0-1 years" }, { label: "2-4 years" }, { label: "5+ years" }]);
    expect(d.values).toBeUndefined();
    expect(d.offer).toBe("2-4 years");
  });

  it("fewer years of that kind than asked, though enough in all: the user's", () => {
    const d = ask("Do you have 3+ years of IT support experience?");
    expect(d.values).toBeUndefined();
    expect(d.offer).toBeUndefined();
  });

  it.each([
    "How many years of experience do you have with Python?",
    "How many years of ServiceNow experience do you have?",
    "Do you have at least one year of sales experience?",
    "How many years of experience building backend services do you have?",
  ])("%s: a kind no job names stays the user's", (q) => {
    const d = ask(q, /^Do/.test(q) ? "radio" : "text", /^Do/.test(q) ? YN : []);
    expect(d.values).toBeUndefined();
    expect(d.offer).toBeUndefined();
  });

  it("experience like the résumé's own: the range the total falls in, on a card", () => {
    const d = ask("How many years of relevant professional experience do you have?", "radio", [{ label: "1-2 years" }, { label: "3-5 years" }, { label: "6-8 years" }, { label: "8+ years" }]);
    expect(d.values).toBeUndefined();
    expect(d.offer).toBe("3-5 years");
  });
});

describe("a phone box whose own country picker shows another code (intl-tel-input)", () => {
  // The picker's own behaviour, as the library has it: the button opens the
  // list, a click on a row picks that country and shows its code.
  function picker({ rows, shown = "46", locked = false }) {
    document.body.innerHTML = `<div class="iti"><div class="iti__country-container">
      <button type="button" class="iti__selected-country" aria-expanded="false" aria-controls="iti-0__list" ${locked ? "disabled" : ""}><div class="iti__selected-dial-code">+${shown}</div></button>
      <ul class="iti__country-list iti__hide" id="iti-0__list">${rows.map(([iso, dial]) => `<li class="iti__country" data-country-code="${iso}" data-dial-code="${dial}"></li>`).join("")}</ul>
      </div><input type="tel" class="iti__tel-input"></div>`;
    const button = document.querySelector("button");
    const list = document.querySelector("ul");
    button.addEventListener("click", () => button.setAttribute("aria-expanded", button.getAttribute("aria-expanded") === "true" ? "false" : "true"));
    list.addEventListener("click", (e) => {
      const li = e.target.closest(".iti__country");
      if (!li || button.getAttribute("aria-expanded") !== "true") return;
      document.querySelector(".iti__selected-dial-code").textContent = `+${li.getAttribute("data-dial-code")}`;
      button.setAttribute("aria-expanded", "false");
    });
    return document.querySelector("input");
  }
  const ROWS = [["se", "46"], ["us", "1"], ["ca", "1"], ["gb", "44"]];

  it("picks the profile's own country, and the code reads back", async () => {
    const el = picker({ rows: ROWS });
    expect(itiDialCode(el)).toBe("46");
    expect(await pickItiCountry(el, "1", isoOfCountry("United States"))).toBe(true);
    expect(itiDialCode(el)).toBe("1");
    expect(document.querySelector("button").getAttribute("aria-expanded")).toBe("false");
  });

  it("several countries share the code and the profile's isn't known: left alone, the list closed", async () => {
    const el = picker({ rows: ROWS });
    expect(await pickItiCountry(el, "1", "")).toBe(false);
    expect(itiDialCode(el)).toBe("46");
    expect(document.querySelector("button").getAttribute("aria-expanded")).toBe("false");
  });

  it("the only country with that code is picked without knowing the country", async () => {
    const el = picker({ rows: ROWS });
    expect(await pickItiCountry(el, "44", "")).toBe(true);
    expect(itiDialCode(el)).toBe("44");
  });

  it("no row for the code, or a locked picker: nothing is touched", async () => {
    expect(await pickItiCountry(picker({ rows: [["se", "46"]] }), "1", "us")).toBe(false);
    expect(await pickItiCountry(picker({ rows: ROWS, locked: true }), "1", "us")).toBe(false);
    expect(itiDialCode(document.querySelector("input"))).toBe("46");
  });
});

describe("a 'Required' said only to screen readers is the star, not the question", () => {
  it("Phone<sup>*</sup><span class=sr-only>Required</span> reads 'Phone', still required", () => {
    document.body.innerHTML = `<form>
      <label for="p">Phone<sup aria-hidden="true">*</sup><span class="sr-only">Required</span></label><input id="p" type="tel">
      <label for="h">How did you hear about Northwind?<sup aria-hidden="true">*</sup><span class="sr-only">Required</span></label><input id="h" type="text">
      <label for="r">Required documents you can bring</label><input id="r" type="text">
    </form>`;
    const fields = collectFields(document);
    const byId = (id) => fields.find((f) => f.el.id === id);
    expect(byId("p").question).toBe("Phone");
    expect(byId("p").hints.required).toBe(true);
    expect(byId("h").question).toBe("How did you hear about Northwind?");
    expect(byId("r").question).toBe("Required documents you can bring");
  });
});

describe("an upload box listed by its code name", () => {
  it("is a 'File upload'; a real label is kept", () => {
    expect(shortLabel("file-input", "file")).toBe("File upload");
    expect(shortLabel("resume_upload", "file")).toBe("File upload");
    expect(shortLabel("Upload your résumé", "file")).toBe("Upload your résumé");
    expect(shortLabel("first-name", "text")).toBe("first-name");
    expect(shortLabel("", "text")).toBe("Unlabelled field");
  });
});

describe("an office-days answer is never offered on an accommodation question", () => {
  it("'in-person interviews' in a question about an accommodation gets no card", () => {
    const answers = [{ question_key: "do you acknowledge that this is a hybrid role and you will come into the office", question_text: "Do you acknowledge that this is a hybrid role and you will be required to come into the office?", answer: "Yes" }];
    const d = resolve(box("Will you require a reasonable accommodation to complete the hiring process which may include technical testing, virtual and in-person style interviews?"), { values: values(), answers, taught: [] });
    expect(d.values).toBeUndefined();
    expect(d.offer).toBeUndefined();
  });
});

describe("a one-tap suggestion with no earlier question behind it", () => {
  const need = (over) => ({ id: "f1", frameId: 0, label: "Do you have at least one year of desktop support experience?", kind: "radio", reason: "unknown", options: ["Yes", "No"], personal: false, ...over });
  it("marks its own choice on the card; nothing is marked without one, or when no choice says it", () => {
    expect(buildCards([need({ saved: "Yes", note: "Your résumé shows 1 year of this kind of work." })])[0].pick).toBe("Yes");
    expect(buildCards([need({})])[0].pick).toBeNull();
    expect(buildCards([need({ saved: "Maybe" })])[0].pick).toBeNull();
  });
});
