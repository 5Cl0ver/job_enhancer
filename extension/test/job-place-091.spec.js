// @vitest-environment happy-dom
// Spec 091, climb round 1: the profile's work authorization is about the
// profile's own country. Seen written on live pages (0.98.0 and 0.99.0):
//   "Are you legally authorized to live and work in Greece?"            → Yes
//   "…legal right to work in the country where this job is located?"    → Yes  (Munich)
//   "…require our support with your work authorization in the country
//    where this job is located?"                                         → No   (Munich)
//   "…authorised to work in any of the countries mentioned above…
//    without visa sponsorship?"                                          → Yes  (Stockholm)
// A blank or a card is right there; a fill never is. Made-up applicant.
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { otherCountry } from "../src/autofill/classify/choiceSafety.js";
import { jobCountry, readJobPlace } from "../src/autofill/classify/jobPlace.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";

const PROFILE = { first_name: "Wren", last_name: "Calloway", country: "United States", authorized_to_work: true, requires_sponsorship: false };
const copy = (jobPlace) => ({ values: profileValues(PROFILE, "wren@example.com", new Date("2026-12-24T12:00:00")), answers: [], taught: [], jobPlace });
const yesNo = [{ label: "Yes" }, { label: "No" }];
const box = (question, kind = "radio", options = yesNo) => ({ id: "b", key: normalizeQuestion(question), question, kind, options, hints: {} });

const HERE = { place: "IT Support Engineer · Denver, CO", lang: "en", host: "job-boards.example.com" };
const STOCKHOLM = { place: "Backend Engineer · Stockholm", lang: "en", host: "jobs.example.com" };
const MUNICH = { place: "Account Executive · Munich", lang: "en", host: "example.jobs.example.de" };
const NOT_SAID = { place: "Customer Support Specialist", lang: "en", host: "jobs.example.com" };

describe("another country named in the question", () => {
  it.each(["Greece", "Sweden", "Norway", "Portugal", "New Zealand", "South Africa", "the Philippines", "the United Arab Emirates"])("%s is not the United States", (c) => {
    expect(otherCountry(`Are you legally authorized to live and work in ${c}?`, "United States")).toBe(true);
  });
  it("never filled, on any page", () => {
    for (const at of [HERE, NOT_SAID, undefined]) {
      const d = resolve(box("Are you legally authorized to live and work in Greece?"), copy(at));
      expect(d.skip).toBe("unknown");
      expect(d.values).toBeUndefined();
      expect(d.offer).toBeUndefined();
    }
  });
  it("a U.S. state that shares a country's name is still the United States", () => {
    expect(otherCountry("Are you authorized to work in the United States (Atlanta, Georgia office)?", "United States")).toBe(false);
  });
  it("a name that is also a word counts only as written", () => {
    expect(otherCountry("Would you eat turkey with us and are you authorized to work?", "United States")).toBe(false);
    expect(otherCountry("Are you authorized to work in Turkey?", "United States")).toBe(true);
  });
});

describe("where the page says its job is", () => {
  it.each([
    [{ place: "Denver, CO" }, "mine"],
    [{ place: "Remote - United States" }, "mine"],
    [{ place: "San Francisco or New York" }, "mine"],
    [{ place: "", codes: ["US"] }, "mine"],
    [{ place: "Stockholm" }, "other"],
    [{ place: "HOUSE OF PRODUCT & ENGINEERING · STOCKHOLM · HYBRID" }, "other"],
    [{ place: "Athens, Attica, Greece" }, "other"],
    [{ place: "Munich, DE" }, "other"],
    [{ place: "", codes: ["SE"] }, "other"],
    [{ place: "Athens, GA" }, "mine"],
    [{ place: "Dublin, OH" }, "mine"],
    [{ place: "New York, NY; London" }, "maybe_other"],
    [{ place: "Toronto, CA" }, "other"],
    [{ place: "Sales lead", lang: "sv" }, "maybe_other"],
    [{ place: "Sales lead", lang: "en-US", host: "jobs.example.de" }, "maybe_other"],
    [{ place: "Sales lead", lang: "en", host: "jobs.example.co" }, "unknown"],
    [null, "unknown"],
  ])("%j → %s", (at, want) => {
    expect(jobCountry(at, "united states")).toBe(want);
  });
  it("reads a posting's own address, heading and language", () => {
    const win = new Window({ url: "https://jobs.example.com/jobs/1/applications/new" });
    win.document.write(
      '<html lang="en"><head><title>Backend Engineer</title><script type="application/ld+json">{"@type":"JobPosting","title":"Backend Engineer","jobLocation":{"@type":"Place","address":{"addressLocality":"Stockholm","addressCountry":"SE"}}}</script></head><body><div><h1>Backend Engineer</h1><span>Engineering</span></div><form><label>Location (City)<input></label></form></body></html>',
    );
    const at = readJobPlace(win.document);
    expect(at.codes).toEqual(["SE"]);
    expect(at.place).toContain("Stockholm");
    expect(jobCountry(at, "united states")).toBe("other");
  });
});

describe("a legal question that names no country", () => {
  const JOB = "Do you currently have the legal right to work in the country where this job is located?";
  const SUPPORT = "Will you now or in the future require our support with your work authorization in the country where this job is located?";
  const ABOVE = "Are you authorised to work in any of the countries mentioned above (i.e. your current or preferred location) without visa sponsorship?";
  const PLAIN = "Are you legally authorized to work?";
  const SPONSOR = "Will you now or in the future require visa sponsorship for employment?";

  it.each([JOB, SUPPORT, ABOVE, PLAIN, SPONSOR])("a job in another country: never filled, never offered (%s)", (q) => {
    for (const at of [STOCKHOLM, { place: "Athens, Attica, Greece" }]) {
      const d = resolve(box(q), copy(at));
      expect(d.values).toBeUndefined();
      expect(d.skip).toBe("unknown");
      expect(d.offer).toBeUndefined();
    }
  });
  it.each([JOB, SUPPORT, PLAIN, SPONSOR])("a foreign town the page names beats the site's address (%s)", (q) => {
    expect(resolve(box(q), copy(MUNICH)).values).toBeUndefined();
  });
  it.each([JOB, SUPPORT, ABOVE, PLAIN])("only a weak sign of another country (the site's address, its language): a card, never a fill (%s)", (q) => {
    const d = resolve(box(q), copy(q === PLAIN ? { place: "Sales lead", lang: "sv", host: "jobs.example.com" } : { place: "Sales lead", lang: "en", host: "jobs.example.de" }));
    expect(d.values).toBeUndefined();
    expect(d.skip).toBe("unknown");
    expect(["Yes", "No"]).toContain(d.offer);
  });
  it.each([
    [JOB, "Yes"],
    [SUPPORT, "No"],
    [PLAIN, "Yes"],
    [SPONSOR, "No"],
    ["Are you legally authorized to work in the country where you are applying?", "Yes"],
  ])("a job in the profile's country fills as before (%s)", (q, want) => {
    expect(resolve(box(q), copy(HERE)).values).toEqual([want]);
  });
  it.each([
    [PLAIN, "Yes"],
    [SPONSOR, "No"],
    [JOB, "Yes"],
  ])("a page that says nothing about its place fills as before (%s)", (q, want) => {
    expect(resolve(box(q), copy(NOT_SAID)).values).toEqual([want]);
  });
  it("a question about where the person lives now is the profile's, wherever the job is", () => {
    const d = resolve(box("Will you now or in the future require sponsorship for a visa to remain in your current location?"), copy({ place: "Remote, United Kingdom" }));
    expect(d.values).toEqual(["No"]);
  });
  it("the heading's block is read, never the form under it", () => {
    const win = new Window({ url: "https://jobs.example.com/apply" });
    win.document.write('<html lang="en"><body><div><h1>Retail Systems Analyst</h1><form><label>Can you legally work in Canada?<input type="radio" name="c"></label></form></div></body></html>');
    expect(jobCountry(readJobPlace(win.document), "united states")).toBe("unknown");
  });
  it("a question that names the profile's country fills wherever the page is", () => {
    expect(resolve(box("Are you legally authorized to work in the United States?"), copy(STOCKHOLM)).values).toEqual(["Yes"]);
  });
});

describe("a relocation question that hangs on another box's answer", () => {
  const mine = () => ({ ...copy(HERE), values: profileValues({ ...PROFILE, willing_to_relocate: false }, "wren@example.com", new Date("2026-12-24T12:00:00")) });
  const three = [{ label: "Yes" }, { label: "No" }, { label: "I'm already in NYC" }];
  it.each(["If you answered no to the above question, are you open to relocating?"])("is offered on a card, never written (%s)", (q) => {
    const d = resolve(box(q, "radio", three), mine());
    expect(d.values).toBeUndefined();
    expect(d.offer).toBe("No");
  });
  it("a plain one fills as before", () => {
    expect(resolve(box("Are you willing to relocate?"), mine()).values).toEqual(["No"]);
  });
});

describe("work authorization with descriptive choices (091)", () => {
  const LIST = [{ label: "Yes, no restriction." }, { label: "Yes, but I will need sponsorship in the future." }, { label: "No, I need sponsorship now." }];
  const Q = "Are you legally authorised to work full-time in the country where this job is based?";
  it("authorized and no sponsorship needed: the one Yes with no restriction", () => {
    expect(resolve(box(Q, "select", LIST), copy(HERE)).values).toEqual(["Yes, no restriction."]);
  });
  it("needs sponsorship, or not known: the user's", () => {
    for (const needs of [true, null]) {
      const c = { ...copy(HERE), values: profileValues({ ...PROFILE, requires_sponsorship: needs }, "wren@example.com", new Date("2026-12-24T12:00:00")) };
      expect(resolve(box(Q, "select", LIST), c).values).toBeUndefined();
    }
  });
  it("a job in another country: the user's", () => {
    expect(resolve(box(Q, "select", LIST), copy(STOCKHOLM)).values).toBeUndefined();
  });
});
