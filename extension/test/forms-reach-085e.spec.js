// @vitest-environment happy-dom
// 085 E "forms it could not see": boxes the live run left silent or named
// wrongly, read from the recorded real pages (test/fixtures/085e/: structure
// real, every personal value and answer replaced, companies invented).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectFields, hasFormHere } from "../src/autofill/scan.js";
import { readField, writeField } from "../src/autofill/widgets.js";
import { fieldGuard, profileValues } from "../src/autofill/classify/profileKeys.js";
import { mapKeptAnswer } from "../src/autofill/classify/optionMatch.js";
import { resolve } from "../src/autofill/resolve.js";

const here = dirname(fileURLToPath(import.meta.url));
const load = (name) => {
  document.documentElement.innerHTML = readFileSync(join(here, "fixtures", "085e", name), "utf8").replace(/^[\s\S]*?<html[^>]*>/, "");
};
const scan = (opts = {}) => collectFields(document, { visible: () => true, ...opts });
const byQ = (fields, re) => fields.filter((f) => re.test(f.question));

describe("Pinpoint (recorded 2026-12-17)", () => {
  it("each Yes/No question is named by its own label, never the section's '3. Questions' legend", () => {
    load("pinpoint-1.html");
    const radios = scan().filter((f) => f.kind === "radio");
    expect(radios).toHaveLength(8);
    expect(radios.filter((f) => /Questions/.test(f.question))).toEqual([]);
    expect(radios.map((f) => f.question)).toContain("Are you legally authorized to work in the United States?");
    expect(radios.map((f) => f.question)).toContain("Have you ever been employed with Lakeshore Group?");
  });

  it("the react-select 'Country' is named by the label beside the whole list", () => {
    load("pinpoint-1.html");
    const country = scan().find((f) => f.kind === "combobox" && f.hints.id === "application_form[application][country]");
    expect(country.question).toBe("Country");
  });

  it("a date part on its own 'Day' / 'Month' / 'Year' caption holds nothing yet", () => {
    load("pinpoint-1.html");
    const parts = byQ(scan(), /available for employment\? - (Day|Month|Year)$/);
    expect(parts).toHaveLength(3);
    expect(parts.map((f) => readField(f))).toEqual(["", "", ""]);
  });

  it("with the answer matcher's switch on, Day / Month / Year are one date box", () => {
    load("pinpoint-1.html");
    const dates = scan({ universal: true }).filter((f) => f.kind === "date");
    expect(dates).toHaveLength(1);
    expect(dates[0].question).toBe("What date would you be available for employment?");
    expect(Object.keys(dates[0].parts).sort()).toEqual(["day", "month", "year"]);
  });

  it("the agreement to process personal information is the user's (consent), the age bracket a self-ID question", () => {
    load("pinpoint-1.html");
    const fields = scan();
    expect(fieldGuard(byQ(fields, /process your personal information/)[0])).toBe("consent");
    expect(fieldGuard(byQ(fields, /^Age Bracket$/)[0])).toBe("sensitive");
    // "Are you 18 years of age or older?" stays a profile question.
    expect(fieldGuard(byQ(fields, /18 years of age/)[0])).not.toBe("sensitive");
  });
});

describe("Jobvite's Data Consent gate (recorded 2026-12-17)", () => {
  it("its one list on the application's address is a form, and its prompt is no answer", () => {
    window.happyDOM.setURL("https://jobs.jobvite.com/quillstone/job/oAAAAAA1/apply");
    load("jobvite-gate-1.html");
    const fields = scan();
    expect(fields.map((f) => [f.kind, f.question])).toEqual([["select", "Location of Residence and Language:"]]);
    expect(hasFormHere(fields, { isApplication: () => false })).toBe(true);
    // Nothing chosen yet: the box is empty, so a press lists it ("no choice fits") instead of leaving it silent.
    expect(readField(fields[0])).toBe("");
  });

  it("…but one list anywhere else is still no form", () => {
    window.happyDOM.setURL("https://www.quillstone.example/about");
    load("jobvite-gate-1.html");
    expect(hasFormHere(scan(), { isApplication: () => false })).toBe(false);
  });
});

describe("questions that read 'Unlabelled field' (recorded 2026-12-17)", () => {
  it("Rippling: each custom question's list is named by the question above its block", () => {
    load("rippling-1.html");
    const fields = scan();
    const q = (id) => fields.find((f) => f.hints.id === id)?.question;
    expect(q("field-55")).toBe("Did a current Quillstone employee refer you to apply to our positions?");
    expect(q("field-93")).toBe("Are you legally authorized to work in the United States on a full-time basis?");
    expect(q("field-99")).toBe("Will you now or in the future require sponsorship for employment visa status?");
    // The legal-name box under a long certification: its first paragraph, a signature the user gives.
    expect(q("field-129")).toMatch(/^Type your legal name into the box below to certify/);
    expect(fieldGuard(fields.find((f) => f.hints.id === "field-129"))).toBe("consent");
    expect(fields.filter((f) => f.kind === "combobox" && !f.question)).toEqual([]);
  });

  it("JazzHR: a Yes / No pair of tick boxes is named by the label of its hidden answer", () => {
    load("jazzhr-1.html");
    const pair = scan().filter((f) => /^resumator-checkbox-2506543-/.test(f.hints.id));
    expect(pair.map((f) => f.question)).toEqual(["Are you comfortable working 100% onsite?", "Are you comfortable working 100% onsite?"]);
  });

  it("JazzHR: a Yes answer ticks the pair's 'Yes' box only, never its 'No' box (review of 085 E)", async () => {
    // The same markup as the recorded pair, asking a question the profile answers.
    document.body.innerHTML = `<form><div class="form-group"><label for="q1" class="control-label">Are you 18 years of age or older?</label><input type="hidden" id="q1" value=""><label class="checkbox" for="c1-1"><input type="checkbox" id="c1-1" value="Yes">Yes</label><label class="checkbox" for="c1-2"><input type="checkbox" id="c1-2" value="No">No</label></div></form>`;
    const P = { first_name: "Wren", over_18: true };
    const copy = { values: profileValues(P, "wren@example.com"), answers: [], profile: P };
    const [yesBox, noBox] = scan();
    expect(resolve(yesBox, copy)).toMatchObject({ key: "over_18", values: ["Yes"] });
    expect(resolve(noBox, copy).values).toBeUndefined();
    expect(resolve(noBox, copy).skip).toBeTruthy();
    // The writer never ticks a "No" box for a Yes either.
    await writeField(noBox, ["Yes"]);
    expect(noBox.el.checked).toBe(false);
  });
});

describe("known answers the live run left as cards", () => {
  const P = { first_name: "Wren", last_name: "Calloway", address_line1: "12 Ferry Lane", city: "Harborview", state: "OR", how_heard: "LinkedIn", notice_period: "2 weeks" };
  const copy = () => ({ values: profileValues(P, "wren@example.com"), answers: [], profile: P });
  const box = (q) => {
    document.body.innerHTML = `<form><label for="x">${q}</label><input id="x"></form>`;
    return scan()[0];
  };

  it("'how you heard about this opportunity' is the how-heard question", () => {
    expect(resolve(box("Please tell us how you heard about this opportunity."), copy())).toMatchObject({ key: "how_heard", values: ["LinkedIn"] });
  });

  it("'How soon would you be able to start' is the start date (the notice period when no date is kept)", () => {
    expect(resolve(box("How soon would you be able to start if offered the role?"), copy())).toMatchObject({ key: "start_date", values: ["2 weeks"] });
  });

  it("Rippling's street address under its section's note is the street address; a sentence never is", () => {
    load("rippling-1.html");
    const street = scan().find((f) => f.hints.id === "field-71");
    expect(street.question).toMatch(/mailing address Street Address$/);
    expect(resolve(street, copy())).toMatchObject({ key: "address_line1", values: ["12 Ferry Lane"] });
    expect(resolve(box("Please confirm that this is the same as your mailing address Street Address?"), copy()).skip).toBeTruthy();
    expect(resolve(box("Please enter the name of the person who referred you Email Address"), copy()).key).not.toBe("address_line1");
    // A note about somewhere else (an employer, a school): never the user's home (085 E review).
    expect(resolve(box("Please provide the information below for your most recent employer Street Address"), copy()).values).toBeUndefined();
    expect(resolve(box("Please provide the information below for the school you attended Zip Code"), copy()).values).toBeUndefined();
  });

  it("a kept 'decline' picks the list's one declining choice, whatever the other choices say", () => {
    const kept = { answer: "Decline to Self Identify", options: [], question: "" };
    const rippling = ["American Indian or Alaskan Native", "Asian", "Middle Eastern or North African", "White", "Two or more races", "Choose not to disclose"].map((label) => ({ label }));
    const greenhouse = ["Black or of African descent", "East Asian", "South Asian", "White or European", "I don't wish to answer"].map((label) => ({ label }));
    expect(mapKeptAnswer(kept, { question: "Please identify your race", kind: "race", options: rippling })?.label).toBe("Choose not to disclose");
    expect(mapKeptAnswer(kept, { question: "Race or Ethnicity", kind: "race", options: greenhouse })?.label).toBe("I don't wish to answer");
    // Two ways to decline: never a guess between them.
    const two = [...greenhouse, { label: "Prefer not to say" }];
    expect(mapKeptAnswer(kept, { question: "Race or Ethnicity", kind: "race", options: two })).toBeNull();
    // Any other kept answer: the one choice that IS its group, whole label
    // (091: a choice the table doesn't know, "Middle Eastern or North
    // African", no longer leaves "Asian" unpicked) — unless a choice the
    // mapper can't read says the group's own word ("East Asian").
    expect(mapKeptAnswer({ answer: "Asian", options: [], question: "" }, { question: "Please identify your race", kind: "race", options: rippling })?.label).toBe("Asian");
    expect(mapKeptAnswer({ answer: "Asian", options: [], question: "" }, { question: "Race or Ethnicity", kind: "race", options: [...rippling, { label: "East Asian" }] })).toBeNull();
  });
});
