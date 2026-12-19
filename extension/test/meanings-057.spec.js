// Spec 057 (J2): questions read by MEANING. Clean reading (numbers, "Note:"
// blocks), the meaning library with negation, one answer path for lone ticks,
// option picking by meaning, citizenship and where the user lives, how-heard
// from the profile as "check this", a select-all list by its outer legend,
// an answered react-select seen. Invented people and companies only.
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { cleanQuestion, yesTick } from "../src/autofill/classify/question.js";
import { heardPick, isStatusList, readMeaning, statusPick } from "../src/autofill/classify/meaningLibrary.js";
import { matchOption, normalizeQuestion } from "../src/autofill/classify/answers.js";
import { profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { sponsorshipKey } from "../src/autofill/classify/sponsorship.js";
import { BASED_IN_CHECK, FAMILY_CHECK, HEARD_CHECK, resolve } from "../src/autofill/resolve.js";
import { collectFields } from "../src/autofill/scan.js";
import { answeredSelect } from "../src/autofill/visible.js";

const PROFILE = {
  first_name: "Wren",
  last_name: "Calloway",
  city: "Harborview",
  state: "OR",
  country: "United States",
  authorized_to_work: true,
  requires_sponsorship: false,
  willing_to_relocate: false,
  over_18: true,
  citizen: true,
  how_heard: "LinkedIn",
};
const HISTORY = { work: [{ company: "Brightwater Logistics", title: "Support Analyst" }] };
const values = (p = PROFILE) => profileValues(p, "wren@example.com", new Date("2026-12-07T12:00:00"), HISTORY);
const copyOf = (extra = {}) => ({ values: values(), answers: [], history: HISTORY, ...extra });
const opts = (...labels) => labels.map((label) => ({ label }));
const field = (question, kind = "radio", options = kind === "radio" || kind === "select" ? opts("Yes", "No") : []) => ({
  question,
  kind,
  options,
  key: normalizeQuestion(question),
  hints: {},
});
const key = (q, kind = "radio") => profileKeyFor(field(q, kind));

describe("clean question reading", () => {
  it("drops the number in front and a Note: block after", () => {
    expect(cleanQuestion("4) Are you 18 or older?")).toBe("Are you 18 or older?");
    expect(cleanQuestion("Q3. Do you need sponsorship?")).toBe("Do you need sponsorship?");
    expect(cleanQuestion("(12) Will you relocate?")).toBe("Will you relocate?");
    expect(cleanQuestion("11) Do you require a visa? NOTE: Individuals on a student visa should answer “Yes”.")).toBe("Do you require a visa?");
    expect(cleanQuestion("Note: answer for the U.S. Are you authorized to work?")).toBe("Are you authorized to work?");
  });

  it("never a number that is part of the question", () => {
    expect(cleanQuestion("18 or older?")).toBe("18 or older?");
    expect(cleanQuestion("3.5 GPA or higher?")).toBe("3.5 GPA or higher?");
  });

  it("learning keys ignore the number: '4) …' and '…' are one question", () => {
    expect(normalizeQuestion("4) Can you lift 50 lbs?")).toBe(normalizeQuestion("Can you lift 50 lbs?"));
  });

  it("reads iCIMS' 'Yes' in front of a lone tick's question", () => {
    expect(yesTick("Yes Are you legally authorized to work in the United States?")).toEqual({ question: "Are you legally authorized to work in the United States?" });
    expect(yesTick("Yes, I agree")).toBeNull();
    expect(yesTick("I am 18 or older")).toBeNull();
  });
});

describe("the meaning library", () => {
  it("many wordings of each meaning", () => {
    for (const q of ["Are you eighteen years of age or older?", "Are you at least 18?", "Are you of legal working age?", "Are you older than 18?"]) expect(key(q), q).toBe("over_18");
    for (const q of ["Do you have authorization to work in the U.S.?", "Are you lawfully permitted to work in the US?", "Do you have the legal right to work in the United States?"]) expect(key(q), q).toBe("authorized_to_work");
    for (const q of ["Are you a U.S. citizen?", "Do you hold U.S. citizenship?", "Are you an American citizen?"]) expect(key(q), q).toBe("citizen");
    for (const q of ["Do you currently live in the US?", "Are you a resident of the United States?", "Is your primary residence in the USA?"]) expect(key(q), q).toBe("based_in_country");
    expect(key("Export control: are you a U.S. citizen, U.S. national, or lawful permanent resident?")).toBe("citizen_or_resident");
  });

  it("negations answer the other way round", () => {
    expect(key("Are you under 18 years of age?")).toBe("not_over_18");
    expect(key("Are you a non-U.S. citizen?")).toBe("not_citizen");
    expect(key("Are you based outside the United States?")).toBe("not_based_in_country");
    expect(key("Are you not authorized to work in the United States?")).toBe("not_authorized_to_work");
    expect(key("Are you unwilling to relocate?")).toBe("not_willing_to_relocate");
    expect(values()).toMatchObject({ not_over_18: ["No"], not_citizen: ["No"], not_willing_to_relocate: ["Yes"] });
  });

  it("sponsorship in other words, with its note left out", () => {
    expect(sponsorshipKey("Will you require employer support to obtain or maintain authorization to work in that country?")).toBe("requires_sponsorship");
    expect(sponsorshipKey("Do you need an employer to file an immigration petition for you?")).toBe("requires_sponsorship");
    expect(key("11) Do you now, or in the future, require Larkspur to sponsor you for a visa to work in the U.S.? NOTE: Individuals on student visas should answer “Yes” because Larkspur must file a petition.")).toBe("requires_sponsorship");
  });

  it("never the look-alikes: 21+, another person, experience, sanctions, relocation help, nearby", () => {
    expect(key("Are you 21 years of age or older?")).toBeNull();
    expect(key("Is your reference over 18?")).toBeNull();
    expect(key("Do you have experience living in the United States?")).toBeNull();
    expect(key("Are you a citizen of a country under U.S. sanctions?")).toBeNull();
    expect(key("Will you require relocation assistance?")).toBeNull();
    expect(key("Do you live within 30 miles of Harborview?")).toBeNull();
    expect(readMeaning("Have you ever been convicted of a felony?")).toMatchObject({ id: "criminal_record", user: true });
  });

  it("review: look-alikes of a legal fact are the user's, and no older rule answers them", () => {
    for (const q of [
      "Have you ever renounced your U.S. citizenship?",
      "Were you a U.S. citizen at birth?",
      "Are you a naturalized U.S. citizen?",
      "Do you intend to become a U.S. citizen?",
      "Are you a U.S. citizen only (no other citizenship)?",
      "Is your husband or wife a U.S. citizen?",
      "Is the person you are referring a U.S. citizen?",
      "Are you a U.S. citizen who has ever been convicted of a felony?",
      "Are you not a non-US citizen?",
      "Are there any restrictions on your authorization to work in the United States?",
      "Do you need work authorization to work in the United States?",
      "Will your work authorization expire within the next 12 months?",
      "Are you authorized to work in the US only on an OPT/EAD?",
      "If you are under 18, do you have a valid work permit?",
      "Are you of legal age to serve alcohol in your state?",
      "Are you currently located in Latin America?",
      "Are you currently residing in the United States on an F-1 OPT?",
      "Were you living in the United States on January 1, 2020?",
      "Would you NOT be willing to relocate to Denver?",
      "Have you relocated in the past 12 months?",
    ]) expect(key(q), q).toBeNull();
    expect(sponsorshipKey("Is it not true that you will need sponsorship?")).toBeNull();
  });

  it("review: several countries — only a Yes for the profile's own; none named — only for a U.S. profile", () => {
    const either = field("Are you a citizen of the United States or Canada?");
    expect(resolve(either, copyOf())).toMatchObject({ values: ["Yes"] });
    expect(resolve(either, copyOf({ values: values({ ...PROFILE, citizen: false }) })).values).toBeUndefined();
    const abroad = copyOf({ values: values({ ...PROFILE, country: "India", authorized_to_work: false }) });
    expect(resolve(field("Are you legally authorized to work in the country where this job is located?"), abroad).values).toBeUndefined();
  });

  it("review: 'without restriction' is authorized AND no sponsorship needed", () => {
    const q = field("Are you authorized to work for any employer in the U.S. without restriction?");
    expect(resolve(q, copyOf())).toMatchObject({ values: ["Yes"], key: "work_unrestricted" });
    expect(resolve(q, copyOf({ values: values({ ...PROFILE, requires_sponsorship: true }) }))).toMatchObject({ values: ["No"] });
  });

  it("review: the page's own 'select No if you need sponsorship' rule — No for someone who needs it", () => {
    const sponsorLater = copyOf({ values: values({ ...PROFILE, requires_sponsorship: true }) });
    const unsure = copyOf({ values: values({ ...PROFILE, requires_sponsorship: null }) });
    const helped = { ...field("Are you authorized to work in the U.S.?"), hints: { help: "If you are on OPT or will need H-1B sponsorship in the future, select No." } };
    for (const q of [
      helped,
      field("Are you authorized to work in the U.S.? Note: if you will need H-1B sponsorship in the future, select No."),
      field("Are you authorized to work in the U.S.? (If you will require sponsorship now or in the future, answer No.)"),
      field("Are you legally authorized to work in the United States? Please answer No if you require visa sponsorship."),
    ]) {
      expect(resolve(q, sponsorLater), q.question).toMatchObject({ values: ["No"] });
      expect(resolve(q, copyOf()), q.question).toMatchObject({ values: ["Yes"] });
      expect(resolve(q, unsure).values, q.question).toBeUndefined();
    }
  });

  it("review: an age range is the user's", () => {
    expect(key("Are you under the age of 18 or over the age of 70?")).toBeNull();
    expect(key("Are you between 18 and 25 years old?")).toBeNull();
    expect(key("Are you at least 18 years old and do you have a valid driver's license?")).toBeNull();
  });

  it("review: living in the country read only from the address is 'check this'", () => {
    const q = field("Do you currently live in the United States?");
    expect(resolve(q, copyOf())).toMatchObject({ values: ["Yes"], check: BASED_IN_CHECK });
    expect(resolve(q, copyOf({ values: values({ ...PROFILE, based_in_country: true }) })).check).toBeUndefined();
  });

  it("a status list is read as one, a plain Yes/No is not", () => {
    expect(readMeaning("Work authorization status", "select", opts("U.S. Citizen", "Permanent Resident", "Visa holder"))).toMatchObject({ key: "work_auth_status" });
    expect(isStatusList(opts("Yes", "No"))).toBe(false);
    expect(readMeaning("Work authorization status", "select", opts("Yes", "No"))?.key).not.toBe("work_auth_status");
  });
});

describe("picking a choice by meaning", () => {
  it("a citizen's one status choice; never a non-citizen's or another country's", () => {
    const v = values();
    expect(statusPick(v, opts("U.S. Citizen", "Permanent Resident", "Other"))).toBe(0);
    expect(statusPick(v, opts("Non-citizen", "Citizen or National", "Visa"))).toBe(1);
    expect(statusPick(v, opts("Canadian citizen", "U.S. citizen"))).toBe(1);
    expect(statusPick(v, opts("Citizen", "Citizen of another country"))).toBe(-1);
    expect(statusPick(values({ ...PROFILE, citizen: false }), opts("U.S. Citizen", "Permanent Resident"))).toBe(-1);
  });

  it("how-heard: the source itself, else the one Job Board / Social Media choice", () => {
    expect(heardPick("LinkedIn", opts("Indeed", "LinkedIn"), matchOption)).toBe(1);
    expect(heardPick("LinkedIn", opts("Company Website", "Online Job Board", "Referral"), matchOption)).toBe(1);
    expect(heardPick("LinkedIn", opts("Company Website", "Social Media", "Referral"), matchOption)).toBe(1);
    expect(heardPick("Indeed", opts("Company Website", "Social Media"), matchOption)).toBe(-1);
    expect(heardPick("LinkedIn", opts("Job Board", "Internet Job Board"), matchOption)).toBe(-1);
    expect(heardPick("A friend", opts("Job Board", "Referral"), matchOption)).toBe(-1);
  });
});

describe("one answer path for every kind of box", () => {
  it("a lone tick that states a profile fact: ticked for Yes, left for No", () => {
    expect(resolve(field("I am at least 18 years old", "checkbox"), copyOf())).toMatchObject({ values: ["Yes"], key: "over_18" });
    expect(resolve(field("Yes Are you legally authorized to work in the United States?", "checkbox"), copyOf())).toMatchObject({ values: ["Yes"], key: "authorized_to_work" });
    expect(resolve(field("I am willing to relocate", "checkbox"), copyOf())).toMatchObject({ skip: "unknown", quiet: true });
    // An agreement stays the user's; a tick about Canada isn't the profile's.
    expect(resolve(field("I confirm I am 18 years of age or older", "checkbox"), copyOf())).toMatchObject({ skip: "consent" });
    expect(resolve(field("I am legally authorized to work in Canada", "checkbox"), copyOf()).values).toBeUndefined();
  });

  it("citizenship and where the user lives come from the profile; living there from the address when unsaid", () => {
    expect(resolve(field("Are you a U.S. citizen?"), copyOf())).toMatchObject({ values: ["Yes"], key: "citizen" });
    expect(resolve(field("Are you currently based in the United States?", "select"), copyOf())).toMatchObject({ values: ["Yes"], key: "based_in_country" });
    expect(resolve(field("Are you a U.S. citizen?"), copyOf({ values: values({ ...PROFILE, citizen: null }) })).skip).toBeTruthy();
    expect(resolve(field("Are you a citizen of Canada?"), copyOf()).values).toBeUndefined();
    // 090 local run (Alex: a citizen, no country saved): "Are you a Singapore
    // citizen?" was filled Yes. With no country on the profile, a citizen's Yes
    // is the United States' only (the same as a question that names none).
    const noCountry = copyOf({ values: values({ ...PROFILE, country: "" }) });
    expect(resolve(field("Are you a Singapore citizen?"), noCountry).values).toBeUndefined();
    expect(resolve(field("Are you a citizen of Canada?"), noCountry).values).toBeUndefined();
    expect(resolve(field("Are you legally authorized to work in Singapore?"), noCountry).values).toBeUndefined();
    expect(resolve(field("Are you a U.S. citizen?"), noCountry)).toMatchObject({ values: ["Yes"], key: "citizen" });
    // A citizen OR a permanent resident: Yes for a citizen, the user's otherwise.
    const either = field("Are you a U.S. citizen or lawful permanent resident?");
    expect(resolve(either, copyOf())).toMatchObject({ values: ["Yes"] });
    expect(resolve(either, copyOf({ values: values({ ...PROFILE, citizen: false }) })).values).toBeUndefined();
  });

  it("how-heard: the job's board, else the profile's answer as 'check this'", () => {
    const q = field("How did you hear about us?", "select", opts("Company Website", "Job Board", "Referral"));
    expect(resolve(q, copyOf())).toMatchObject({ values: ["Job Board"], check: HEARD_CHECK });
    expect(resolve(q, copyOf({ foundOn: "Indeed" }))).toMatchObject({ values: ["Job Board"] });
    expect(resolve(q, copyOf({ foundOn: "Indeed" })).check).toBeUndefined();
  });

  it("worked here before: a company's family from the résumé, as 'check this'", () => {
    expect(resolve(field("Have you ever been employed by Larkspur or any of its subsidiaries?"), copyOf())).toMatchObject({ values: ["No"], source: "history", check: FAMILY_CHECK });
    expect(resolve(field("Have you previously worked at or consulted for Larkspur?"), copyOf())).toMatchObject({ values: ["No"], source: "history" });
    expect(resolve(field("Have you ever worked for Brightwater Logistics or its affiliates?"), copyOf())).toMatchObject({ values: ["Yes"] });
  });
});

describe("reading the page", () => {
  const doc = (html) => {
    const w = new Window({ url: "https://larkspur.wd1.myworkdayjobs.com/en-US/careers/job/apply" });
    w.document.write(`<!doctype html><html><body><form>${html}</form></body></html>`);
    return w.document;
  };

  it("a select-all list is one question, read by the legend on the fieldset around it", () => {
    const d = doc(`<div data-automation-id="formField-q6"><fieldset><legend><p><b>6)</b><b> If hired, do you intend to (select all that apply):</b></p></legend><div><fieldset data-automation-id="q6-CheckboxGroup"><div><input id="a" type="checkbox"><label for="a">Keep a second job?</label></div><div><input id="b" type="checkbox"><label for="b">Neither</label></div></fieldset></div></fieldset></div>`);
    const fields = collectFields(d, { visible: () => true });
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ kind: "checkbox_list" });
    expect(fields[0].question).toMatch(/If hired, do you intend to/);
  });

  it("reads a box's help line: aria-describedby, or one in its own part of the page", () => {
    const d = doc(`<fieldset><legend>Are you authorized to work in the U.S.?</legend><p class="help-text">If you need sponsorship, select No.</p><div><input type="radio" id="y" name="a"><label for="y">Yes</label></div><div><input type="radio" id="n" name="a"><label for="n">No</label></div></fieldset><div><label for="t">Phone</label><span id="t-hint">Digits only</span><input id="t" aria-describedby="t-hint"></div>`);
    const fields = collectFields(d, { visible: () => true });
    expect(fields.find((f) => f.kind === "radio").hints.help).toBe("If you need sponsorship, select No.");
    expect(fields.find((f) => f.kind === "text").hints.help).toBe("Digits only");
  });

  it("an answered react-select counts as on screen; an empty one doesn't", () => {
    const d = doc(`<div class="select__control"><div class="select__single-value">No</div><input id="a" role="combobox"></div><div class="select__control"><div class="select__placeholder">Select...</div><input id="b" role="combobox"></div>`);
    expect(answeredSelect(d.getElementById("a"))).toBe(true);
    expect(answeredSelect(d.getElementById("b"))).toBe(false);
  });
});
