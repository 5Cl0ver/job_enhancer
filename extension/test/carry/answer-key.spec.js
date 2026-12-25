// The carry scoreboard's own answer key (spec 091): what a question means and
// what the made-up applicant answers. The scoreboard is only as honest as this
// key, so its rules are pinned here (made-up wordings, no real page).
import { describe, expect, it } from "vitest";
import { TELLTALE, choiceFor, meaningOf, rightAnswer, yearsAsked } from "./lib/meanings.mjs";

const id = (label, kind = "text", options = []) => meaningOf(label, kind, options)?.id ?? null;

describe("what a question means", () => {
  it("tells work authorization from sponsorship", () => {
    expect(id("Will you now or in the future require visa sponsorship?")).toBe("sponsorship");
    expect(id("Are you legally authorized to work in the United States?")).toBe("work_auth");
    // "authorized … without sponsorship" is answered Yes by someone who needs none.
    const q = meaningOf("Are you legally authorized to work in the United States without benefit of sponsorship?");
    expect(q.id).toBe("work_auth");
    expect(rightAnswer(q, "Yes")).toBe(true);
    expect(rightAnswer(q, "No")).toBe(false);
  });

  it("reads a company's note as a note, not as the question", () => {
    expect(id("Are you authorised to work full time in the US? Please note that we do not sponsor visas.")).toBe("work_auth");
    expect(id("Will you now or in the future require our support with your work authorization in the country?")).toBe("sponsorship");
    expect(id("If you heard about us through a referral, please state the employee's name.")).toBe(null);
    expect(id("Do you feel comfortable driving a company van 5 days a week?")).toBe(null);
    expect(id("Do you require any form of sponsorship to work in the UK?")).toBe(null);
    expect(id("If you're not authorized to work at the stated location, what sponsorship would you require?")).toBe(null);
    expect(id("Will you require a reasonable accommodation for an on-site interview?")).toBe(null);
    expect(id("Are you able to work from our Foster City, CA HQ 3 days per week?", "buttons", ["Yes", "No"])).toBe("onsite"); // not the applicant's city
    expect(id("Are you able to commute 5 days a week to the downtown office?")).toBe("onsite");
    expect(id("Are you willing to work from our New York Office 5 days a week?")).toBe("onsite");
    // Prove run (fresh pages): a note after the question is not the question; a permit or visa "support" is sponsorship; "working in our … office".
    const note = meaningOf("Are you authorised to work in the country in which this role is located? (We sponsor immigration for some roles so we encourage you to still apply if you require sponsorship.)");
    expect(note.id).toBe("work_auth");
    expect(rightAnswer(note, "I am authorised to work in the country which this role is located (citizen, permanent resident etc)")).toBe(true);
    const permit = meaningOf("Do you, now or in the future, require a work permit, visa, or additional right to work support for the country where you are applying to work?");
    expect(permit.id).toBe("sponsorship");
    expect(rightAnswer(permit, "No")).toBe(true);
    expect(rightAnswer(permit, "Yes")).toBe(false);
    expect(id("Are you open to working in our Springfield office, 4 days/week?")).toBe("onsite");
  });

  it("knows the many wordings of the same question", () => {
    for (const w of ["How did you hear about this position?", "Where did you first hear about this role?", "How did you find out about us? How did you hear about us"]) expect(id(w)).toBe("how_heard");
    for (const w of ["Desired Pay", "What are your salary expectations?", "Salary requirements", "What is your desired pay rate/salary?"]) expect(id(w)).toBe("salary");
    expect(id("Are you at least 18 years of age?")).toBe("over_18");
  });

  it("has no opinion on what only looks alike", () => {
    expect(id("What is your current salary?")).toBe(null);
    expect(id("If you were referred, who referred you?")).toBe(null);
    expect(id("Title")).toBe("job_title"); // a job title, never where you heard about the job
    expect(id("Autofill from resume", "file")).toBe(null);
    expect(id("Resume/CV", "file")).toBe("resume_file");
  });

  it("answers a years question from the applicant's four years", () => {
    expect(yearsAsked("Do you have at least 5 years of IT support experience?")).toBe(5);
    expect(yearsAsked("Do you have at least one year of desktop support experience?")).toBe(1);
    const five = meaningOf("Do you have at least 5 years of IT support experience?", "radio", ["Yes", "No"]);
    const two = meaningOf("Do you have 2+ years of experience in IT support or help desk?", "radio", ["Yes", "No"]);
    expect(rightAnswer(five, "No")).toBe(true);
    expect(rightAnswer(two, "Yes")).toBe(true);
    expect(five.group).toBe(two.group); // one answer (the years) settles both
    // Years in someone else's line of work are not the applicant's to carry.
    expect(id("Do you have 3+ years of experience in pharmacy operations?", "radio", ["Yes", "No"])).toBe(null);
  });
});

describe("the applicant's choice among a question's choices", () => {
  it("picks the honest one, or none", () => {
    const race = meaningOf("Race or Ethnicity", "radio");
    expect(choiceFor(race, ["White (not Hispanic or Latino)", "Hispanic or Latino", "Asian"])).toBe("Hispanic or Latino");
    expect(choiceFor(race, ["White (not Hispanic or Latino)", "Asian"])).toBe(null);
    const heard = meaningOf("How did you hear about us?", "select");
    expect(choiceFor(heard, ["LinkedIn", "Indeed", "Company Website / Careers Page"])).toBe("Company Website / Careers Page");
    expect(choiceFor(heard, ["LinkedIn", "Indeed", "Referral"])).toBe(null);
    const gender = meaningOf("I identify my gender as:", "select");
    expect(choiceFor(gender, ["Woman", "Man", "Non-binary"])).toBe("Man");
  });

  it("calls a wrong value wrong", () => {
    expect(rightAnswer(meaningOf("Desired salary"), "75,000 USD a year")).toBe(true);
    expect(rightAnswer(meaningOf("Desired salary"), "Company website")).toBe(false);
    expect(rightAnswer(meaningOf("Will you require sponsorship?"), "Yes")).toBe(false);
    expect(rightAnswer(meaningOf("Veteran status"), "I do not wish to answer")).toBe(false);
  });

  it("spots an answer sitting under the wrong question", () => {
    const tell = (v) => TELLTALE.find((x) => x.test(v))?.id ?? null;
    expect(tell("Careers Page")).toBe("how_heard");
    expect(tell("$75,000")).toBe("salary");
    expect(tell("Portland")).toBe(null);
  });

  it("holds nothing for what the applicant took out of the profile", () => {
    expect(meaningOf("LinkedIn Profile").known).toBe("none");
    expect(meaningOf("Portfolio URL").known).toBe("none");
  });
});
