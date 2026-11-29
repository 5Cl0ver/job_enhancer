// @vitest-environment happy-dom
// Spec 041: Job Catcher on Dayforce, from its real page (an Ant Design form):
// its dropdowns are search boxes (type=search role=combobox) whose options sit
// beside a hidden screen-reader list, its phone code picker reads "🇺🇸 + 1
// United States", its résumé reading changes the Email box, a third address
// line, a past job's Salary, optional boxes, a City the page empties, and
// sections saved off the page. Invented applicant only.
import { describe, expect, it } from "vitest";
import { matchOption } from "../src/autofill/classify/answers.js";
import { jobValues } from "../src/autofill/classify/jobHistory.js";
import { profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { readField, visibleOptions, writeField } from "../src/autofill/widgets.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");

const PROFILE = {
  first_name: "Sam",
  last_name: "Rivera",
  phone: "555-010-2345",
  address_line1: "40 Pier Road",
  address_line2: null,
  city: "Harborview",
  state: "OR",
  postal_code: "97000",
  country: "United States",
};
const EMAIL = "sam.rivera@example.com";
const copy = (extra = {}) => ({ values: profileValues(PROFILE, EMAIL), answers: [], ...extra });
const session = (doc) => createSession({ doc, send: async () => ({}), visible: () => true });

/** An Ant Design Select the way Dayforce draws it (its real markup). */
const antSelect = (id, label, { chosen = "", required = false } = {}) => `
  <div class="ant-form-item"><label for="${id}" class="${required ? "ant-form-item-required" : ""}">${label}</label>
    <div class="ant-select ant-select-single ant-select-show-search"><div class="ant-select-selector">
      <span class="ant-select-selection-wrap"><span class="ant-select-selection-search">
        <input id="${id}" type="search" role="combobox" class="ant-select-selection-search-input" aria-expanded="false" aria-haspopup="listbox" aria-owns="${id}_list" aria-autocomplete="list" aria-controls="${id}_list" autocomplete="off" value="">
      </span>${chosen ? `<span class="ant-select-selection-item" title="${chosen}">${chosen}</span>` : `<span class="ant-select-selection-placeholder"></span>`}</span>
    </div></div></div>`;

describe("Dayforce's dropdowns are seen (c39287c7, 28e9ada6, c3aa40e6)", () => {
  it("a dropdown's own search box is a field; a site search never is", () => {
    const doc = parse(`<header><div class="ant-select"><div class="ant-select-selector"><input id="lang" type="search" role="combobox" aria-label="Language"></div></div></header>
      <form>${antSelect("pcm", "Preferred Contact Method", { required: true })}
        <label for="q">Search jobs</label><input id="q" type="search"></form>`);
    const fields = collectFields(doc, { visible: () => true });
    expect(fields.map((f) => f.el.id)).toEqual(["pcm"]);
    expect(fields[0]).toMatchObject({ kind: "combobox", question: "Preferred Contact Method" });
    // Ant Design's "*" is its label's class.
    expect(fields[0].hints.required).toBe(true);
  });

  it("a site's own search typeahead is never a question to fill (review)", () => {
    const doc = parse(`<main><div class="job-search">
        <input type="search" role="combobox" aria-autocomplete="list" aria-label="Search jobs" id="kw">
        <input type="search" role="combobox" aria-autocomplete="list" aria-label="City, state, or zip" id="loc">
        <div class="ant-select"><div class="ant-select-selector"><input id="filter" type="search" role="combobox" aria-label="Location"></div></div>
      </div>
      <form><div class="ant-form-item"><label for="ac">City</label><div class="ant-select ant-select-auto-complete"><div class="ant-select-selector"><input id="ac" type="search" role="combobox"></div></div></div>
        <label for="fn">First name</label><input id="fn"></form></main>`);
    expect(collectFields(doc, { visible: () => true }).map((f) => f.el.id)).toEqual(["fn"]);
  });

  it("reads the choice Ant Design shows beside its search box", () => {
    const doc = parse(`<form>${antSelect("pcm", "Preferred Contact Method", { chosen: "Email" })}</form>`);
    const [field] = collectFields(doc, { visible: () => true });
    expect(readField(field)).toBe("Email");
  });

  it("the options are the rows beside the hidden screen-reader list, never its copies", () => {
    const doc = parse(`<form>${antSelect("hp", "Country dialing code")}</form>
      <div class="ant-select-dropdown"><div><div role="listbox" id="hp_list" style="height:0;width:0;overflow:hidden">
        <div role="option" aria-selected="false">US</div></div>
        <div class="rc-virtual-list"><div class="ant-select-item ant-select-item-option"><div class="ant-select-item-option-content">🇺🇸 + 1 United States</div></div>
        <div class="ant-select-item ant-select-item-option ant-select-item-option-disabled"><div class="ant-select-item-option-content">🇨🇦 + 1 Canada</div></div></div></div></div>`);
    const [field] = collectFields(doc, { visible: () => true });
    expect(visibleOptions(field).map((o) => o.label)).toEqual(["🇺🇸 + 1 United States"]);
    // A list on its way out (its closing animation) is closed.
    doc.querySelector(".ant-select-dropdown").className += " ant-slide-up-leave ant-slide-up-leave-active";
    expect(visibleOptions(field)).toEqual([]);
  });

  it("picks the United States from Dayforce's dialing codes ('🇺🇸 + 1 United States')", () => {
    const options = ["🇦🇬 + 1 Antigua & Barbuda", "🇨🇦 + 1 Canada", "🇺🇸 + 1 United States", "🇬🇧 + 44 United Kingdom"].map((label) => ({ label }));
    const values = profileValues(PROFILE, EMAIL).phone_country;
    const i = values.map((c) => matchOption(c, options, { strict: true })).find((k) => k >= 0);
    expect(i).toBe(2);
    // A bare "+1" still names no one country.
    expect(matchOption("+1", options)).toBe(-1);
  });

  it.each([
    ["only American Samoa's +1 in view", ["🇦🇫 + 93 Afghanistan", "🇦🇸 + 1 American Samoa", "🇦🇩 + 376 Andorra"], -1],
    ["only the Outlying Islands", ["🇺🇲 + 1 United States Minor Outlying Islands", "🇺🇾 + 598 Uruguay"], -1],
    ["only Canada's +1", ["🇨🇦 + 1 Canada", "🇬🇧 + 44 United Kingdom"], -1],
    ["the Outlying Islands and the United States", ["🇺🇲 + 1 United States Minor Outlying Islands", "🇺🇸 + 1 United States"], 1],
    ["a list of codes alone", ["+1", "+44", "+52"], 0],
    ["letter codes, American Samoa's first", ["AS +1", "CA +1", "US +1"], 2],
    ["letter codes, no US", ["AS +1", "+1 CA"], -1],
    ["only American Samoa's letter code", ["AS +1", "UK +44"], -1],
  ])("a dialing code is never another country's +1: %s (review)", (_, labels, want) => {
    const options = labels.map((label) => ({ label }));
    const values = profileValues(PROFILE, EMAIL).phone_country;
    const pick = (strict) => values.map((c) => matchOption(c, options, { strict })).find((k) => k >= 0) ?? -1;
    expect(pick(true) >= 0 ? pick(true) : pick(false)).toBe(want);
  });

  it("an agreement or a self-ID answer in an Ant dropdown is never chosen (review)", async () => {
    const doc = parse(`<form>${antSelect("vet", "Status")}</form>
      <div class="ant-select-dropdown"><div><div role="listbox" id="vet_list"></div>
        <div class="rc-virtual-list"><div class="ant-select-item ant-select-item-option"><div class="ant-select-item-option-content">Yes, I am a protected veteran</div></div>
        <div class="ant-select-item ant-select-item-option"><div class="ant-select-item-option-content">I don't wish to answer</div></div></div></div></div>`);
    let clicks = 0;
    for (const o of doc.querySelectorAll(".ant-select-item-option")) o.addEventListener("click", () => clicks++);
    const [field] = collectFields(doc, { visible: () => true });
    const res = await writeField(field, ["Yes"]);
    expect(res).toMatchObject({ ok: false, reason: "consent" });
    expect(clicks).toBe(0);
  });

  it("'How did you hear about this job?' takes the saved 'how did you hear about us' answer, as one of its choices", () => {
    const doc = parse(`<form>${antSelect("hear", "How did you hear about this job?", { required: true })}</form>`);
    const [field] = collectFields(doc, { visible: () => true });
    const d = resolve(field, copy({ answers: [{ question_key: "how did you hear about us", answer: "Job Boards > LinkedIn" }] }));
    expect(d).toMatchObject({ values: ["Job Boards > LinkedIn"], source: "learned" });
    const options = ["Northwind's Website", "Other", "Employee Referral", "LinkedIn", "Indeed"].map((label) => ({ label }));
    expect(matchOption("Job Boards > LinkedIn", options)).toBe(3);
    // Two choices named in the answer: neither is a sure pick.
    expect(matchOption("Saw it on Indeed and LinkedIn", options)).toBe(-1);
    // Only a path's part, never a word in a sentence (review).
    expect(matchOption("Referral from a friend at Indeed", options)).toBe(-1);
    expect(matchOption("Job Boards / Indeed", options)).toBe(4);
  });
});

describe("Dayforce's Candidate Info boxes", () => {
  it("Address Line 3 is never a copy of Address Line 1 (bf359553); Prefix and Suffix stay empty", () => {
    const key = (question) => profileKeyFor({ question, hints: {} });
    expect(key("Address Line 3")).toBe("address_line3");
    expect(key("Address Line 1")).toBe("address_line1");
    expect(key("Address")).toBe("address_line1");
    expect(key("Prefix")).toBe("name_prefix");
    expect(key("Suffix")).toBe("name_suffix");
    const doc = parse(`<form><label for="a3">Address Line 3</label><input id="a3"></form>`);
    const [field] = collectFields(doc, { visible: () => true });
    expect(resolve(field, copy())).toMatchObject({ skip: "no_data", key: "address_line3" });
  });

  it("Confirm Email matches the address the page already had in its Email box (bfb50b44)", async () => {
    const doc = parse(`<form>
      <label for="em">Email Address</label><input id="em" aria-required="true" value="sam.r@resume.example">
      <label for="cem">Confirm Email Address</label><input id="cem" aria-required="true" autocomplete="off">
    </form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.querySelector("#em").value).toBe("sam.r@resume.example");
    expect(doc.querySelector("#cem").value).toBe("sam.r@resume.example");
  });

  it("Confirm Email says what the Email box says, whatever its letters", async () => {
    const doc = parse(`<form>
      <label for="em">Email Address</label><input id="em">
      <label for="cem">Confirm Email Address</label><input id="cem">
    </form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.querySelector("#cem").value).toBe(EMAIL);
    doc.querySelector("#em").value = "sam.r@resume.example";
    expect(await s.sameConfirmEmail()).toBe(1);
    expect(doc.querySelector("#cem").value).toBe("sam.r@resume.example");
    // The same address in other letters is the same address: left alone.
    doc.querySelector("#cem").value = "SAM.R@RESUME.EXAMPLE";
    expect(await s.sameConfirmEmail()).toBe(0);
  });

  it("a ticked 'Please confirm your email address is correct' box is never touched (review)", async () => {
    const doc = parse(`<form><label for="fn">First name</label><input id="fn"><label for="em">Email</label><input id="em">
      <label><input type="checkbox" id="cb" checked> Please confirm your email address is correct</label></form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(await s.sameConfirmEmail()).toBe(0);
    expect(doc.querySelector("#cb").checked).toBe(true);
    expect(s.report().entries.map((e) => e.label)).toEqual(["First name", "Email"]);
  });

  /** Dayforce: the résumé Job Catcher puts up is read into the Email box after `ms`, or when `on` (a box's id) is filled. */
  function readsResume(ms, { on = "", extra = "" } = {}) {
    const doc = parse(`<form><label for="cv">Resume</label><input type="file" id="cv">
      <label for="em">Email Address</label><input id="em">
      <label for="cem">Confirm Email Address</label><input id="cem">${extra}</form>`);
    const read = () => (doc.querySelector("#em").value = "sam.r@resume.example");
    if (on) doc.addEventListener("input", (e) => e.target.id === on && read());
    else doc.querySelector("#cv").addEventListener("change", () => setTimeout(read, ms));
    return doc;
  }
  const withResume = (extra = {}) => copy({ resumeFile: new File(["%PDF"], "sam-rivera.pdf", { type: "application/pdf" }), ...extra });
  const needs = (s) => s.report().need_you.map((n) => `${n.label}:${n.reason}`);

  it("the résumé's address read into the Email box before the fill: the profile's wins, and Confirm Email says it too", async () => {
    const doc = readsResume(10);
    const s = session(doc);
    await s.uploadResume(withResume());
    await new Promise((r) => setTimeout(r, 50));
    await s.fillKnown(withResume());
    expect(doc.querySelector("#em").value).toBe(EMAIL);
    expect(doc.querySelector("#cem").value).toBe(EMAIL);
  });

  it("read in the middle of the press: put back in the same press, Confirm Email says it too (review 3)", async () => {
    const doc = readsResume(0, { on: "city", extra: `<label for="city">City</label><input id="city">` });
    const s = session(doc);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    expect(doc.querySelector("#city").value).toBe("Harborview");
    expect(doc.querySelector("#em").value).toBe(EMAIL);
    expect(doc.querySelector("#cem").value).toBe(EMAIL);
    expect(needs(s)).toEqual([]);
  });

  it("read after the press: nothing is written; it's listed, and Fill again puts it back (review 3)", async () => {
    const doc = readsResume(60_000);
    const s = session(doc);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    expect(needs(s)).toEqual([]);
    doc.querySelector("#em").value = "sam.r@resume.example"; // the reading lands, after the press
    expect(needs(s)).toEqual(["Email Address:email_changed"]);
    expect(doc.querySelector("#em").value).toBe("sam.r@resume.example");
    // Fill again.
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    expect(doc.querySelector("#em").value).toBe(EMAIL);
    expect(doc.querySelector("#cem").value).toBe(EMAIL);
    expect(needs(s)).toEqual([]);
  });

  it("a fill by itself (Super autofill's next step) never writes the email back: it stays listed (review 4)", async () => {
    const doc = readsResume(60_000);
    const s = session(doc);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    doc.querySelector("#em").value = "sam.r@resume.example"; // the reading lands, after the press
    await s.fillKnown(withResume(), { auto: true }); // before any report, then after one
    expect(doc.querySelector("#em").value).toBe("sam.r@resume.example");
    expect(needs(s)).toEqual(["Email Address:email_changed"]);
    await s.fillKnown(withResume(), { auto: true });
    expect(doc.querySelector("#em").value).toBe("sam.r@resume.example");
    expect(doc.querySelector("#cem").value).toBe(EMAIL);
    // A press puts it back.
    await s.fillKnown(withResume());
    expect(doc.querySelector("#em").value).toBe(EMAIL);
    expect(needs(s)).toEqual([]);
  });

  it("the listing goes once the user types their own address, or the site puts the profile's back (review 4)", async () => {
    const edited = new Set();
    const doc = readsResume(60_000);
    const s = createSession({ doc, send: async () => ({}), visible: () => true, userEdited: (el) => edited.has(el) });
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    const em = doc.querySelector("#em");
    em.value = "sam.r@resume.example";
    expect(needs(s)).toEqual(["Email Address:email_changed"]);
    // The site puts it back: no listing, no mark.
    em.value = EMAIL;
    expect(needs(s)).toEqual([]);
    expect(em.getAttribute("data-jec-fill")).not.toBe("need");
    // Changed again, then the user types their own: theirs, and never written over.
    em.value = "sam.r@resume.example";
    expect(needs(s)).toEqual(["Email Address:email_changed"]);
    em.value = "sam.personal@example.org";
    edited.add(em);
    expect(needs(s)).toEqual([]);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    expect(em.value).toBe("sam.personal@example.org");
  });

  it("an Email box the site draws again: listed after the press, put back by the next press (review 4)", async () => {
    const doc = readsResume(60_000);
    const s = session(doc);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    const redraw = () => {
      const box = Object.assign(doc.createElement("input"), { id: "em", value: "sam.r@resume.example" });
      doc.querySelector("#em").replaceWith(box);
      return box;
    };
    redraw();
    expect(needs(s)).toEqual(["Email Address:email_changed"]);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    expect(doc.querySelector("#em").value).toBe(EMAIL);
    expect(needs(s)).toEqual([]);
  });

  it("an Email box the site draws again during the press: the profile's wins in the press (review 4)", async () => {
    const doc = readsResume(60_000);
    const s = session(doc);
    await s.uploadResume(withResume());
    const box = Object.assign(doc.createElement("input"), { id: "em", value: "sam.r@resume.example" });
    doc.querySelector("#em").replaceWith(box);
    await s.fillKnown(withResume());
    expect(doc.querySelector("#em").value).toBe(EMAIL);
    expect(doc.querySelector("#cem").value).toBe(EMAIL);
  });

  it("the page's address changing after the upload (a #step) never stops Fill again (review 4)", async () => {
    const doc = readsResume(60_000);
    const s = session(doc);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    doc.querySelector("#em").value = "sam.r@resume.example";
    expect(needs(s)).toEqual(["Email Address:email_changed"]);
    doc.location.hash = "#step2";
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    expect(doc.querySelector("#em").value).toBe(EMAIL);
    expect(needs(s)).toEqual([]);
  });

  it("the focus stays where the user had it when the fill began (review 4)", async () => {
    const doc = readsResume(60_000, { extra: `<label for="city">City</label><input id="city">` });
    const s = session(doc);
    doc.querySelector("#city").focus();
    await s.fillKnown(copy());
    expect(doc.activeElement?.id).toBe("city");
  });

  it("the focus is never left in a box Job Catcher wrote (review 3)", async () => {
    const doc = readsResume(60_000, { extra: `<label for="city">City</label><input id="city">` });
    const s = session(doc);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    expect(doc.querySelector("#city").value).toBe("Harborview");
    expect(["em", "cem", "city"]).not.toContain(doc.activeElement?.id || "");
  });

  it("an address the site already had (no résumé put up here) is left", async () => {
    const doc = parse(`<form><label for="em">Email Address</label><input id="em" value="sam.r@site.example"></form>`);
    await session(doc).fillKnown(copy());
    expect(doc.querySelector("#em").value).toBe("sam.r@site.example");
  });

  it("an address the site had before Job Catcher put the résumé up is left (review)", async () => {
    const doc = parse(`<form><label for="cv">Resume</label><input type="file" id="cv">
      <label for="em">Email Address</label><input id="em" value="sam.r@site.example">
      <label for="cem">Confirm Email Address</label><input id="cem"></form>`);
    const s = session(doc);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    expect(doc.querySelector("#em").value).toBe("sam.r@site.example");
    expect(doc.querySelector("#cem").value).toBe("sam.r@site.example");
    expect(needs(s)).toEqual([]);
  });

  it("no Email box when the résumé went up: a later step's account address is left (review 3)", async () => {
    const doc = parse(`<form id="f"><label for="cv">Resume</label><input type="file" id="cv"><label for="fn">First Name</label><input id="fn"></form>`);
    const s = session(doc);
    await s.uploadResume(withResume());
    await s.fillKnown(withResume());
    // The next step, drawn in place at the same address (Workday).
    doc.querySelector("#f").innerHTML = `<label for="em">Email Address</label><input id="em" value="sam.account@site.example"><label for="ln">Last Name</label><input id="ln">`;
    await s.fillKnown(withResume());
    expect(doc.querySelector("#em").value).toBe("sam.account@site.example");
    expect(needs(s)).toEqual([]);
  });

  it("an Email box filled from the user's own saved answer stays theirs (review)", async () => {
    const doc = readsResume(60_000);
    const s = session(doc);
    const taught = () => withResume({ answers: [{ question_key: "@email", answer: "sam.work@example.com" }] });
    await s.uploadResume(taught());
    await s.fillKnown(taught());
    expect(doc.querySelector("#em").value).toBe("sam.work@example.com");
    expect(doc.querySelector("#cem").value).toBe("sam.work@example.com");
    expect(needs(s)).toEqual([]);
  });

  it("an optional box with nothing to put in it is left quietly; a required one is listed (c3aa40e6)", async () => {
    const doc = parse(`<form>
      <label for="fn">First Name</label><input id="fn" aria-required="true">
      <label for="mn">Middle Name</label><input id="mn">
      <label for="a2">Address Line 2</label><input id="a2">
      <label for="a3">Address Line 3</label><input id="a3">
      <label for="li">LinkedIn Profile</label><input id="li" aria-required="true">
    </form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.querySelector("#fn").value).toBe("Sam");
    expect(doc.querySelector("#a3").value).toBe("");
    expect(s.report().need_you.map((n) => n.label)).toEqual(["LinkedIn Profile"]);
  });
});

describe("Dayforce's Education and Employment History", () => {
  const HISTORY = {
    work: [{ title: "Support Analyst", company: "Quillstone", location: "Salem, OR", start_month: 1, start_year: 2020, end_month: 2, end_year: 2023, current: false }],
    education: [{ school: "Harborview Community College", degree: "Associate", field_of_study: "Computer Science", start_year: null, end_year: 2019 }],
  };
  const PAGE = `<form>
    <h2>Education History</h2>
    <label for="dg">Degree</label><input id="dg" aria-required="true">
    <label for="es">Start Date</label><input id="es" type="date" aria-required="true">
    <label for="ee">End Date</label><input id="ee" type="date">
    <label for="sc">School</label><input id="sc" aria-required="true">
    <label for="gpa">G.P.A.</label><input id="gpa">
    <h2>Employment History</h2>
    <label for="pt">Position Title</label><input id="pt" aria-required="true">
    <label for="en">Employer Name</label><input id="en" aria-required="true">
    <label for="sup">Supervisor</label><input id="sup">
    <label for="sal">Salary</label><input id="sal">
    <label for="rl">Reason For Leaving?</label><textarea id="rl"></textarea>
  </form>`;

  it("a school's start the résumé doesn't give is the user's, and says so (33679775); optional boxes stay quiet", async () => {
    const doc = parse(PAGE);
    const s = session(doc);
    await s.fillKnown(copy({ history: HISTORY, values: { ...profileValues({ ...PROFILE, desired_salary: 85000 }, EMAIL) } }));
    expect(doc.querySelector("#sc").value).toBe("Harborview Community College");
    expect(doc.querySelector("#ee").value).toBe("2019-06-01");
    expect(doc.querySelector("#es").value).toBe("");
    expect(s.report().need_you).toEqual([expect.objectContaining({ label: "Start Date", reason: "not_on_resume" })]);
  });

  it("a past job's Salary is never the salary wanted now (c3aa40e6)", async () => {
    const doc = parse(PAGE);
    await session(doc).fillKnown(copy({ history: HISTORY, values: profileValues({ ...PROFILE, desired_salary: 85000 }, EMAIL) }));
    expect(doc.querySelector("#en").value).toBe("Quillstone");
    expect(doc.querySelector("#sal").value).toBe("");
  });

  it("a school's start the résumé gives is filled", async () => {
    const doc = parse(PAGE);
    const history = { ...HISTORY, education: [{ ...HISTORY.education[0], start_year: 2017 }] };
    await session(doc).fillKnown(copy({ history }));
    expect(doc.querySelector("#es").value).toBe("2017-09-01");
  });

  it("a past job's State is tried as 'Oregon' and as 'OR'", () => {
    expect(jobValues("state", HISTORY.work[0], { question: "State/Province", hints: {} })).toEqual(["OR", "Oregon"]);
  });
});

describe("a page that changes while it's filled", () => {
  /** The State list switches on once a Country is chosen; a new State empties the City (Dayforce). */
  function cascade() {
    const doc = parse(`<form>
      <label for="co">Country</label><select id="co" aria-required="true"><option value=""></option><option>Canada</option><option>United States</option></select>
      <label for="st">State/Province</label><select id="st" aria-required="true" disabled><option value=""></option><option>Oregon</option><option>Washington</option></select>
      <label for="ci">City</label><input id="ci" aria-required="true">
    </form>`);
    const co = doc.querySelector("#co");
    const st = doc.querySelector("#st");
    const ci = doc.querySelector("#ci");
    co.addEventListener("change", () => setTimeout(() => (st.disabled = !co.value), 50));
    st.addEventListener("change", () => setTimeout(() => (ci.value = ""), 50));
    return doc;
  }

  it("a box switched on by an earlier answer is filled, and a City the page emptied is put back (1e1b1eae)", async () => {
    const doc = cascade();
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.querySelector("#co").selectedOptions[0].textContent).toBe("United States");
    expect(doc.querySelector("#st").selectedOptions[0].textContent).toBe("Oregon");
    expect(doc.querySelector("#ci").value).toBe("Harborview");
    expect(s.report().need_you).toEqual([]);
  });

  it("a section saved off the page still counts as filled, with nothing to show or undo (9612f513)", async () => {
    const doc = parse(`<form>
      <section id="pi"><label for="fn">First Name</label><input id="fn"><label for="ln">Last Name</label><input id="ln"></section>
      <section><label for="ci">City</label><input id="ci"><label for="zp">Zip / Postal Code</label><input id="zp"></section>
    </form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(s.report().entries).toHaveLength(4);
    // Dayforce's Update: the section becomes a summary.
    doc.querySelector("#pi").innerHTML = "<p>Sam Rivera</p>";
    const entries = s.report().entries;
    expect(entries).toHaveLength(4);
    expect(entries.filter((e) => e.saved).map((e) => [e.label, e.can_undo])).toEqual([
      ["First Name", false],
      ["Last Name", false],
    ]);
  });

  it("a saved section's City is never taken for the empty City under another heading (1e1b1eae)", async () => {
    const doc = parse(`<form>
      <section><label for="em">Email Address</label><input id="em" aria-required="true"></section>
      <section id="pi"><label for="ci">City</label><input id="ci" aria-required="true"><label for="zp">Zip / Postal Code</label><input id="zp" aria-required="true"></section>
      <section><h2>Education History</h2><label for="sc">School</label><input id="sc"><label for="ec">City</label><input id="ec"></section>
    </form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.querySelector("#ci").value).toBe("Harborview");
    expect(doc.querySelector("#ec").value).toBe("");
    doc.querySelector("#pi").innerHTML = "<p>Harborview, OR</p>";
    const r = s.report();
    expect(r.need_you).toEqual([]);
    expect(r.entries.filter((e) => e.saved).map((e) => e.label)).toEqual(["City", "Zip / Postal Code"]);
  });
});
