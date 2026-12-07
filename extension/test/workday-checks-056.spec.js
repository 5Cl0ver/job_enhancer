// @vitest-environment happy-dom
// Spec 056 A1–A4 — what the panel says about a half-finished Workday
// application, on Workday's own markup (as saved from real pages; invented
// applicant, company and answers): an old draft's answer the profile has
// nothing for is "check this"; a phone number with its country code is the
// same number; a link a section filler wrote stays "on the page" when
// Workday draws its box again; Self Identify's Name is listed as the form's
// signature and its Date gets today's date.
import { describe, expect, it, vi } from "vitest";
import { profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { fillSections } from "../src/autofill/sections/index.js";
import { workdayFormDates } from "../src/autofill/sections/workday.js";
import { createSession, dialCode, samePhone } from "../src/autofill/session.js";

const parse = (html) => new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
const NOW = () => Promise.resolve();
const PROFILE = { first_name: "Wren", last_name: "Calloway", phone: "555-010-4477", country: "United States", linkedin_url: "https://www.linkedin.example/in/wren-calloway" };
const copy = () => ({ values: profileValues(PROFILE, "wren@example.com"), answers: [], taught: [], history: { work: [], education: [], skills: [], certifications: [], websites: [] }, languages: [] });
const session = (doc) => createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });

/** Workday's one-answer prompt holding one chip (its real markup, shortened). */
const prompt = (id, question, chip) => `
  <div data-automation-id="formField-${id.split("--").pop()}" data-fkit-id="${id}"><label for="${id}"><span>${question}<abbr aria-hidden="true">*</abbr></span></label>
    <div><div><div dir="ltr" tabindex="-1" data-automation-id="multiSelectContainer" data-uxi-widget-type="multiselect"><div data-automation-id="multiselectInputContainer" dir="ltr">
      <div data-automation-hiddensearch="false"><input enterkeyhint="search" dir="ltr" placeholder="Search" aria-invalid="false" aria-required="true" autocomplete="off" tabindex="0" data-uxi-widget-type="selectinput" id="${id}">
        <div data-automation-id="promptSelectionLabel"></div><div aria-hidden="true" data-automation-id="promptAriaInstruction">1 item selected, ${chip}</div></div>
      <div tabindex="-1"><ul role="listbox" tabindex="0" data-automation-id="selectedItemList" aria-label="items selected" data-uxi-widget-type="selectinputlist"><li role="presentation" data-automation-id="menuItem" data-automation-selected="false">
        <div aria-posinset="1" aria-setsize="1" tabindex="-1" aria-label="${chip}, press delete to clear value." role="option" data-automation-id="selectedItem" dir="ltr"><div data-automation-id="DELETE_charm" role="presentation" aria-hidden="true" tabindex="-1"></div>
          <p data-automation-id="promptOption" data-automation-label="${chip}">${chip}</p></div></li></ul></div>
      <span data-automation-id="promptIcon" aria-hidden="true"></span></div></div></div></div></div>`;
const text = (id, question, value, attrs = "") => `
  <div data-automation-id="formField-${id.split("--").pop()}"><label for="${id}">${question}</label><input type="text" id="${id}" name="${id.split("--").pop()}" value="${value}" ${attrs}></div>`;

describe("phone numbers compare by their digits, the country code understood (A2)", () => {
  it("is the same number with the profile's own code in front (+1, 001, a US 1)", () => {
    expect(samePhone("+1 555 010-4477", "(555) 010-4477", "1")).toBe(true);
    expect(samePhone("555-010-4477", "+1 (555) 010-4477", "1")).toBe(true);
    expect(samePhone("001 555 010 4477", "555-010-4477", "1")).toBe(true);
    expect(samePhone("1 555 010 4477", "555-010-4477", "1")).toBe(true);
    expect(samePhone("1-555-010-4477", "555-010-4477", "1")).toBe(true);
    expect(samePhone("+44 20 7946 0000", "20 7946 0000", "44")).toBe(true);
  });
  it("is another number with another country's code, a code on a short number, or no profile code", () => {
    expect(samePhone("+44 555 010 4477", "555-010-4477", "1")).toBe(false);
    expect(samePhone("+7 555 010 4477", "555-010-4477", "1")).toBe(false);
    expect(samePhone("+1 555 010-4478", "555-010-4477", "1")).toBe(false);
    expect(samePhone("9 555 010 4477", "555-010-4477", "1")).toBe(false);
    // Seven digits: never the same number with a code added.
    expect(samePhone("+1 555 0104", "555-0104", "1")).toBe(false);
    expect(samePhone("+44 555 0104", "555-0104", "44")).toBe(false);
    expect(samePhone("+1 555 010-4477", "555-010-4477", "")).toBe(false);
  });
  it("takes the profile's code from its phone-country answers", () => {
    expect(dialCode(profileValues(PROFILE, "wren@example.com").phone_country)).toBe("1");
    expect(dialCode(["United Kingdom (+44)"])).toBe("44");
    expect(dialCode([])).toBe("");
  });
  it("reads Workday's 'Country/Region Phone Code' as the phone's country code", () => {
    expect(profileKeyFor({ question: "Country/Region Phone Code", kind: "chips", hints: { id: "phoneNumber--countryPhoneCode" } })).toBe("phone_country");
    expect(profileKeyFor({ question: "Country Phone Code", kind: "chips", hints: {} })).toBe("phone_country");
  });
});

describe("Workday My Information from an old draft (A1, A2)", () => {
  const page = (phone = "+1 555 010-4477") =>
    parse(`<div data-automation-id="applyFlowMyInfoPage">
      ${prompt("source--source", "How Did You Hear About Us?", "Old Board Jobs")}
      ${text("name--legalName--firstName", "First Name", "Wren")}
      ${prompt("phoneNumber--countryPhoneCode", "Country/Region Phone Code", "United States of America (+1)")}
      ${text("phoneNumber--phoneNumber", "Phone Number", phone,'aria-required="true"')}
      ${text("phoneNumber--extension", "Phone Extension", "1234", 'aria-required="false"')}
    </div>`);

  it("lists the extension and how-heard the profile has nothing for as 'check this', with why, and leaves them", async () => {
    const doc = page();
    const s = session(doc);
    await s.fillKnown(copy());
    const r = s.report();
    const ext = r.check.find((c) => c.label === "Phone Extension");
    expect(ext).toMatchObject({ value: "1234", want: "" });
    expect(ext.note).toMatch(/no phone extension/);
    const heard = r.check.find((c) => /hear about us/i.test(c.label));
    expect(heard).toMatchObject({ value: "Old Board Jobs", want: "" });
    expect(heard.note).toMatch(/isn't known here/);
    expect(r.already.map((a) => a.label)).not.toContain("Phone Extension");
    expect(doc.getElementById("phoneNumber--extension").value).toBe("1234");
    // Nothing to put in: "Use mine" does nothing.
    expect((await s.useWanted(ext.id)).ok).toBe(false);
    expect(doc.getElementById("phoneNumber--extension").value).toBe("1234");
  });

  it("a number with another country's code is 'check this', never already right", async () => {
    const s = session(page("+44 555 010 4477"));
    await s.fillKnown(copy());
    const r = s.report();
    expect(r.check.find((c) => c.label === "Phone Number")).toMatchObject({ value: "+44 555 010 4477", want: "555-010-4477" });
    expect(r.already.map((a) => a.label)).not.toContain("Phone Number");
  });

  it("counts '+1' and '+1 555 010-4477' as already right, never 'check this'", async () => {
    const s = session(page());
    await s.fillKnown(copy());
    const r = s.report();
    expect(r.check.map((c) => c.label)).not.toContain("Country/Region Phone Code");
    expect(r.check.map((c) => c.label)).not.toContain("Phone Number");
    expect(r.already.map((a) => a.label)).toEqual(expect.arrayContaining(["Country/Region Phone Code", "Phone Number"]));
  });

  it("where this job was found, when known, is what the page should say: 'Use mine' offered", async () => {
    const s = session(page());
    await s.fillKnown({ ...copy(), foundOn: "Indeed" });
    const heard = s.report().check.find((c) => /hear about us/i.test(c.label));
    expect(heard).toMatchObject({ value: "Old Board Jobs", want: "Indeed" });
  });
});

describe("Workday Websites (A3)", () => {
  const page = (url = "") =>
    parse(`<div data-automation-id="mainContent">
      <div aria-labelledby="Websites-section"><h3 id="Websites-section">Websites</h3>
        <div role="group" aria-labelledby="Websites-1-panel"><h4 id="Websites-1-panel">Websites 1</h4>
          <div data-fkit-id="webAddress-9--null"><div data-automation-id="formField-url"><label for="webAddress-9--url"><span>URL<abbr>*</abbr></span></label>
            <input type="text" id="webAddress-9--url" name="url" aria-required="true" value="${url}"></div></div></div>
        <button data-automation-id="add-button">Add Another</button></div>
    </div>`);
  const fill = (doc, s) => fillSections(doc, copy(), { session: s, auto: false, userEdited: () => false, wait: NOW });

  it("a link Job Catcher wrote stays on the page when Workday draws its box again", async () => {
    const doc = page();
    const s = session(doc);
    await fill(doc, s);
    const old = doc.getElementById("webAddress-9--url");
    expect(old.value).toBe(PROFILE.linkedin_url);
    const again = old.cloneNode();
    again.value = old.value;
    old.replaceWith(again);
    const link = s.report().entries.find((e) => e.label === "Websites 1 · URL");
    expect(link).toBeTruthy();
    expect(link.saved).toBeUndefined();
  });

  it("the profile's link already in a row is 'Already filled', never added again", async () => {
    const doc = page(PROFILE.linkedin_url);
    const s = session(doc);
    await fill(doc, s);
    expect(s.report().already).toEqual([expect.objectContaining({ label: "Websites 1 · URL", value: PROFILE.linkedin_url })]);
    expect(doc.querySelectorAll('[data-automation-id="formField-url"] input')).toHaveLength(1);
  });
});

describe("Workday Self Identify (A4)", () => {
  const datePart = (name, hint, label, max) => `
    <div id="sid--date-dateSection${name}"><div aria-hidden="true" data-automation-id="dateSection${name}-display">${hint}</div>
      <input role="spinbutton" aria-label="${label}" aria-valuemax="${max}" aria-valuemin="1" aria-required="true" id="sid--date-dateSection${name}-input" data-automation-id="dateSection${name}-input"></div>`;
  const page = (dateLabel = "Date") => {
    const doc = parse(`<div data-automation-id="applyFlowPage">
      <h3>Voluntary Self-Identification of Disability</h3>
      <div data-automation-id="formField-name"><label for="sid--name"><span>Name<abbr aria-hidden="true">*</abbr></span></label><input type="text" id="sid--name" name="name" aria-required="true"></div>
      <div data-automation-id="formField-dateSignedOn"><fieldset><legend><label><span>${dateLabel}<abbr aria-hidden="true">*</abbr></span></label></legend>
        <div role="group" data-automation-id="dateInputWrapper">${datePart("Month", "MM", "Month", 12)}<div>/</div>${datePart("Day", "DD", "Day", 31)}<div>/</div>${datePart("Year", "YYYY", "Year", 9999)}</div></fieldset></div>
    </div>`);
    // Workday's parts: ArrowUp/ArrowDown step the number, Workday draws it beside the box.
    for (const input of doc.querySelectorAll('input[role="spinbutton"]')) {
      const max = Number(input.getAttribute("aria-valuemax"));
      const display = input.parentElement.querySelector('[data-automation-id$="-display"]');
      input.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        const n = Number.parseInt(input.value || "0", 10) + (e.key === "ArrowUp" ? 1 : -1);
        if (n < 1 || n > max) return;
        input.value = max === 9999 ? String(n) : String(n).padStart(2, "0");
        display.textContent = input.value;
      });
    }
    return doc;
  };

  it("finds the date by its own question, its parts by Workday's marks", () => {
    const [d] = workdayFormDates(page());
    expect(d).toMatchObject({ label: "Date", required: true });
    expect([d.month, d.day, d.year].map((el) => el?.id)).toEqual(["sid--date-dateSectionMonth-input", "sid--date-dateSectionDay-input", "sid--date-dateSectionYear-input"]);
  });

  it("lists the Name as the form's signature, with why, and puts today's date in the Date", async () => {
    const doc = page();
    const s = session(doc);
    await s.fillKnown(copy());
    const r = s.report();
    const name = r.need_you.find((n) => n.label === "Name");
    expect(name).toMatchObject({ reason: "sensitive" });
    expect(name.note).toMatch(/signs this self-identification form/);
    expect(doc.getElementById("sid--name").value).toBe("");
    const t = new Date();
    const want = [String(t.getMonth() + 1).padStart(2, "0"), String(t.getDate()).padStart(2, "0"), String(t.getFullYear())];
    expect(["Month", "Day", "Year"].map((p) => doc.getElementById(`sid--date-dateSection${p}-input`).value)).toEqual(want);
    expect(r.entries.map((e) => e.label)).toEqual(["Date · month", "Date · day", "Date · year"]);
    expect(r.need_you.map((n) => n.label)).not.toContain("Month");
  });

  it("today's date is only for the form's own date, the whole label", () => {
    const key = (question) => profileKeyFor({ question, kind: "text", hints: {} });
    for (const q of ["Date", "Date*", "Today's Date", "Todays Date", "Date Signed", "Current Date", "Signature Date"]) expect(key(q), q).toBe("today_date");
    for (const q of ["Current Date of Hire", "Current Date of Employment", "Date of Hire", "Date Available", "Date of Birth", "Birth Date", "Start Date", "End Date", "Effective Date"]) expect(key(q), q).not.toBe("today_date");
  });

  for (const label of ["Current Date of Hire", "Current Date of Employment", "Date of Hire", "Date Available", "Effective Date", "End Date"]) {
    it(`"${label}" on a Self Identify page never gets today: listed by its name`, async () => {
      const doc = page(label);
      const s = session(doc);
      await s.fillKnown(copy());
      expect(s.report().need_you.map((n) => n.label)).toContain(label);
      expect(doc.getElementById("sid--date-dateSectionMonth-input").value).toBe("");
    });
  }

  it("a date that isn't the form's own (a birth date) is listed by its name, never filled", async () => {
    const doc = page("Date of Birth");
    const s = session(doc);
    await s.fillKnown(copy());
    const r = s.report();
    expect(r.need_you.map((n) => n.label)).toContain("Date of Birth");
    expect(r.need_you.map((n) => n.label)).not.toContain("Month");
    expect(doc.getElementById("sid--date-dateSectionMonth-input").value).toBe("");
  });
});
