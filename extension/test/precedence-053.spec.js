// Spec 053: whose answer goes in a box (precedence.js), on its own and on
// REAL application pages (test/real/*-c1-*.html: Greenhouse forms saved live,
// structure real, text replaced; Workday's questionnaire markup from public
// sources, cited in the page). The rule: profile facts > this job's facts >
// learned answers > nothing; money, work eligibility, self-ID and signatures
// are never guessed. Invented applicant and companies only.
import { describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { payDecision } from "../src/autofill/classify/pay.js";
import { authorizedNoSponsor, foundOn, gate, isMoneyBox, isSignatureBox, isSponsorshipFollowUp, legalPick, notApplicablePick } from "../src/autofill/classify/precedence.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession, taughtDecision } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const PROFILE = {
  first_name: "Wren",
  last_name: "Okafor-Lindqvist",
  phone: "503-555-0142",
  address_line1: "18 Fernwick Way",
  city: "Maplewood",
  state: "OR",
  postal_code: "97000",
  country: "United States",
  authorized_to_work: true,
  requires_sponsorship: false,
  desired_salary: 95000,
  how_heard: "LinkedIn",
};
const EMAIL = "wren.okafor@example.com";
const values = (p = PROFILE) => profileValues(p, EMAIL, new Date("2026-12-04T12:00:00"));
const copyOf = (extra = {}) => ({ values: values(), answers: [], ...extra });
const opts = (...labels) => labels.map((label) => ({ label }));
const field = (question, kind = "text", options = []) => ({ question, kind, options, hints: {}, key: normalizeQuestion(question) });

/** A real saved page at an address (no scripts in it). */
function real(name, url) {
  const win = new Window({ url });
  win.document.write(readFileSync(join(here, "real", name), "utf8"));
  return win.document;
}
const fieldsOf = (doc) => collectFields(doc, { visible: () => true });
const find = (fields, re) => fields.find((f) => re.test(f.question));

// Workday's standard wording for the two-Yes question (bug 7cf2a965).
const WD_YES_FREE = "Yes, I am authorized to work in the U.S. without requiring employer sponsorship (U.S. Citizen/Permanent Resident)";
const WD_YES_VISA = "Yes, I am authorized to work in the U.S. based on a visa or temporary status";

describe("money: only the profile's pay, only where it surely fits", () => {
  it("knows a box that asks for an amount of pay, and a Yes/No about pay that doesn't", () => {
    for (const q of ["Desired salary", "Your current Compensation", "Your expected compensation", "What salary range are you seeking?", "Please enter the amount ($)", "Hourly rate", "What are your salary expectations for this role? (Base/OTE)"])
      expect([q, isMoneyBox(field(q))]).toEqual([q, true]);
    expect(isMoneyBox(field("Are you aware of the compensation range of $74,000 to $80,000 for this role?", "select", opts("Yes", "No")))).toBe(false);
    for (const q of ["First name", "How did you hear about us?", "Are you authorized to work in the US?"]) expect([q, isMoneyBox(field(q))]).toEqual([q, false]);
  });

  it("fills only when the job's pay is known, by the year, around the profile's", () => {
    expect(payDecision("95000", { min: 90000, max: 110000, period: "yearly" }, "Desired salary")).toEqual({ fill: true });
    expect(payDecision("95000", null, "Desired salary")).toMatchObject({ fill: false, note: expect.stringMatching(/isn't known here/) });
    expect(payDecision("95000", { min: 170000, max: 170000, period: "yearly" }, "Desired salary")).toMatchObject({ fill: false, note: expect.stringMatching(/\$170,000 a year/) });
    expect(payDecision("95000", { min: 28, max: 38, period: "hourly" }, "Desired salary").fill).toBe(false);
    expect(payDecision("95000", { min: 90000, max: 110000, period: "yearly" }, "Desired pay (per hour)").fill).toBe(false);
    expect(payDecision("", { min: 90000, max: 110000, period: "yearly" }, "Desired salary").fill).toBe(false);
  });

  it("never in another currency than the profile's dollars, never per day", () => {
    const yearly = { min: 90000, max: 110000, period: "yearly" };
    for (const currency of ["CAD", "EUR", "GBP", "cad"])
      expect([currency, payDecision("95000", { ...yearly, currency }, "Desired salary").fill]).toEqual([currency, false]);
    expect(payDecision("95000", { ...yearly, currency: "CAD" }, "Desired salary").note).toBe("This job pays in CAD. Your saved pay is $95,000 a year (USD).");
    expect(payDecision("95000", { ...yearly, currency: "USD" }, "Desired salary")).toEqual({ fill: true });
    expect(payDecision("95000", { ...yearly, currency: null }, "Desired salary")).toEqual({ fill: true });
    for (const q of ["Desired salary (CAD)", "Expected salary in €", "Salary expectations (GBP)", "Desired pay in C$", "Expected compensation (EUR)"])
      expect([q, payDecision("95000", yearly, q).fill]).toEqual([q, false]);
    expect(payDecision("95000", yearly, "Desired salary (USD)")).toEqual({ fill: true });
    expect(payDecision("95000", yearly, "Desired salary ($)")).toEqual({ fill: true });
    for (const q of ["Desired day rate", "Expected pay per day", "Daily rate expectations"])
      expect([q, payDecision("95000", yearly, q).note]).toEqual([q, expect.stringMatching(/by the day/)]);
    // Through resolve, a CAD job and a CAD box both stay the user's.
    expect(resolve(field("Desired salary"), copyOf({ pay: { ...yearly, currency: "CAD" } }))).toMatchObject({ skip: "pay_range", offer: "95000" });
    expect(resolve(field("Desired salary (CAD)"), copyOf({ pay: yearly }))).toMatchObject({ skip: "pay_range" });
  });

  it("a remembered or taught amount is offered, never typed (the 95000 bug)", () => {
    const box = field("What salary range are you seeking?");
    // Learned on another site: offered only.
    expect(gate(box, copyOf(), { values: ["95000"], source: "learned", learnKey: "x" })).toMatchObject({ skip: "pay_range", offer: "95000" });
    // A taught box (point-and-save) for pay: the same gate.
    const taught = taughtDecision(field("Desired salary"), { profile_key: "desired_salary" }, copyOf());
    expect(taught).toMatchObject({ values: ["95000"], source: "profile" }); // what it would have typed in 0.58.0
    expect(gate(field("Desired salary"), copyOf(), taught)).toMatchObject({ skip: "pay_range", offer: "95000" });
    expect(gate(field("Desired salary"), copyOf({ pay: { min: 90000, max: 100000, period: "yearly" } }), taught)).toMatchObject({ values: ["95000"] });
    expect(gate(field("Your current Compensation"), copyOf(), taughtDecision(field("Your current Compensation"), { answer: "100000" }, copyOf()))).toMatchObject({ skip: "pay_range" });
  });

  it("the profile wins over a learned amount for this very company", () => {
    const site = "northwind.example";
    const box = field("Desired salary");
    const copy = copyOf({ site, pay: { min: 90000, max: 100000, period: "yearly" }, answers: [{ question_key: `${site}|${box.key}`, answer: "120000" }] });
    expect(resolve(box, copy)).toMatchObject({ values: ["95000"], source: "profile" });
  });
});

describe("work authorization: the one choice that says the profile's answer", () => {
  it("two Yes answers: the one without sponsorship, for someone who needs none (bug 7cf2a965)", () => {
    const options = opts("Select One", WD_YES_FREE, WD_YES_VISA, "No");
    expect(legalPick("authorized_to_work", values(), options)).toBe(1);
    // Order doesn't matter.
    expect(legalPick("authorized_to_work", values(), opts(WD_YES_VISA, WD_YES_FREE, "No"))).toBe(1);
  });

  it("…never for someone who needs sponsorship, or whose sponsorship answer is unknown", () => {
    const options = opts(WD_YES_FREE, WD_YES_VISA, "No");
    expect(legalPick("authorized_to_work", values({ ...PROFILE, requires_sponsorship: true }), options)).toBe(-1);
    expect(legalPick("authorized_to_work", values({ ...PROFILE, requires_sponsorship: null }), options)).toBe(-1);
  });

  it("'will not require sponsorship' is no temporary status", () => {
    const options = opts("Yes, and I will not require sponsorship", "Yes, but I will require sponsorship in the future", "No");
    expect(legalPick("authorized_to_work", values(), options)).toBe(0);
    expect(legalPick("authorized_to_work", values(), opts("Yes, I don't need sponsorship", "Yes, on an H-1B visa", "No"))).toBe(0);
    // A visa named beside the no-sponsorship words: unsure.
    expect(legalPick("authorized_to_work", values(), opts("Yes, without sponsorship (on OPT)", "Yes, with sponsorship", "No"))).toBe(-1);
  });

  it("two choices that both say without sponsorship, or none: the user's", () => {
    expect(legalPick("authorized_to_work", values(), opts("Yes, I am a U.S. citizen", "Yes, I am a permanent resident", "No"))).toBe(-1);
    expect(legalPick("authorized_to_work", values(), opts("Yes, option A", "Yes, option B", "No"))).toBe(-1);
  });

  it("a plain list: its one yes or no; sponsorship No", () => {
    expect(legalPick("authorized_to_work", values(), opts("Yes", "No"))).toBe(0);
    expect(legalPick("requires_sponsorship", values(), opts("Yes", "No"))).toBe(1);
    expect(legalPick("authorized_to_work", values({ ...PROFILE, authorized_to_work: null }), opts("Yes", "No"))).toBe(-1);
  });

  it("a list drawn when opened gets a chooser that picks by meaning once it shows", () => {
    const d = resolve({ ...field("Are you legally authorized to work in the United States?", "combobox", []) }, copyOf());
    expect(d).toMatchObject({ values: ["Yes"], key: "authorized_to_work" });
    expect(d.pick(opts(WD_YES_FREE, WD_YES_VISA, "No"))).toBe(0);
    expect(d.pick(opts(WD_YES_VISA, "No"))).toBe(0); // one Yes: it says the profile's Yes
  });

  it("known choices: the label itself goes in; a list it can't read stays the user's", () => {
    expect(resolve(field("Are you legally authorized to work in the United States?", "select", opts(WD_YES_VISA, WD_YES_FREE, "No")), copyOf()).values).toEqual([WD_YES_FREE]);
    expect(resolve(field("Are you legally authorized to work in the United States?", "radio", opts("US citizen", "Green card holder", "Need sponsorship")), copyOf())).toMatchObject({ skip: "unknown" });
  });
});

describe("sponsorship follow-ups: Not Applicable for someone who needs none (bug ee90e865)", () => {
  it("knows them", () => {
    for (const q of ["What is your current immigration status?", "If applicable, when does your current U.S immigration status max-out?", "What type of visa do you currently hold?", "When does your OPT end date fall?"])
      expect([q, isSponsorshipFollowUp(q)]).toEqual([q, true]);
    for (const q of [
      "Are you legally authorized to work in the United States?",
      "Will you now or in the future require sponsorship?",
      "Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?",
      "What is your current status?",
      // Plain words, never visa names (review): a state, an opt-in, a status update.
      "Are you located in Nashville, TN or willing to relocate there?",
      "Opt in to SMS status updates?",
      "When does your lease end date fall?",
      "What is your application status?",
    ])
      expect([q, isSponsorshipFollowUp(q)]).toEqual([q, false]);
  });

  it("never Not Applicable where the list offers a status the user may hold (a citizen, a permanent resident)", () => {
    const q = "What is your current immigration status?";
    const statuses = opts("Select One", "U.S. Citizen", "Permanent Resident", "H-1B", "F-1 OPT", "Not Applicable");
    expect(notApplicablePick(statuses)).toBe(-1);
    expect(resolve(field(q, "select", statuses), copyOf()).values).toBeUndefined();
    expect(resolve(field(q, "combobox", []), copyOf()).pick(statuses)).toBe(-1);
    expect(notApplicablePick(opts("Green card holder", "Not applicable"))).toBe(-1);
    expect(notApplicablePick(opts("Authorized to work without sponsorship", "N/A"))).toBe(-1);
  });

  it("plain-word questions with an N/A choice are never answered by this rule", () => {
    expect(resolve(field("Are you located in Nashville, TN or willing to relocate there?", "select", opts("Yes", "No", "N/A")), copyOf()).values?.[0]).not.toBe("N/A");
    expect(resolve(field("Opt in to SMS status updates?", "select", opts("Yes", "No", "Not applicable")), copyOf()).values?.[0]).not.toBe("Not applicable");
  });

  it("only its one Not Applicable choice, and only for authorized + no sponsorship", () => {
    expect(notApplicablePick(opts("H-1B", "F-1 OPT", "Not Applicable"))).toBe(2);
    expect(notApplicablePick(opts("N/A", "Not applicable"))).toBe(-1); // two: unsure
    expect(authorizedNoSponsor(values())).toBe(true);
    expect(authorizedNoSponsor(values({ ...PROFILE, requires_sponsorship: true }))).toBe(false);
    const q = "What is your current immigration status?";
    expect(resolve(field(q, "select", opts("Select One", "H-1B", "Not Applicable")), copyOf()).values).toEqual(["Not Applicable"]);
    expect(resolve(field(q, "select", opts("H-1B", "Not Applicable")), copyOf({ values: values({ ...PROFILE, requires_sponsorship: true }) })).values).toBeUndefined();
    const drawn = resolve(field(q, "combobox", []), copyOf());
    expect(drawn.pick(opts("H-1B", "L-1", "Not Applicable"))).toBe(2);
  });
});

describe("how did you hear about us: where the job was found, else the user's (bugs 2fd6b7cb, f729da09)", () => {
  it("reads the board from the saved job's link", () => {
    expect(foundOn("https://www.indeed.com/viewjob?jk=abc")).toBe("Indeed");
    expect(foundOn("https://www.linkedin.com/jobs/view/1/")).toBe("LinkedIn");
    expect(foundOn("https://northwind.wd5.myworkdayjobs.com/External/job/X")).toBe("");
    expect(foundOn("not a link")).toBe("");
  });

  it("the job's board fills it; no board: the profile's answer as 'check this', else the user's — a saved answer never (spec 054, 057)", () => {
    const q = field("How Did You Hear About Us?", "combobox", []);
    const board = resolve(q, copyOf({ foundOn: "Indeed" }));
    expect(board).toMatchObject({ values: ["Indeed"], key: "how_heard" });
    expect(board.check).toBeUndefined();
    expect(resolve(q, copyOf())).toMatchObject({ values: ["LinkedIn"], key: "how_heard", check: expect.stringMatching(/isn't known/) });
    const none = copyOf({ values: values({ ...PROFILE, how_heard: "" }) });
    expect(resolve(q, none)).toMatchObject({ skip: "unknown", note: expect.stringMatching(/isn't known/) });
    expect(resolve(q, none).offer).toBeUndefined();
    // Another job's remembered "Indeed": never re-applied, never offered.
    const saved = resolve(q, { ...none, answers: [{ question_key: "@how_heard", answer: "Indeed" }] });
    expect(saved).toMatchObject({ skip: "unknown" });
    expect(saved.offer).toBeUndefined();
  });

  it("the job's board beats a remembered answer, this site's own too; without a board that one isn't offered either (spec 054)", () => {
    const site = "northwind.wd5.myworkdayjobs.com";
    const q = field("How Did You Hear About Us?", "combobox", []);
    const answers = [{ question_key: `${site}|${q.key}`, answer: "Other" }];
    expect(resolve(q, copyOf({ site, foundOn: "Indeed", answers }))).toMatchObject({ values: ["Indeed"], key: "how_heard" });
    const none = copyOf({ site, answers, values: values({ ...PROFILE, how_heard: "" }) });
    expect(resolve(q, none)).toMatchObject({ skip: "unknown" });
    expect(resolve(q, none).offer).toBeUndefined();
    // The profile's own answer, never the site's remembered "Other".
    expect(resolve(q, copyOf({ site, answers })).values).toEqual(["LinkedIn"]);
  });
});

describe("names and signatures: the profile's own words, or the user's", () => {
  it("a remembered or taught name never goes in: the profile's does", () => {
    const box = field("Last Name");
    expect(gate(box, copyOf(), { values: ["Okafor-Lindqvst"], source: "learned", key: "last_name" })).toEqual({ values: ["Okafor-Lindqvist"], source: "profile", key: "last_name" });
    const taught = taughtDecision(field("Your Name"), { answer: "Wren Okafor-Lindqvst" }, copyOf());
    expect(gate({ ...field("Your Name"), kind: "text" }, copyOf(), { ...taught, key: "full_name" })).toMatchObject({ values: ["Wren Okafor-Lindqvist"], source: "profile" });
    // No profile name: nothing (never a remembered one).
    expect(gate(box, copyOf({ values: values({ ...PROFILE, last_name: "" }) }), { values: ["X"], source: "learned", key: "last_name" })).toMatchObject({ skip: "no_data" });
  });

  it("the full name is the profile's first and last, letter for letter", () => {
    expect(resolve(field("Your Name"), copyOf()).values).toEqual(["Wren Okafor-Lindqvist"]);
  });

  it("a signature box is the user's", () => {
    expect(isSignatureBox(field("Type your full legal name as your signature"))).toBe(true);
    expect(isSignatureBox(field("Experience with signature tools", "radio"))).toBe(false);
    expect(gate(field("Signature"), copyOf(), { values: ["Wren Okafor-Lindqvist"], source: "profile", key: "full_name" })).toMatchObject({ skip: "consent" });
  });
});

describe("real Greenhouse pages (saved live 2026-12-04)", () => {
  const PAGE = "https://job-boards.greenhouse.io/northwindpayroll/jobs/6522701";

  it("required 'salary expectations (Base/OTE)': never typed with the job's pay unknown, listed with why", async () => {
    const doc = real("greenhouse-c1-1.html", PAGE);
    const fields = fieldsOf(doc);
    const salary = find(fields, /salary expectations/i);
    expect(salary).toMatchObject({ kind: "text" });
    expect(salary.hints.required).toBe(true);
    expect(resolve(salary, copyOf())).toMatchObject({ skip: "pay_range", offer: "95000" });
    // The whole page filled: the box stays empty and is in "Needs you" with its note.
    const s = createSession({ doc, send: async () => ({}), visible: () => true });
    // Its lists never answer here: page time is run forward, not waited out (as test/bank does).
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
    try {
      let done = false;
      s.fillKnown(copyOf()).finally(() => (done = true));
      for (let t = 0; !done && t < 480; t++) {
        await new Promise((r) => setImmediate(r)); // real work first (see votes-072)
        await vi.advanceTimersByTimeAsync(250);
      }
    } finally {
      vi.useRealTimers();
    }
    expect(salary.el.value).toBe("");
    const need = s.report().need_you.find((n) => /salary expectations/i.test(n.label));
    expect(need).toMatchObject({ reason: "pay_range", note: expect.stringMatching(/isn't known here/), saved: "95000" });
    // The job's pay known, around the profile's: it goes in.
    expect(resolve(salary, copyOf({ pay: { min: 85000, max: 110000, period: "yearly" } })).values).toEqual(["95000"]);
  }, 60_000);

  it("'Your current Compensation' never takes anything; 'Your expected compensation' only where it fits", () => {
    const doc = real("greenhouse-c1-2.html", "https://job-boards.greenhouse.io/brightloop/jobs/8198286");
    const fields = fieldsOf(doc);
    const current = find(fields, /current Compensation/i);
    const expected = find(fields, /expected compensation/i);
    const remembered = [{ question_key: current.key, answer: "100000" }, { question_key: "desired total annual compensation", answer: "100000" }];
    expect(resolve(current, copyOf({ answers: remembered }))).toMatchObject({ skip: "pay_range" });
    expect(resolve(expected, copyOf({ answers: remembered }))).toMatchObject({ skip: "pay_range" });
    expect(resolve(expected, copyOf({ answers: remembered, pay: { min: 90000, max: 120000, period: "yearly" } })).values).toEqual(["95000"]);
  });

  it("desired salary, work authorization and sponsorship on another real form", () => {
    const doc = real("greenhouse-c1-3.html", "https://job-boards.greenhouse.io/kestrelmedia/jobs/8163450");
    const fields = fieldsOf(doc);
    expect(resolve(find(fields, /desired salary/i), copyOf())).toMatchObject({ skip: "pay_range" });
    // "…for any employer … without any restrictions?": authorized AND needing no sponsorship (spec 057).
    const auth = find(fields, /legally authorized to work/i);
    const d = resolve(auth, copyOf());
    expect(d).toMatchObject({ key: "work_unrestricted", values: ["Yes"] });
    const sponsor = find(fields, /require sponsorship/i);
    expect(resolve(sponsor, copyOf())).toMatchObject({ key: "requires_sponsorship", values: ["No"] });
    // "How did you hear about this job?": the job's board, else the profile's answer to check (spec 057).
    const heard = find(fields, /hear about this job/i);
    expect(resolve(heard, copyOf())).toMatchObject({ values: ["LinkedIn"], check: expect.stringMatching(/isn't known/) });
    expect(resolve(heard, copyOf({ foundOn: "Indeed" })).values).toEqual(["Indeed"]);
  });
});

describe("Workday's My Information (bug 2fd6b7cb)", () => {
  const noPreferred = () => copyOf({ values: values({ ...PROFILE, preferred_name: null }) });

  it("'I have a preferred name' is ticked for the name typed into a preferred-name box before, which then fills its box", () => {
    const tick = field("I have a preferred name", "checkbox");
    expect(resolve(tick, noPreferred())).toMatchObject({ skip: "unknown", quiet: true });
    const saved = [{ question_key: "preferred first name", answer: "Bram" }];
    expect(resolve(tick, { ...noPreferred(), answers: saved })).toMatchObject({ values: ["Yes"], source: "learned" });
    const box = { ...field("First Name"), hints: { group: "Preferred Name" } };
    expect(resolve(box, { ...noPreferred(), answers: saved })).toMatchObject({ values: ["Bram"], key: "preferred_name" });
    // The profile's own preferred name wins; the legal name or a Yes is never one.
    expect(resolve(tick, { ...copyOf({ values: values({ ...PROFILE, preferred_name: "Ren" }) }), answers: saved })).toMatchObject({ values: ["Yes"], source: "profile" });
    expect(resolve(tick, { ...noPreferred(), answers: [{ question_key: "preferred first name", answer: "Wren" }] })).toMatchObject({ skip: "unknown" });
    expect(resolve(tick, { ...noPreferred(), answers: [{ question_key: "preferred name", answer: "Yes" }] })).toMatchObject({ skip: "unknown" });
  });

  it("an optional Phone Extension is left empty quietly; a required one is listed", () => {
    const ext = { ...field("Phone Extension"), hints: { id: "phoneNumber--extension" } };
    expect(resolve(ext, copyOf())).toMatchObject({ skip: "unknown", quiet: true });
    expect(resolve({ ...ext, hints: { ...ext.hints, required: true } }, copyOf())).toEqual({ skip: "unknown" });
  });
});

// The real JazzHR page belongs to PR #142 (the 053 real-pages builder): these
// run once it's in the tree, and are skipped until then.
const JAZZ = join(here, "real", "jazzhr-a-1.html");

describe("links: only into a box that asks for the link", () => {
  const withLinks = () => copyOf({ values: values({ ...PROFILE, github_url: "https://github.com/wren-example", linkedin_url: "https://www.linkedin.com/in/wren-example", portfolio_url: "https://wren.example" }) });

  it("a Yes/No list that only mentions GitHub never gets the GitHub link", () => {
    const cicd = field("Have you built or maintained CI/CD pipelines (e.g. GitHub Actions, Jenkins)?", "select", opts("-- No answer --", "Yes", "No"));
    expect(resolve(cicd, withLinks())).toMatchObject({ skip: "unknown" });
    expect(gate(cicd, withLinks(), { values: ["https://github.com/wren-example"], source: "profile", key: "github_url" })).toMatchObject({ skip: "unknown" });
    expect(resolve(field("Do you have a LinkedIn profile?", "radio", opts("Yes", "No")), withLinks()).values?.[0] ?? "").not.toMatch(/linkedin\.com/);
  });

  it("a text box asking for the link gets it, however it's worded", () => {
    for (const [q, link] of [
      ["GitHub profile URL", "https://github.com/wren-example"],
      ["Can you share your GitHub profile?", "https://github.com/wren-example"],
      ["Do you have a LinkedIn profile? If so, please share the link", "https://www.linkedin.com/in/wren-example"],
      ["Portfolio URL", "https://wren.example"],
      ["LinkedIn Profile", "https://www.linkedin.com/in/wren-example"],
    ])
      expect([q, resolve(field(q), withLinks()).values?.[0]]).toEqual([q, link]);
  });

  it("a text question that only mentions the site gets no link", () => {
    expect(resolve(field("Have you used GitHub Actions? Please describe."), withLinks()).values).toBeUndefined();
    expect(resolve(field("Have you built CI/CD pipelines (e.g. GitHub Actions)?"), withLinks()).values).toBeUndefined();
  });
});

describe("learning: only what the user really typed or chose", () => {
  // JazzHR's own Yes/No list markup (as on the real page in PR #142), questions invented.
  const list = (id, q) =>
    `<div class="form-group"><label for="q${id}" class="control-label">${q}<i class="asterisk">*</i></label><select id="q${id}" name="resumator-questionnaire[${id}]" class="form-control resumator-select-field"><option value="resumator_no_selection" selected>-- No answer --</option><option value="Yes">Yes</option><option value="No">No</option></select></div>`;
  const page = () => {
    const win = new Window({ url: "https://northwind.applytojob.com/apply/AAAAAAAA02/Dispatcher" });
    win.document.write(`<form>${list(1, "Are you comfortable working weekends?")}${list(2, "Do you have forklift experience?")}${list(3, "Can you lift 50 pounds?")}<div class="form-group"><label for="t1">Which shift do you prefer?</label><input id="t1" type="text"></div></form>`);
    return win.document;
  };

  it("a page default or a value the browser restored is never learned; the user's own change is", async () => {
    const doc = page();
    const touched = new Set();
    const s = createSession({ doc, send: async () => ({}), visible: () => true, userEdited: (el) => touched.has(el) });
    await s.fillKnown(copyOf());
    doc.getElementById("q1").value = "Yes"; // restored by the browser on a reload: no user event
    doc.getElementById("q2").value = "No"; // the user's own change
    touched.add(doc.getElementById("q2"));
    doc.getElementById("t1").value = "Nights"; // typed without a trusted input (a page script)
    expect(s.typedAnswers().map((a) => [a.question_text, a.answer])).toEqual([["Do you have forklift experience?", "No"]]);
    touched.add(doc.getElementById("t1"));
    expect(s.typedAnswers().map((a) => a.answer)).toEqual(["No", "Nights"]);
  });
});

describe.skipIf(!existsSync(JAZZ))("real JazzHR page (test/real/jazzhr-a-1.html, from PR #142)", () => {
  const URL = "https://northwind.applytojob.com/apply/AAAAAAAA01/Software-Engineer";
  const withGithub = () => copyOf({ values: values({ ...PROFILE, github_url: "https://github.com/wren-example", linkedin_url: "https://www.linkedin.com/in/wren-example" }) });

  it("a Yes/No list that only mentions GitHub never gets the GitHub link", () => {
    const fields = fieldsOf(real("jazzhr-a-1.html", URL));
    const cicd = find(fields, /CI\/CD pipelines/);
    expect(cicd.kind).toBe("select");
    const d = resolve(cicd, withGithub());
    expect(d.values?.[0] ?? "").not.toMatch(/github\.com/);
    expect(d).toMatchObject({ skip: "unknown" });
    // Even taught as the GitHub link, a list never takes one.
    expect(gate(cicd, withGithub(), { values: ["https://github.com/wren-example"], source: "profile", key: "github_url" })).toMatchObject({ skip: "unknown" });
    // A box asking for the link still gets it.
    expect(resolve(field("GitHub profile URL"), withGithub()).values).toEqual(["https://github.com/wren-example"]);
    expect(resolve(field("Have you used GitHub Actions? Please describe."), withGithub()).values).toBeUndefined();
  });

  it("learns only what the user really chose: never the page's untouched lists", async () => {
    const doc = real("jazzhr-a-1.html", URL);
    const touched = new Set();
    const s = createSession({ doc, send: async () => ({}), visible: () => true, userEdited: (el) => touched.has(el) });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
    try {
      let done = false;
      s.fillKnown(withGithub()).finally(() => (done = true));
      for (let t = 0; !done && t < 480; t++) {
        await new Promise((r) => setImmediate(r)); // real work first (see votes-072)
        await vi.advanceTimersByTimeAsync(250);
      }
    } finally {
      vi.useRealTimers();
    }
    const select = (id) => doc.getElementById(`resumator-questionnaire-q${id}`);
    // The browser restores a value on a reload (no user event): never learned.
    select("3094620").value = "No"; // security clearance
    select("3094616").value = "Yes"; // Linux
    // The user really answers one (a trusted change, as autofill.entry.js sees it).
    select("3094612").value = "Yes";
    touched.add(select("3094612"));
    const learned = s.typedAnswers().map((a) => [a.question_text, a.answer]);
    expect(learned).toEqual([["Have you built web applications with React and TypeScript, or a similar frontend framework?", "Yes"]]);
  });
});

describe("an older saved address never beats the profile's (bug 3f2d1acb)", () => {
  it("on a real saved iCIMS page: the profile's street goes in, the old answer is offered to forget", () => {
    const win = new Window({ url: "https://careers-northwind.icims.com/jobs/1001/job/candidate" });
    win.document.write(readFileSync(join(here, "bank", "pages", "icims-1-step2.html"), "utf8").replace(/<script[\s\S]*?<\/script>/gi, ""));
    const street = fieldsOf(win.document).find((f) => f.kind === "text" && /address/i.test(f.question) && !/2|email/i.test(f.question));
    expect(street).toBeTruthy();
    const old = [{ question_key: street.key, answer: "9 old mill rd" }, { question_key: "@address_line1", answer: "9 old mill rd" }];
    const d = resolve(street, copyOf({ answers: old }));
    expect(d).toMatchObject({ values: ["18 Fernwick Way"], source: "profile" });
    expect(d.stale).toMatchObject({ answer: "9 old mill rd" });
  });
});

describe("real Workday questionnaire markup (public sources, cited in the page)", () => {
  const URL = "https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Maplewood-OR/Dispatcher_JR-2207/apply/applyManually";

  it("two Yes answers, the follow-ups and the salary box", () => {
    const fields = fieldsOf(real("workday-c1-1.html", URL));
    const auth = find(fields, /legally authorized/i);
    expect(auth.kind).toBe("combobox");
    const a = resolve(auth, copyOf());
    expect(a.pick(opts("Select One", WD_YES_VISA, WD_YES_FREE, "No"))).toBe(2);
    expect(resolve(find(fields, /require sponsorship/i), copyOf())).toMatchObject({ values: ["No"] });
    for (const re of [/current immigration status\?/i, /max-out/i]) {
      const d = resolve(find(fields, re), copyOf());
      expect(d.pick(opts("Select One", "H-1B", "TN", "Not Applicable"))).toBe(3);
    }
    expect(resolve(find(fields, /salary expectations/i), copyOf())).toMatchObject({ skip: "pay_range" });
  });
});
