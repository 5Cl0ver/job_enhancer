// @vitest-environment happy-dom
// Spec 091, the PR review's blockers, each seen failing first:
// 1. a numbers-only box that is NOT a phone had "75000.00" run together into
//    7500000 (and a range, years, a ZIP+4 too) and called filled;
// 2. "Company website" was written into "Indeed Website" / "LinkedIn
//    Careers" (a job board is never the company's own site), and a bare
//    "<Name> Website" with the company not known here was filled, not offered;
// 3. admin's "carry_091" switch reached nothing in Job Catcher.
// Made-up applicant and companies.
import { describe, expect, it } from "vitest";
import { collectFields } from "../src/autofill/scan.js";
import { writeField } from "../src/autofill/widgets.js";
import { companySitePick } from "../src/autofill/classify/meaningLibrary.js";
import { carryOn } from "../src/autofill/classify/precedence.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve, sensitivePick } from "../src/autofill/resolve.js";
import { whyLine } from "../panel/src/lib/quickCards";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const opts = (...labels) => labels.map((label) => ({ label }));

describe("a numbers-only box that is not a phone", () => {
  it.each([
    ["Desired salary", "75000.00"],
    ["Desired salary", "50000-60000"],
    ["Years worked", "2019-2024"],
    ["ZIP code", "97201-1234"],
  ])("%s: %s is never run together into another number", async (label, value) => {
    const doc = parse(`<form><label for="n">${label}</label><input id="n" type="number"></form>`);
    const field = collectFields(doc, { visible: () => true }).find((f) => f.el.id === "n");
    await writeField(field, [value]);
    const held = doc.getElementById("n").value;
    expect(held).not.toBe(value.replace(/\D/g, ""));
  });
  it("a phone box still gets the number's digits", async () => {
    for (const html of [`<label for="n">Phone Number</label><input id="n" type="number" placeholder="Type here...">`, `<label for="n">Mobile</label><input id="n" type="number">`, `<label for="n">Contact number</label><input id="n" type="number" autocomplete="tel-national">`, `<label for="n">Number</label><input id="n" name="applicant_phone" type="number">`]) {
      const doc = parse(`<form>${html}</form>`);
      const field = collectFields(doc, { visible: () => true }).find((f) => f.el.id === "n");
      const res = await writeField(field, ["(503) 555-0142"]);
      expect(doc.getElementById("n").value).toBe("5035550142");
      expect(res.ok).toBe(true);
    }
  });
});

const PROFILE = { first_name: "Wren", last_name: "Calloway", country: "United States", how_heard: "Company website" };
const copy = (company = "", more = {}) => ({ values: profileValues(PROFILE, "wren@example.com", new Date("2026-12-24T12:00:00")), answers: [], taught: [], company, ...more });
const box = (kind, options = [], el = undefined) => ({ id: "b", key: "how did you hear about us", question: "How did you hear about us?", kind, options, hints: {}, ...(el ? { el } : {}) });
const BOARDS = [
  opts("Indeed Website", "LinkedIn", "Employee Referral", "Other"),
  opts("Glassdoor Website", "Job Fair", "Recruiter", "Other"),
  opts("LinkedIn Careers", "Friend", "Other"),
  opts("Google Careers", "Referral", "Other"),
  opts("Monster Website", "Newspaper", "Walk-in"),
  opts("Craigslist Website", "Sign", "Walk-in"),
  opts("Handshake Careers", "Professor", "Other"),
  opts("Facebook Page", "Friend", "Other"),
];

describe("a job board is never the company's own site", () => {
  it.each(BOARDS)("%#: never filled, never offered", (...options) => {
    expect(companySitePick("Company website", options, "")).toBe(-1);
    for (const kind of ["select", "radio", "checkbox_list"]) {
      const d = resolve(box(kind, options), copy());
      expect(d.values).toBeUndefined();
      expect(d.hint).toBeUndefined();
    }
    const drawn = resolve(box("combobox", [], { tagName: "DIV" }), copy());
    expect(drawn.pick(options)).toBe(-1);
    const typed = resolve(box("combobox", [], { tagName: "INPUT" }), copy());
    expect(typed.lastPick(options)).toBe(-1);
  });
  const NAMED = opts("Northwind Website", "Job Board: LinkedIn", "Employee Referral", "Other");
  it("'<Name> Website', the company not known here: never written", () => {
    const d = resolve(box("select", NAMED), copy());
    expect(d.values).toBeUndefined();
    expect(d.skip).toBe("unknown");
    expect(resolve(box("combobox", [], { tagName: "DIV" }), copy()).pick(NAMED)).toBe(-1);
  });
  it("the name in this page's own address: this page's company, filled to check", () => {
    for (const where of [{ site: "jobs.lever.co/northwind", host: "jobs.lever.co" }, { site: "northwind.jobs.personio.de", host: "northwind.jobs.personio.de" }, { site: "careers.northwind.com", host: "careers.northwind.com" }]) {
      const d = resolve(box("radio", NAMED), copy("", where));
      expect(d.values).toEqual(["Northwind Website"]);
      expect(d.check).toBeTruthy();
      expect(resolve(box("combobox", [], { tagName: "DIV" }), copy("", where)).pick(NAMED)).toBe(0);
    }
    // Another company's board, or a board's own name in the address: never.
    expect(resolve(box("radio", NAMED), copy("", { site: "jobs.lever.co/southwind", host: "jobs.lever.co" })).values).toBeUndefined();
    expect(resolve(box("radio", BOARDS[0]), copy("", { site: "indeed.com", host: "www.indeed.com" })).values).toBeUndefined();
    expect(resolve(box("radio", opts("Lever Website", "Friend", "Other")), copy("", { site: "jobs.lever.co/northwind", host: "jobs.lever.co" })).values).toBeUndefined();
  });
  it("this page's own company, by name: still filled, to check", () => {
    const d = resolve(box("select", NAMED), copy("Northwind Labs, Inc."));
    expect(d.values).toEqual(["Northwind Website"]);
    expect(d.check).toBeTruthy();
    expect(resolve(box("combobox", [], { tagName: "DIV" }), copy("Northwind")).pick(NAMED)).toBe(0);
    // "Careers page" needs no name.
    expect(resolve(box("select", opts("Career Page", "LinkedIn", "Other")), copy()).values).toEqual(["Career Page"]);
  });
});

describe("admin's carry switch reaches Job Catcher", () => {
  it("on unless the bundle says off", () => {
    expect(carryOn({})).toBe(true);
    expect(carryOn({ carry091: true })).toBe(true);
    expect(carryOn({ carry091: false })).toBe(false);
  });
  it("off: a gender choice worded another way is left, as before 0.99.0", () => {
    const list = opts("Man", "Woman", "Non-binary", "I prefer not to say");
    const on = sensitivePick(["Male"], list, "gender", "Gender");
    const off = sensitivePick(["Male"], list, "gender", "Gender", false);
    expect(on).toBe(0);
    expect(off).toBe(-1);
  });
  it("off: no relocate card", () => {
    const f = { id: "r", key: "relocate", question: "If you are not currently in the Bay Area, are you willing to relocate near our office?", kind: "radio", options: opts("Yes", "No"), hints: {} };
    const values = { ...copy().values, willing_to_relocate: ["Yes"] };
    const on = resolve(f, { ...copy(), values });
    const off = resolve(f, { ...copy(), values, carry091: false });
    expect(on.offer).toBe("Yes");
    expect(off.offer).toBeUndefined();
    expect(off.values).toBeUndefined();
  });
});

describe("the how-heard line never contradicts its own card", () => {
  const NOTE = "Where you found this job isn't known here: yours to pick.";
  it("an earlier answer on offer: the card says it, the bare line is dropped", () => {
    expect(whyLine({ key: "how_heard", note: NOTE, hint: { how: "kept", answer: "Careers Page" } })).toBe("");
    expect(whyLine({ key: "how_heard", note: NOTE, once: { value: "Careers Page" } })).toBe("");
    expect(whyLine({ note: NOTE, once: { value: "Careers Page" } })).toBe("");
  });
  it("an earlier answer no choice here says: it is said, with what to do", () => {
    const line = whyLine({ key: "how_heard", note: NOTE, earlier: "Careers Page" });
    expect(line).toContain("You said “Careers Page” before");
    expect(line).toContain("pick the one that means it");
    expect(line).not.toContain("isn't known here");
  });
  it("nothing earlier: its own line; any other question keeps its note", () => {
    expect(whyLine({ key: "how_heard", note: NOTE })).toBe(NOTE);
    expect(whyLine({ key: "desired_salary", note: "Your saved pay is outside this job's range.", hint: { how: "near", answer: "75000" } })).toBe("Your saved pay is outside this job's range.");
    expect(whyLine({})).toBe("");
  });
});
