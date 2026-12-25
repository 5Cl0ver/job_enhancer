// Spec 091, climb round 1: "How did you hear about us?" answered "Company
// website" on one site is the next site's "Careers Website", "Career Site",
// "Career Page", "<Company> Careers Site" or "<Company> Website". Missed live
// on seven lists (0.99.0): a tick-all list and a list searched by typing
// looked for the answer's own words only. Made-up companies.
import { describe, expect, it } from "vitest";
import { companySitePick } from "../src/autofill/classify/meaningLibrary.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";

const opts = (...labels) => labels.map((label) => ({ label }));
const PROFILE = { first_name: "Wren", last_name: "Calloway", country: "United States", how_heard: "Company website" };
const copy = (company = "") => ({ values: profileValues(PROFILE, "wren@example.com", new Date("2026-12-24T12:00:00")), answers: [], taught: [], company });
const box = (kind, options = [], el = undefined) => ({ id: "b", key: "how did you hear about us", question: "How did you hear about us?", kind, options, hints: {}, ...(el ? { el } : {}) });

const TICKS = opts("Careers Website", "LinkedIn", "Twitter", "Glassdoor", "Indeed", "Northwind Blog", "Conference or Event", "Other");
const SEARCHED = opts("LinkedIn", "Social Media (Twitter, Facebook, etc.)", "Glassdoor", "Indeed", "Our Blog: The Signal", "Press", "In Person Event", "Career Site", "Northwind Recruiter", "Referral from Northwind Employee", "Other");
const NAMED = opts("Northwind Website", "Job Board: LinkedIn", "Industry Conference or Event", "University Career Fair", "Employee Referral", "Social Media (e.g. Instagram, TikTok)", "Other");

describe("the company's own site, however a list words it", () => {
  it.each([
    [opts("Career Page", "Referral", "LinkedIn", "Glassdoor", "Other"), 0],
    [opts("Northwind Careers Site", "LinkedIn", "Other Job Board", "Referral", "Other"), 0],
    [NAMED, 0],
    [opts("Search Engine (Google, Yahoo etc)", "Referred by a friend or colleague", "Northwind Website", "Northwind Newsletter", "Job Board (Indeed etc)", "Other"), 2],
  ])("%#: its one choice, the company's name known or not", (options, want) => {
    expect(companySitePick("Company website", options, "")).toBe(want);
    expect(companySitePick("Company website", options, "Northwind Labs, Inc.")).toBe(want);
  });
  it("never some other kind of site, never one of two", () => {
    expect(companySitePick("Company website", opts("Other website", "Job website", "University website", "LinkedIn"), "")).toBe(-1);
    expect(companySitePick("Company website", opts("Northwind Website", "Career Page", "LinkedIn"), "")).toBe(-1);
    expect(companySitePick("LinkedIn", NAMED, "")).toBe(-1);
  });
});

describe("the profile's usual answer in a list", () => {
  it("a tick-all list: the list's own choice for it", () => {
    const d = resolve(box("checkbox_list", TICKS), copy("Northwind"));
    expect(d.values).toEqual(["Careers Website"]);
    expect(d.check).toBeTruthy(); // "check it fits": it may be another job's source
  });
  it("a tick-all list with no choice for it: left", () => {
    expect(resolve(box("checkbox_list", opts("LinkedIn", "Indeed", "Other")), copy()).values).toBeUndefined();
  });
  it("a list searched by typing: read by meaning once the search found nothing", () => {
    const d = resolve(box("combobox", [], { tagName: "INPUT" }), copy());
    expect(d.values).toEqual(["Company website"]);
    expect(d.pick).toBeUndefined(); // the typing comes first
    expect(d.lastPick(SEARCHED)).toBe(7);
    expect(d.lastPick(opts("LinkedIn", "Indeed", "Other"))).toBe(-1);
  });
  it("a list that opens on click: its chooser knows the company's site too", () => {
    const d = resolve(box("combobox", [], { tagName: "DIV" }), copy());
    expect(d.pick(opts("Career Page", "Referral", "LinkedIn", "Other"))).toBe(0);
    // (091 review) "<Name> Website" is filled only for this page's own
    // company; the name not known here, it is never picked by itself.
    expect(d.pick(NAMED)).toBe(-1);
    expect(resolve(box("combobox", [], { tagName: "DIV" }), copy("Northwind")).pick(NAMED)).toBe(0);
  });
});
