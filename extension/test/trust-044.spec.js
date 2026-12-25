// @vitest-environment happy-dom
// Spec 044 PR B: the profile first, "check this" for a page's own wrong value,
// one name rule, learning by meaning, sensitive answers only when turned on,
// and keep filling tied to one application. Invented people and places only.
import { describe, expect, it, vi } from "vitest";
import { matchOption, normalizeQuestion } from "../src/autofill/classify/answers.js";
import { isJunk, meaningOf, questionKind } from "../src/autofill/classify/kinds.js";
import { profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { applicationOf, followApplication, sameApplication } from "../src/autofill/application.js";
import { learnKeyFor, resolve } from "../src/autofill/resolve.js";
import { promotions } from "../src/autofill/promote.js";
import { createSession } from "../src/autofill/session.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const field = (question, extra = {}) => ({ question, key: normalizeQuestion(question), kind: "text", hints: {}, ...extra });
const opts = (...labels) => labels.map((label) => ({ label }));
const PROFILE = {
  first_name: "Alejandro",
  middle_name: "Jose",
  last_name: "Rivera",
  preferred_name: "Alex",
  phone: "(503) 555-0142",
  address_line1: "4821 Cedar Hollow Rd",
  address_line2: "Apt 12B",
  city: "Maplewood",
  state: "OR",
  postal_code: "97999",
  country: "United States",
  desired_salary: 65000,
  how_heard: "LinkedIn",
  over_18: true,
  start_date: "2026-12-15",
};
const EMAIL = "alex.rivera@example.com";
const copy = (profile = PROFILE, answers = []) => ({ values: profileValues(profile, EMAIL), answers, site: "careers.example" });
const session = (doc, send = vi.fn(async () => ({ ok: true }))) => createSession({ doc, send, visible: () => true });

describe("one ordered source per key (FR-007)", () => {
  it("the profile beats a learned answer; a learned one fills only where the profile has none", () => {
    const learned = [{ question_key: "@city", answer: "Old Town" }, { question_key: "@address_line1", answer: "13 old st" }];
    expect(resolve(field("City"), copy(PROFILE, learned))).toMatchObject({ values: ["Maplewood"], source: "profile" });
    // The profile's own casing, never a learned lowercase copy (owner report).
    expect(resolve(field("Address Line 1"), copy(PROFILE, learned)).values[0]).toBe("4821 Cedar Hollow Rd");
    expect(resolve(field("City"), copy({ ...PROFILE, city: "" }, learned))).toMatchObject({ values: ["Old Town"], source: "learned" });
  });

  it("the application email is the profile's, else the account's", () => {
    expect(resolve(field("Email"), copy({ ...PROFILE, email: "alex.apply@example.com" })).values[0]).toBe("alex.apply@example.com");
    expect(resolve(field("Email"), copy()).values[0]).toBe(EMAIL);
  });
});

describe("one name rule (FR-009)", () => {
  it("legal first, middle, last and preferred each go to their own box", () => {
    const c = copy();
    expect(resolve(field("Legal First Name"), c).values[0]).toBe("Alejandro");
    expect(resolve(field("Middle Name"), c).values[0]).toBe("Jose");
    expect(resolve(field("Legal Last Name"), c).values[0]).toBe("Rivera");
    expect(resolve(field("Preferred First Name"), c).values[0]).toBe("Alex");
    expect(resolve(field("What's the name you'd prefer us to use?"), c).values[0]).toBe("Alex");
    expect(resolve(field("Preferred Last Name"), c).values[0]).toBe("Rivera");
  });

  it("the preferred name falls back to the legal first name only when the profile has none", () => {
    const c = copy({ ...PROFILE, preferred_name: "" });
    expect(resolve(field("Preferred Name"), c).values[0]).toBe("Alejandro");
    // …and a preferred name the user taught beats that stand-in.
    expect(resolve(field("Preferred Name"), { ...c, answers: [{ question_key: "@preferred_name", answer: "Al" }] }).values[0]).toBe("Al");
    expect(resolve(field("Preferred Name"), { ...copy(), answers: [{ question_key: "@preferred_name", answer: "Al" }] }).values[0]).toBe("Alex");
  });
});

describe("Taleo, iCIMS and Oracle boxes", () => {
  it("Address (line 2) is never the street; a work phone stays empty; a cellular number is the phone", () => {
    expect(profileKeyFor(field("Address (line 2)"))).toBe("address_line2");
    expect(profileKeyFor(field("Street Address (line 1)"))).toBe("address_line1");
    expect(profileKeyFor(field("Work Phone Number"))).toBe("work_phone");
    expect(resolve(field("Work Phone Number"), copy())).toMatchObject({ skip: "no_data" });
    expect(resolve(field("Cellular Number"), copy()).values[0]).toBe("(503) 555-0142");
  });

  it("a code picker labelled Phone Number gets the country code, never the number", () => {
    expect(profileKeyFor(field("Phone Number", { kind: "combobox" }))).toBe("phone_country");
    expect(resolve(field("Phone Number", { kind: "combobox" }), copy()).values).toContain("United States");
  });

  // (The job's pay known, by the year, around the profile's: spec 053.)
  const YEARLY = { min: 55000, max: 75000, period: "yearly" };

  it("the salary time frame is yearly when the salary is", () => {
    const d = resolve(field("Desired Salary Time Frame", { kind: "select", options: opts("Hr.", "Da.", "Wk.", "Mo.", "Yr.") }), { ...copy(), pay: YEARLY });
    expect(d.values).toContain("Yr.");
  });

  it("a start date fills a date box, or its month, day and year boxes", () => {
    const c = copy();
    expect(resolve(field("Earliest start date"), c).values[0]).toBe("12/15/2026");
    expect(resolve(field("Earliest Available Date Month", { kind: "select" }), c).values).toContain("Dec");
    expect(resolve(field("Earliest Available Date Day", { kind: "select" }), c).values).toContain("15");
    expect(resolve(field("Earliest Available Date Year"), c).values[0]).toBe("2026");
  });

  it("a list on its first choice only because nothing was picked gets the right one", async () => {
    const doc = parse(`<form><label for="amt">Desired Salary Amount</label><input id="amt">
      <label for="tf">Desired Salary Time Frame</label><select id="tf"><option>Hr.</option><option>Wk.</option><option>Yr.</option></select></form>`);
    await session(doc).fillKnown({ ...copy(), pay: YEARLY });
    expect(doc.querySelector("#tf").value).toBe("Yr.");
  });
});

describe("a page's own different value is 'check this' (FR-008)", () => {
  it("never already filled, never written over; the profile's value one press away", async () => {
    const doc = parse(`<form><label for="em">Email</label><input id="em" type="email" value="old.alex@example.com">
      <label for="ci">City</label><input id="ci" value="Maplewood"></form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    const r = s.report();
    expect(doc.querySelector("#em").value).toBe("old.alex@example.com");
    expect(r.already.map((a) => a.label)).toEqual(["City"]);
    expect(r.check).toEqual([expect.objectContaining({ label: "Email", value: "old.alex@example.com", want: EMAIL })]);
    expect((await s.useWanted(r.check[0].id)).ok).toBe(true);
    expect(doc.querySelector("#em").value).toBe(EMAIL);
    expect(s.report().check).toEqual([]);
  });

  it("a value differing only in format counts as right", async () => {
    const doc = parse(`<form><label for="ph">Phone</label><input id="ph" value="503-555-0142"></form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(s.report().check).toEqual([]);
    expect(s.report().already).toHaveLength(1);
  });
});

describe("question kinds (FR-012)", () => {
  it("every wording of how heard is one kind; 21 or older never follows from 18", () => {
    for (const q of ["How did you hear about us?", "Source", "Source Type . Required", "How did you learn of this job?", "Referral source"]) {
      expect(profileKeyFor(field(q, { kind: "select" }))).toBe("how_heard");
    }
    expect(questionKind("Are you 18 years of age or older?", "radio")).toBe("over_18");
    expect(questionKind("1. Are you 21 years of age or older?", "radio")).toBe("over_21");
    expect(resolve(field("Are you 18 years of age or older?", { kind: "radio", options: opts("Yes", "No") }), copy()).values).toEqual(["Yes"]);
    expect(resolve(field("Are you 21 years of age or older?", { kind: "radio", options: opts("Yes", "No") }), copy()).skip).toBeTruthy();
    expect(questionKind("Were you referred by a current employee?", "select")).toBe("referred_by_employee");
    expect(questionKind("Referred by", "text")).toBe("");
  });

  it("the user's meaning is kept and mapped to each site's closest choice", () => {
    expect(meaningOf("how_heard", "Internet - LinkedIn")).toBe("LinkedIn");
    expect(meaningOf("how_heard", "Indeed.com")).toBe("Indeed");
    expect(matchOption("LinkedIn", opts("Advertising", "Internet - Indeed.com", "Internet - LinkedIn", "Internet - Other"))).toBe(2);
    expect(matchOption("LinkedIn", opts("Indeed", "Linked In", "Glassdoor"))).toBe(1);
    expect(matchOption("LinkedIn", opts("Indeed", "LinkedIn Job Board"))).toBe(1);
    expect(matchOption("LinkedIn", opts("Social Media - Facebook", "Social Media - LinkedIn"))).toBe(1);
    expect(matchOption("Other", opts("Internet - Other", "Job Board - Other"))).toBe(-1);
  });

  it("a learned how-heard answer is never filled or offered, whatever the wording (spec 054)", () => {
    const answers = [{ question_key: "@how_heard", answer: "LinkedIn" }];
    const d = resolve(field("How did you learn of this job?", { kind: "select", options: opts("Internet - LinkedIn") }), copy({ ...PROFILE, how_heard: "" }, answers));
    expect(d).toMatchObject({ skip: "unknown" });
    expect(d.offer).toBeUndefined();
    expect(learnKeyFor(field("Were you referred by a current employee?", { kind: "select" }), "x")).toMatchObject({ key: "@referred_by_employee" });
  });

  it("a background check or license Yes/No uses the standing answer; a lone tick box stays the user's", () => {
    const q = field("Are you willing to undergo a background check?", { kind: "radio", options: opts("Yes", "No") });
    expect(resolve(q, copy())).toMatchObject({ skip: "unknown" });
    expect(resolve(q, copy(PROFILE, [{ question_key: "@background_check", answer: "Yes" }])).values).toEqual(["Yes"]);
    const lic = field("Do you have a valid driver's license?", { kind: "select", options: opts("Yes", "No") });
    expect(resolve(lic, copy(PROFILE, [{ question_key: "@license", answer: "Yes" }])).values).toEqual(["Yes"]);
    // 093: a licence NUMBER is a secret (never read, never filled), like a passport's.
    expect(resolve(field("Driver's License Number"), copy(PROFILE, [{ question_key: "@license", answer: "Yes" }])).skip).toBe("secret");
    expect(resolve(field("I authorize a background check", { kind: "checkbox" }), copy(PROFILE, [{ question_key: "@background_check", answer: "Yes" }])).skip).toBe("consent");
  });
});

describe("sensitive answers: off by default, the user's ordered choices when on", () => {
  const GENDER = field("Gender", { kind: "select", options: opts("Select…", "Male", "Female", "I don't wish to answer") });
  const on = (kind, choices) => copy({ ...PROFILE, sensitive_answers: { [kind]: { on: true, choices } } });

  it("off: only you answer this", () => {
    expect(resolve(GENDER, copy()).skip).toBe("sensitive");
    expect(resolve(GENDER, copy({ ...PROFILE, sensitive_answers: { gender: { on: false, choices: ["Male"] } } })).skip).toBe("sensitive");
  });

  it("on: the first choice the site offers; decline only when the user chose it", () => {
    expect(resolve(GENDER, on("gender", ["Female"])).values).toEqual(["Female"]);
    expect(resolve(GENDER, on("gender", ["Decline to answer"])).values).toEqual(["I don't wish to answer"]);
    expect(resolve(GENDER, on("gender", ["Non-binary", "Female"])).values).toEqual(["Female"]);
    // Nothing the user chose is there: never a decline in its place.
    expect(resolve(GENDER, on("gender", ["Non-binary"])).skip).toBe("sensitive");
    const vet = field("Veteran Status", { kind: "radio", options: opts("I am a protected veteran", "I am not a protected veteran", "I don't wish to answer") });
    expect(resolve(vet, on("veteran", ["I am not a protected veteran"])).values).toEqual(["I am not a protected veteran"]);
  });

  it("the writer may pick it once the user turned it on", async () => {
    const doc = parse(`<form><label for="g">Gender</label><select id="g"><option value="">Select…</option><option>Male</option><option>Female</option><option>Decline to self-identify</option></select></form>`);
    const s = session(doc);
    await s.fillKnown(on("gender", ["Decline to answer"]));
    expect(doc.querySelector("#g").value).toBe("Decline to self-identify");
  });
});

describe("learning that carries (FR-013..FR-015)", () => {
  it("a Needs-you answer is saved by its meaning by default, and not when the user says no", async () => {
    const doc = parse(`<form><label for="h">How did you hear about us?</label><select id="h"><option value="">Select</option><option>Internet - LinkedIn</option><option>Referral</option></select></form>`);
    const send = vi.fn(async () => ({ ok: true }));
    const s = session(doc, send);
    await s.fillKnown(copy({ ...PROFILE, how_heard: "" }));
    const id = s.report().need_you[0].id;
    const r = await s.fix(id, "Internet - LinkedIn");
    expect(r.saved).toEqual(["@how_heard"]);
    // (Kept with the list it was picked from, spec 060.)
    expect(send).toHaveBeenCalledWith({
      type: "saveCustomAnswers",
      answers: [{ question_key: "@how_heard", question_text: "How did you hear about us?", answer: "LinkedIn", options: ["Internet - LinkedIn", "Referral"], widget: "select" }],
    });
    // Remember says it already has it.
    expect(s.rememberable([])).toEqual([expect.objectContaining({ question_key: "@how_heard", known: true })]);
    send.mockClear();
    await s.fix(id, "Referral", { remember: false });
    expect(send).not.toHaveBeenCalled();
  });

  it("required ones say so, and the whole question is kept", async () => {
    const long = "Please describe in a few words the shift pattern you would like to work if you were offered this position at our site";
    const doc = parse(`<form><label for="a">${long}</label><input id="a" aria-required="true"></form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(s.report().need_you[0]).toMatchObject({ label: long, required: true });
  });

  it("page junk is never a question or an answer", () => {
    expect(isJunk("No location found. Try entering a different location Loading")).toBe(true);
    expect(isJunk("Northwind Labs (continued)")).toBe(true);
    expect(isJunk("Alex Rivera · page 1 of 2")).toBe(true);
    expect(isJunk("…employment may begin. N")).toBe(true);
    expect(isJunk("LinkedIn")).toBe(false);
    const t = [{ site: "a.example", fingerprint: { label: "current location" }, answer: "No location found. Try entering a different location Loading" }];
    expect(promotions(t, [])).toEqual([]);
  });
});

describe("keep filling is one application (FR-010)", () => {
  const at = (url, job = null) => ({ job, app: applicationOf(url) });

  it("every step of one application is the same; another job's is not", () => {
    const wd = "https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Maplewood/Support-Analyst_R1234";
    expect(sameApplication(at(wd), at(`${wd}/apply/applyManually`))).toBe(true);
    expect(sameApplication(at(wd), at("https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Maplewood/Help-Desk_R5678/apply"))).toBe(false);
    const oc = "https://acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/20451/apply/section/1";
    expect(sameApplication(at(oc), at(oc.replace("section/1", "section/3")))).toBe(true);
    expect(sameApplication(at("https://acme.taleo.net/careersection/2/jobapply.ftl?job=8812&lang=en"), at("https://acme.taleo.net/careersection/2/jobapply.ftl?job=9901&lang=en"))).toBe(false);
    expect(sameApplication(at("https://job-boards.greenhouse.io/acme/jobs/4567"), at("https://job-boards.greenhouse.io/acme/jobs/7654"))).toBe(false);
  });

  it("two linked saved jobs decide", () => {
    expect(sameApplication(at("https://a.example/x", "j1"), at("https://a.example/y", "j1"))).toBe(true);
    expect(sameApplication(at("https://a.example/apply?job=1", "j1"), at("https://a.example/apply?job=1", "j2"))).toBe(false);
  });

  it("a job id after the step part, or in the board's query, still tells jobs apart (review)", () => {
    // Paylocity-style: the id comes after /Apply.
    const pl = "https://recruiting.paylocity.com/Recruiting/Jobs/Apply/12345";
    expect(sameApplication(at(pl), at(pl.replace("12345", "67890")))).toBe(false);
    expect(sameApplication(at(pl), at(pl))).toBe(true);
    // Greenhouse's embed and SuccessFactors' requisition id.
    const gh = "https://boards.greenhouse.io/embed/job_app?for=acme&token=4567001";
    expect(sameApplication(at(gh), at(gh.replace("4567001", "4567002")))).toBe(false);
    expect(sameApplication(at(gh), at(gh.replace("for=acme", "for=northwind")))).toBe(false);
    const sf = "https://career5.successfactors.com/career?company=acmeP&career_job_req_id=1201&career_ns=job_application";
    expect(sameApplication(at(sf), at(sf.replace("1201", "1305")))).toBe(false);
    // No ids at all: the same address only.
    expect(sameApplication(at("https://a.example/apply?step=1"), at("https://a.example/apply?step=1"))).toBe(true);
    expect(sameApplication(at("https://a.example/careers/apply?role=support"), at("https://a.example/careers/apply?role=desk"))).toBe(false);
  });

  it("two jobs in the same city are two applications (review)", () => {
    const base = "https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Maplewood-OR-97999";
    expect(sameApplication(at(`${base}/Support-Analyst_R1234/apply`), at(`${base}/Help-Desk_R5678/apply`))).toBe(false);
  });

  it("a step with no id after one with an id (Taleo's flow.jsf) keeps filling; another job's posting ends it (review)", () => {
    const start = at("https://acme.taleo.net/careersection/2/jobapply.ftl?job=12345&lang=en");
    let held = { ...start, lastId: start.app.id };
    const flow = at("https://acme.taleo.net/careersection/2/flow.jsf");
    expect(sameApplication(held, flow)).toBe(true);
    held = followApplication(held, flow);
    expect(sameApplication(held, at("https://acme.taleo.net/careersection/2/flow.jsf"))).toBe(true);
    expect(sameApplication(held, at("https://acme.taleo.net/careersection/2/jobapply.ftl?job=99999&lang=en"))).toBe(false);
    expect(sameApplication(held, at("https://acme.taleo.net/careersection/2/jobapply.ftl?job=12345&lang=en"))).toBe(true);
  });
});

describe("the opposite question is never answered by its kind (review)", () => {
  const yn = (q, answers = []) => resolve(field(q, { kind: "radio", options: opts("Yes", "No") }), copy(PROFILE, answers));
  const standing = ["@background_check", "@drug_test", "@license"].map((k) => ({ question_key: k, answer: "Yes" }));

  it("under 18 or 21, failed checks, positive tests, suspended licenses: left to the user", () => {
    // Under 18 is the profile's 18-or-older the other way round (spec 057): a No.
    expect(yn("Are you under the age of 18?").values).toEqual(["No"]);
    expect(yn("Are you younger than 18?").values).toEqual(["No"]);
    for (const q of [
      "Are you under the age of 18?",
      "Are you younger than 18?",
    ]) {
      expect(questionKind(q, "radio")).toBe("");
    }
    for (const q of [
      "Are you under 21 years of age?",
      "Have you ever failed a background check?",
      "Have you ever tested positive on a drug test?",
      "Have you ever refused a drug screen?",
      "Do you have a driver's license that has been suspended or revoked?",
      "Have you ever been convicted of a crime that would show on a background check?",
    ]) {
      expect(questionKind(q, "radio")).toBe("");
      expect(yn(q, standing).values).toBeUndefined();
    }
    // The plain questions still are.
    expect(yn("Are you 18 years of age or older?").values).toEqual(["Yes"]);
    expect(yn("Are you willing to undergo a background check?", standing).values).toEqual(["Yes"]);
  });

  it("a recruiter or staffing agency referral is not an employee referral", () => {
    expect(questionKind("Were you referred by a recruiter or staffing agency?", "select")).toBe("");
    expect(questionKind("Were you referred by a current employee?", "select")).toBe("referred_by_employee");
    expect(questionKind("Were you referred by a team member?", "select")).toBe("referred_by_employee");
  });

  it("a box once filled with a sensitive answer is never left open to self-ID choices", async () => {
    const doc = parse(`<form><fieldset><legend>Gender</legend>
      <label><input type="radio" name="g" value="m">Male</label><label><input type="radio" name="g" value="f">Female</label>
      <label><input type="radio" name="g" value="d">Decline to self-identify</label></fieldset></form>`);
    const s = session(doc);
    const checked = () => doc.querySelector("input[name=g]:checked")?.value;
    await s.fillKnown(copy({ ...PROFILE, sensitive_answers: { gender: { on: true, choices: ["Female"] } } }));
    expect(checked()).toBe("f");
    // The kept box is never left open: a Fix can't pick a self-ID choice by it.
    const id = s.report().entries[0].id;
    expect((await s.fix(id, "Male", { remember: false })).ok).toBe(false);
    expect(checked()).toBe("f");
  });
});
