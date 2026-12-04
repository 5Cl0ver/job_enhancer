// @vitest-environment happy-dom
// Spec 052 — choice questions answered right, or left for the user with a
// reason. A wrong answer is worse than a blank one. Invented applicant and
// companies only.
//   1. Eligibility vs sponsorship never swapped (SuccessFactors answered "No":
//      its radios had no <label>, and the No button took the word "Yes").
//   2. Relatives / board / worked or applied here before: never guessed Yes.
//   3. Pay: never a yearly expectation for an hourly job or outside its range.
//   4. Workday's Voluntary Disclosures: the user's sensitive choices in
//      Workday's words ("Not Declared"); agreements stay the user's.
//   6. "How many years of experience…?": the résumé's years, or a note.
//   7. SuccessFactors' read-only dropdown boxes are dropdowns.
import { describe, expect, it, vi } from "vitest";
import { matchOption } from "../src/autofill/classify/answers.js";
import { countriesIn, isTiesQuestion, otherCountry, plainYesNo } from "../src/autofill/classify/choiceSafety.js";
import { askedUnit, jobPay, payAmount, payMismatch, payText } from "../src/autofill/classify/pay.js";
import { DECLINE, profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { yearsOption, yearsSubject, yearsValue } from "../src/autofill/classify/years.js";
import { disabilityMeaning, resolve, sensitivePick, veteranMeaning } from "../src/autofill/resolve.js";
import { collectFields, groupChoiceLabels } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { parseSummary } from "../src/savedSync.js";

const parse = (html) => new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
const opts = (...labels) => labels.map((label) => ({ label }));
const PROFILE = {
  first_name: "Wren",
  last_name: "Calloway",
  country: "United States",
  authorized_to_work: true,
  requires_sponsorship: false,
  desired_salary: "95000",
};
const copyOf = (extra = {}, profile = PROFILE) => ({ values: profileValues(profile, "wren@example.com"), answers: [], taught: [], history: null, languages: [], ...extra });
const key = (q) => q.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const field = (question, kind = "radio", options = opts("Yes", "No"), extra = {}) => ({ id: "f1", question, kind, key: key(question), options, hints: {}, ...extra });
const session = (doc) => createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });

describe("1. eligibility and sponsorship are never swapped", () => {
  const AUTH = [
    "Are you legally eligible to work in the country of this job?",
    "Are you legally eligible to work in the country where this job is located?",
    "Are you authorized to work in the United States?",
    "Are you legally authorized to work in the country in which this job is located?",
    "Do you have the legal right to work in this country?",
    "Are you currently eligible for employment in the US?",
  ];
  const SPONSOR = [
    "Will you now or in the future require sponsorship for employment visa status (e.g. H-1B)?",
    "Do you require sponsorship now or in the future?",
    "Will you require visa sponsorship to work in the country of this job?",
    "Do you need a visa to work in the United States?",
    "Do you now, or will you in the future, need a visa to work here?",
    "Would you need a work visa?",
    "Will you require a work permit to work in this country?",
    "Visa sponsorship required?",
  ];
  const REVERSED = [
    "Are you eligible to work in the country of this job without a visa?",
    "Are you legally authorized to work in the U.S. without employer sponsorship?",
    "Are you able to work in the US without needing a visa now or in the future?",
  ];

  it("reads which question it is, however it's worded", () => {
    for (const q of AUTH) expect([q, profileKeyFor(field(q))]).toEqual([q, "authorized_to_work"]);
    for (const q of SPONSOR) expect([q, profileKeyFor(field(q))]).toEqual([q, "requires_sponsorship"]);
    for (const q of REVERSED) expect([q, profileKeyFor(field(q))]).toEqual([q, "no_sponsorship_needed"]);
    // Two questions in one: the user's.
    expect(profileKeyFor(field("Are you legally eligible to work in the country of this job? Will you require sponsorship?"))).toBe(null);
  });

  it("answers each one from the profile: eligible Yes, sponsorship No", () => {
    const copy = copyOf();
    for (const q of AUTH) expect([q, resolve(field(q), copy).values?.[0]]).toEqual([q, "Yes"]);
    for (const q of SPONSOR) expect([q, resolve(field(q), copy).values?.[0]]).toEqual([q, "No"]);
    for (const q of REVERSED) expect([q, resolve(field(q), copy).values?.[0]]).toEqual([q, "Yes"]);
  });

  it("names radios with no <label> by the words beside them, never the word before the next one", () => {
    const layouts = [
      `<p>Are you legally eligible to work in the country of this job?</p><input type="radio" name="a" value="1"> Yes <input type="radio" name="a" value="0"> No`,
      `<p>Are you legally eligible to work in the country of this job?</p><input type="radio" name="a" value="1"><span>Yes</span><input type="radio" name="a" value="0"><span>No</span>`,
      `<p>Are you legally eligible to work in the country of this job?</p><span><input type="radio" name="a" value="1"><span>Yes</span></span><span><input type="radio" name="a" value="0"><span>No</span></span>`,
      `<p>Are you legally eligible to work in the country of this job?</p><span>Yes</span><input type="radio" name="a" value="1"><span>No</span><input type="radio" name="a" value="0">`,
    ];
    for (const html of layouts) {
      const doc = parse(`<div>${html}</div>`);
      const [radio] = collectFields(doc, { visible: () => true });
      expect([html, radio.options.map((o) => o.label)]).toEqual([html, ["Yes", "No"]]);
      expect(radio.question).toBe("Are you legally eligible to work in the country of this job?");
    }
  });

  it("names nothing when the words could belong to either side (a blank, never a wrong pick)", () => {
    const doc = parse(`<div><p>Q?</p>Yes <input type="radio" name="a" value="1"> No <input type="radio" name="a" value="0"> (see note)</div>`);
    const members = [...doc.querySelectorAll("input")];
    expect(groupChoiceLabels(members)).toEqual(["", ""]);
    // …so nothing is picked for it.
    const [radio] = collectFields(doc, { visible: () => true });
    expect(resolve({ ...radio, question: "Are you legally eligible to work in the country of this job?" }, copyOf())).toMatchObject({ skip: "unknown" });
  });

  it("clicks the Yes radio on a SuccessFactors-like page, and No for sponsorship", async () => {
    const doc = parse(`<form>
      <div class="rcmFormField"><p>Are you legally eligible to work in the country of this job?</p>
        <input type="radio" name="elig" id="e1" value="1"><span>Yes</span><input type="radio" name="elig" id="e0" value="0"><span>No</span></div>
      <div class="rcmFormField"><label for="sp">Will you now or in the future require sponsorship for employment visa status?</label>
        <select id="sp"><option value="">No Selection</option><option value="y">Yes</option><option value="n">No</option></select></div>
    </form>`);
    await session(doc).fillKnown(copyOf());
    expect(doc.querySelector("#e1").checked).toBe(true);
    expect(doc.querySelector("#e0").checked).toBe(false);
    expect(doc.querySelector("#sp").value).toBe("n");
  });

  it("'No Selection' is a placeholder, never a No", () => {
    expect(matchOption("No", opts("No Selection", "Yes, I am", "No, I am not"))).toBe(2);
    expect(plainYesNo(opts("No Selection", "Yes", "No"))).toBe(true);
  });

  it("only into a plain Yes / No list", () => {
    expect(plainYesNo(opts("Yes", "No"))).toBe(true);
    expect(plainYesNo(opts("Yes, I am authorized", "No, I will need sponsorship", "Prefer not to say"))).toBe(true);
    expect(plainYesNo(opts("US citizen", "Green card holder", "Need sponsorship"))).toBe(false);
    expect(plainYesNo(opts("", ""))).toBe(false); // choices without words
    expect(plainYesNo([])).toBe(true); // a list drawn only when opened
    const d = resolve(field("Are you authorized to work in the United States?", "radio", opts("US citizen", "Green card holder", "Need sponsorship")), copyOf());
    expect(d).toMatchObject({ skip: "unknown", note: expect.stringMatching(/plain Yes or No/) });
  });

  it("never answers for a country the profile doesn't name", () => {
    expect(countriesIn("Are you authorized to work in the US?")).toEqual(["united states"]);
    expect(countriesIn("Can you work for us?")).toEqual([]); // "us" is never the country
    expect(otherCountry("Can you legally work in Canada?", "United States")).toBe(true);
    expect(otherCountry("Are you legally eligible to work in the country of this job?", "United States")).toBe(false);
    expect(otherCountry("Can you legally work in Canada?", "")).toBe(false);
    expect(resolve(field("Can you legally work in Canada?"), copyOf())).toMatchObject({ skip: "unknown", note: expect.stringMatching(/another country|other than/) });
    expect(resolve(field("Are you authorized to work in the United States?"), copyOf()).values).toEqual(["Yes"]);
  });
});

describe("2. relatives, a board seat, past work or applications here: never guessed", () => {
  const RELATIVES = "Do you have any relatives currently working at Brightwater Health or serving on its Board of Directors?";
  const SITE = "brightwater.example.com";

  it("knows these questions, and not everyday ones", () => {
    for (const q of [
      RELATIVES,
      "Are you related to anyone employed by Brightwater Health?",
      "Do you have a family member who works here?",
      "Do you have any potential conflict of interest?",
      "Are you a government official or related to one?",
      "Have you ever applied to Brightwater Health before?",
      "Have you previously been employed by Brightwater Health?",
    ])
      expect([q, isTiesQuestion(q)]).toEqual([q, true]);
    for (const q of ["Have you previously worked in a fast-paced environment?", "Are you willing to relocate?", "Do you have a valid driver's license?"])
      expect([q, isTiesQuestion(q)]).toEqual([q, false]);
  });

  it("a Yes given on another site is only offered, never picked", () => {
    const copy = copyOf({ answers: [{ question_key: key(RELATIVES), answer: "Yes" }] });
    const d = resolve(field(RELATIVES, "combobox", []), copy);
    expect(d).toMatchObject({ skip: "unknown", offer: "Yes", note: expect.stringMatching(/ties/) });
  });

  it("a close rewording, or nothing at all, leaves it for the user with a note", () => {
    const copy = copyOf({ answers: [{ question_key: key("Do you have relatives working at Brightwater Health?"), answer: "Yes" }] });
    expect(resolve(field(RELATIVES), copy)).toMatchObject({ skip: "unknown", note: expect.any(String) });
    expect(resolve(field(RELATIVES), copyOf())).toMatchObject({ skip: "unknown" });
  });

  it("the user's own answer on this site, or their No to the same question, goes in", () => {
    const here = copyOf({ site: SITE, answers: [{ question_key: `${SITE}|${key(RELATIVES)}`, answer: "Yes" }] });
    expect(resolve(field(RELATIVES), here)).toMatchObject({ values: ["Yes"], source: "learned" });
    const no = copyOf({ answers: [{ question_key: key(RELATIVES), answer: "No" }] });
    expect(resolve(field(RELATIVES), no)).toMatchObject({ values: ["No"], source: "learned" });
  });

  it("worked here before still comes from the job history", () => {
    const history = { work: [{ company: "Tidewell Labs", title: "Technician" }] };
    const d = resolve(field("Have you previously been employed by Brightwater Health?"), copyOf({ history }));
    expect(d).toMatchObject({ values: ["No"], source: "history" });
  });

  it("is kept for this site only when the user answers it", () => {
    // (isCompanySpecific: a Yes typed here never becomes an every-site answer.)
    const d = resolve(field(RELATIVES), copyOf({ answers: [{ question_key: key(RELATIVES), answer: "Yes" }] }));
    expect(d.values).toBeUndefined();
  });
});

describe("3. pay that fits the job, or a note", () => {
  const SALARY = field("What are your salary expectations?", "text", []);

  it("reads the job's pay and unit", () => {
    expect(jobPay({ min: 28, max: 38, period: "hourly" })).toEqual({ min: 28, max: 38, period: "hourly", currency: "" });
    expect(jobPay({ min: 28, max: 38, period: "hourly", currency: "cad" })).toMatchObject({ currency: "CAD" }); // spec 053
    expect(jobPay({ min: 28, max: 38, period: null })).toMatchObject({ period: "hourly" }); // under 1,000: by the hour
    expect(jobPay({ min: 90000, max: 110000 })).toMatchObject({ period: "yearly" });
    expect(jobPay(null)).toBe(null);
    expect(payText({ min: 28, max: 38, period: "hourly" })).toBe("$28–$38 an hour");
    expect(askedUnit("Desired pay rate (per hour)")).toBe("hourly");
    expect(askedUnit("What are your salary expectations?")).toBe("");
  });

  it("never fills a yearly pay for an hourly job", () => {
    const d = resolve(SALARY, copyOf({ pay: { min: 28, max: 38, period: "hourly" } }));
    expect(d).toMatchObject({ skip: "pay_range", key: "desired_salary" });
    expect(d.note).toBe("This job pays $28–$38 an hour. Your saved pay is $95,000 a year.");
  });

  it("never outside the job's range; inside it it goes in; with no pay known it's the user's (spec 053)", () => {
    expect(resolve(SALARY, copyOf({ pay: { min: 60000, max: 80000, period: "yearly" } }))).toMatchObject({ skip: "pay_range" });
    expect(resolve(SALARY, copyOf({ pay: { min: 120000, max: 150000, period: "yearly" } }))).toMatchObject({ skip: "pay_range" });
    expect(resolve(SALARY, copyOf({ pay: { min: 90000, max: 110000, period: "yearly" } })).values).toEqual(["95000"]);
    expect(resolve(SALARY, copyOf())).toMatchObject({ skip: "pay_range", offer: "95000", note: expect.stringMatching(/isn't known here/) });
    expect(payMismatch("95000", null, "Desired salary")).toBe(null);
  });

  it("never into a box that asks per hour", () => {
    expect(resolve(field("Desired pay (per hour)", "text", []), copyOf())).toMatchObject({ skip: "pay_range", note: expect.stringMatching(/by the hour/) });
  });

  it("the pay period beside it is never 'Yearly' for an hourly job", () => {
    const period = field("Desired Salary Time Frame", "select", opts("Hourly", "Yearly"));
    expect(resolve(period, copyOf({ pay: { min: 90000, max: 110000, period: "yearly" } })).values[0]).toBe("Yearly");
    expect(resolve(period, copyOf())).toMatchObject({ skip: "pay_range" }); // the job's pay isn't known (spec 053)
    expect(resolve(period, copyOf({ pay: { min: 28, max: 38, period: "hourly" } }))).toMatchObject({ skip: "pay_range" });
  });

  it("this company's own answer, typed by the user here, is offered, never typed again by itself (spec 053)", () => {
    const site = "brightwater.example.com";
    const copy = copyOf({ site, pay: { min: 28, max: 38, period: "hourly" }, answers: [{ question_key: `${site}|${SALARY.key}`, answer: "34" }] });
    expect(resolve(SALARY, copy)).toMatchObject({ skip: "pay_range", offer: "34" });
  });

  it("the saved-jobs list carries each job's pay", () => {
    const { jobs } = parseSummary({ version: "v", changed: true, jobs: [{ id: "a", salary_min: 28, salary_max: 38, salary_period: "hourly", currency: "CAD" }, { id: "b" }] });
    expect(jobs[0].pay).toEqual({ min: 28, max: 38, period: "hourly", currency: "CAD" }); // its currency too (spec 053)
    expect(jobs[1].pay).toBe(null);
  });
});

describe("4. Workday's Voluntary Disclosures", () => {
  const sensitive = (choices) => ({ ...PROFILE, sensitive_answers: { gender: { on: true, choices }, race: { on: true, choices }, veteran: { on: true, choices } } });

  it("Workday's own words for declining are declining", () => {
    for (const l of ["Not Declared", "I do not wish to self-identify", "I don't wish to answer", "Decline to State"]) expect([l, DECLINE.test(l)]).toEqual([l, true]);
  });

  it("picks the user's choice by meaning once the list shows", () => {
    expect(sensitivePick(["Decline to answer"], opts("Male", "Female", "Not Declared"))).toBe(2);
    expect(sensitivePick(["Female"], opts("Male", "Female", "Not Declared"))).toBe(1);
    expect(sensitivePick(["White"], opts("Hispanic or Latino (United States of America)", "White (Not Hispanic or Latino) (United States of America)", "I do not wish to self-identify (United States of America)"))).toBe(1);
    expect(sensitivePick(["I am not a protected veteran"], opts("I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I do not wish to self-identify"))).toBe(0);
    // A choice the list doesn't have never lands on "decline" by a loose match.
    expect(sensitivePick(["Non-binary"], opts("Male", "Female", "Not Declared"))).toBe(-1);
  });

  it("fills Workday's Select One lists with them; the terms box stays the user's, and is listed", async () => {
    const doc = parse(`<div data-automation-id="mainContent"><h2>Voluntary Disclosures</h2>
      <div data-automation-id="formField-gender"><label>Gender</label><button type="button" aria-haspopup="listbox" id="gender" data-options="Male|Female|Not Declared">Select One</button></div>
      <div data-automation-id="formField-ethnicity"><label>Ethnicity</label><button type="button" aria-haspopup="listbox" id="eth" data-options="Hispanic or Latino (United States of America)|White (Not Hispanic or Latino) (United States of America)|I do not wish to self-identify (United States of America)">Select One</button></div>
      <div data-automation-id="formField-veteran"><label>Veteran Status</label><button type="button" aria-haspopup="listbox" id="vet" data-options="I am not a protected veteran|I identify as one or more of the classifications of protected veteran|I do not wish to self-identify">Select One</button></div>
      <div data-automation-id="formField-terms"><input type="checkbox" id="terms"><label for="terms">Yes, I have read and consent to the terms and conditions</label></div>
    </div>`);
    wireListboxes(doc);
    const s = session(doc);
    await s.fillKnown(copyOf({}, sensitive(["Decline to answer"])));
    expect(doc.querySelector("#gender").textContent).toBe("Not Declared");
    expect(doc.querySelector("#eth").textContent).toBe("I do not wish to self-identify (United States of America)");
    expect(doc.querySelector("#vet").textContent).toBe("I do not wish to self-identify");
    expect(doc.querySelector("#terms").checked).toBe(false);
    expect(s.report().need_you.find((n) => /terms and conditions/.test(n.label))).toMatchObject({ reason: "consent" });
  }, 20_000);

  it("with sensitive answers off, says where to turn them on", () => {
    const d = resolve(field("Gender", "combobox", []), copyOf());
    expect(d).toMatchObject({ skip: "sensitive", note: expect.stringMatching(/Sensitive answers/) });
  });
});

describe("6. years of experience", () => {
  it("knows a years question, and what it's about", () => {
    expect(yearsSubject("How many years of work experience do you have?")).toBe("");
    expect(yearsSubject("Years of professional experience")).toBe("");
    expect(yearsSubject("How many years of work experience do you have with Salesforce?")).toBe("Salesforce");
    expect(yearsSubject("How many years of Python experience do you have?")).toBe("Python");
    expect(yearsSubject("How old are you in years?")).toBe(null);
    expect(yearsSubject("What is your desired salary?")).toBe(null);
    expect(yearsValue(7.9)).toBe("7");
    expect(yearsValue(null)).toBe(null);
  });

  it("picks the range the years fall in, only when one does", () => {
    const ranges = opts("Less than 1 year", "1-3 years", "4-6 years", "7+ years");
    expect(yearsOption(0, ranges)).toBe(0);
    expect(yearsOption(2, ranges)).toBe(1);
    expect(yearsOption(7, ranges)).toBe(3);
    expect(yearsOption(12, opts("0-2", "3-5", "More than 5"))).toBe(2);
    expect(yearsOption(3, opts("1-3", "3-5"))).toBe(-1); // both: not sure
  });

  it("experience in all gets the résumé's years", () => {
    const d = resolve(field("How many years of work experience do you have?", "text", []), copyOf({ years: 7 }));
    expect(d).toMatchObject({ values: ["7"], source: "profile", key: "years_experience" });
    const list = field("Years of professional experience", "select", opts("Select", "0-2", "3-5", "6-10", "10+"));
    expect(resolve(list, copyOf({ years: 7 })).values).toEqual(["6-10"]);
  });

  it("years WITH something is the user's, with the total as a hint", () => {
    const d = resolve(field("How many years of work experience do you have with Salesforce?", "text", []), copyOf({ years: 7 }));
    expect(d).toMatchObject({ skip: "unknown" });
    expect(d.note).toBe("Your résumé shows 7 years of work in all. How many with Salesforce is yours to say.");
  });

  it("the user's own answer first; no dated jobs says so", () => {
    const q = "How many years of work experience do you have with Salesforce?";
    expect(resolve(field(q, "text", []), copyOf({ years: 7, answers: [{ question_key: key(q), answer: "2" }] })).values).toEqual(["2"]);
    const standing = copyOf({ years: 7, answers: [{ question_key: "@years_experience", answer: "6" }] });
    expect(resolve(field("Years of experience", "text", []), standing).values).toEqual(["6"]);
    expect(resolve(field("How many years of work experience do you have?", "text", []), copyOf())).toMatchObject({ skip: "unknown", note: expect.stringMatching(/no dated jobs/) });
  });

  it("is listed in the panel with its note (LinkedIn's Easy Apply)", async () => {
    const doc = parse(`<form><div><label for="y1">How many years of work experience do you have with Zendesk?</label><input id="y1" required></div>
      <div><label for="y2">How many years of work experience do you have?</label><input id="y2" required></div></form>`);
    const s = session(doc);
    await s.fillKnown(copyOf({ years: 7 }));
    expect(doc.querySelector("#y2").value).toBe("7");
    expect(doc.querySelector("#y1").value).toBe("");
    expect(s.report().need_you.find((n) => /Zendesk/.test(n.label))).toMatchObject({ reason: "unknown", note: expect.stringMatching(/7 years of work in all/) });
  });
});

describe("7. SuccessFactors' read-only dropdown boxes", () => {
  it("are dropdowns, picked by clicking", () => {
    const doc = parse(`<form><label for="g">Gender</label><input id="g" readonly role="combobox" aria-haspopup="listbox" value="">
      <label for="n">Notes</label><input id="n" readonly value="x"></form>`);
    const fields = collectFields(doc, { visible: () => true });
    expect(fields.map((f) => [f.question, f.kind])).toEqual([["Gender", "combobox"]]);
  });
});

describe("review fixes (052)", () => {
  // Workday's common four-option veteran list.
  const VETERAN = opts(
    "I am not a veteran",
    "I identify as one or more of the classifications of protected veteran listed above",
    "I am a veteran but not a protected veteran",
    "I do not wish to self-identify",
  );

  it("veteran status is matched by meaning, never by a shared 'I am' or shared words", () => {
    expect(sensitivePick(["I am a protected veteran"], VETERAN, "veteran")).toBe(1);
    expect(sensitivePick(["I am not a veteran"], VETERAN, "veteran")).toBe(0);
    expect(sensitivePick(["I am a veteran but not a protected veteran"], VETERAN, "veteran")).toBe(2);
    expect(sensitivePick(["Decline to answer"], VETERAN, "veteran")).toBe(3);
    // Says something this list splits two ways, or says too little: blank.
    expect(sensitivePick(["I am not a protected veteran"], VETERAN, "veteran")).toBe(-1);
    expect(sensitivePick(["Yes"], VETERAN, "veteran")).toBe(-1);
    expect(sensitivePick(["I am a veteran"], VETERAN, "veteran")).toBe(-1);
    // On the usual three-option list, "not a protected veteran" is its own choice.
    const three = opts("I identify as one or more of the classifications of protected veteran", "I am not a protected veteran", "I don't wish to answer");
    expect(sensitivePick(["I am not a protected veteran"], three, "veteran")).toBe(1);
    expect(veteranMeaning("I am a veteran but not a protected veteran")).toBe("veteran_not_protected");
  });

  it("disability is matched by meaning too", () => {
    const list = opts("Yes, I have a disability (or previously had a disability)", "No, I do not have a disability and have not had one in the past", "I do not want to answer");
    expect(sensitivePick(["No, I don't have a disability"], list, "disability")).toBe(1);
    expect(sensitivePick(["Yes, I have a disability"], list, "disability")).toBe(0);
    expect(sensitivePick(["Decline to answer"], list, "disability")).toBe(2);
    expect(disabilityMeaning("I am disabled")).toBe("has");
    expect(sensitivePick(["Prefer to describe"], list, "disability")).toBe(-1);
  });

  it("years of relevant, related or industry experience are the user's", () => {
    for (const q of ["Years of relevant experience", "How many years of industry experience do you have?", "Years of related experience"]) {
      expect([q, resolve(field(q, "text", []), copyOf({ years: 7 })).skip]).toEqual([q, "unknown"]);
    }
    expect(resolve(field("Years of professional experience", "text", []), copyOf({ years: 7 })).values).toEqual(["7"]);
  });

  it("radios whose words could belong to either side are never named (a blank, never the real No)", () => {
    const doc = parse(`<div><p>Question?</p><label>No</label><input type="radio" name="a" value="1"><label>Yes</label><input type="radio" name="a" value="2"> <span>Yes, I confirm</span></div>`);
    const [radio] = collectFields(doc, { visible: () => true });
    expect(radio.options.map((o) => o.label)).toEqual(["", ""]);
  });

  it("'unable to work … without sponsorship' is never read the other way round", () => {
    for (const q of ["Are you unable to work in the United States without sponsorship?", "Would you be unable to start this job without visa sponsorship?", "Can't you work here without sponsorship?"]) {
      expect([q, profileKeyFor(field(q))]).toEqual([q, null]);
    }
    expect(profileKeyFor(field("Are you able to work in the United States without sponsorship?"))).toBe("no_sponsorship_needed");
  });

  it("pay: '$90k' is 90,000, and a monthly or weekly job is named so", () => {
    expect(payAmount("$90k")).toBe(90000);
    expect(payAmount("95,000")).toBe(95000);
    expect(payText({ min: 4000, max: 5000, period: "monthly" })).toBe("$4,000–$5,000 a month");
    expect(resolve(field("Desired salary", "text", []), copyOf({ pay: { min: 4000, max: 5000, period: "monthly" } }))).toMatchObject({
      skip: "pay_range",
      note: "This job pays $4,000–$5,000 a month. Your saved pay is $95,000 a year.",
    });
    expect(payMismatch("$90k", { min: 80000, max: 100000, period: "yearly" }, "Desired salary")).toBe(null);
  });
});

// (wireListboxes) Workday listbox (as in test/workday-050e.spec.js): a press shows the options; a pick sets the button's text.
function wireListboxes(doc) {
  for (const btn of doc.querySelectorAll('button[aria-haspopup="listbox"]')) {
    let popup = null;
    const close = () => {
      popup?.remove();
      popup = null;
      btn.setAttribute("aria-expanded", "false");
    };
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", () => {
      if (popup) return close();
      popup = doc.createElement("div");
      popup.setAttribute("data-automation-activepopup", "true");
      for (const label of btn.dataset.options.split("|")) {
        const li = doc.createElement("li");
        li.setAttribute("role", "option");
        li.innerHTML = `<div data-automation-id="promptOption"><div data-automation-id="promptLeafNode"></div></div>`;
        const leaf = li.querySelector('[data-automation-id="promptLeafNode"]');
        leaf.textContent = label;
        leaf.addEventListener("click", () => {
          btn.textContent = label;
          close();
        });
        popup.appendChild(li);
      }
      doc.body.appendChild(popup);
      btn.setAttribute("aria-expanded", "true");
    });
    btn.addEventListener("keydown", (e) => e.key === "Escape" && close());
  }
}
