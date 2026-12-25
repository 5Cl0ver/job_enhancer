// Spec 091 FR-402: a site is named as a person says it. Made-up companies.
import { describe, expect, it } from "vitest";
import { siteName } from "../src/autofill/siteName.js";
import { cardText } from "../src/autofill/answerOnce.js";
import { chipFor } from "../panel/src/lib/sources.ts";

describe("siteName", () => {
  it.each([
    ["jobs.lever.co", "", "Lever"],
    ["jobs.lever.co/kelso", "", "Kelso (Lever)"],
    ["https://jobs.lever.co/kelso/0d1c9f4e-aaaa-bbbb-cccc-000000000000/apply", "", "Kelso (Lever)"],
    ["job-boards.greenhouse.io/northwind", "", "Northwind (Greenhouse)"],
    ["job-boards.greenhouse.io", "", "Greenhouse"],
    ["jobs.ashbyhq.com/harborline", "", "Harborline (Ashby)"],
    ["apply.workable.com/fernbrook", "", "Fernbrook (Workable)"],
    ["marlow-mining-group.breezy.hr", "", "Marlow Mining Group (Breezy)"],
    ["kelso.recruitee.com", "", "Kelso (Recruitee)"],
    ["kelso.bamboohr.com", "", "Kelso (BambooHR)"],
    ["fernbrook.wd5.myworkdayjobs.com", "", "Fernbrook (Workday)"],
    ["jobs.jobvite.com/northwind", "", "Northwind (Jobvite)"],
    ["jobs.lever.co", "Harborline Health", "Harborline Health (Lever)"],
    ["www.careers.northwind.example", "", "careers.northwind.example"],
    ["careers.northwind.example", "Northwind", "careers.northwind.example"],
    ["apply.example-ats.com", "Kelso", "Kelso (apply.example-ats.com)"],
    ["", "", ""],
  ])("%s + %s → %s", (site, company, want) => {
    expect(siteName(site, company)).toBe(want);
  });

  it("never the raw host of a known system (the tester's 'jobs.Jever.co')", () => {
    const card = cardText({ site: "jobs.lever.co", answered_at: "2026-12-16T10:00:00Z", wording: "How did you hear about us?", value: "Careers Page" });
    expect(card).toBe('On Lever (Dec 16, 2026) you answered "How did you hear about us?": Careers Page. Use it here?');
    expect(card).not.toMatch(/lever\.co/i);
    expect(chipFor({ kind: "your_answer", site: "job-boards.greenhouse.io/northwind" })).toBe("Your answer on Northwind (Greenhouse)");
  });

  it("the card names the company when the app sends it", () => {
    expect(cardText({ site: "jobs.lever.co", company: "Kelso", value: "Yes" })).toBe("On Kelso (Lever) you answered: Yes. Use it here?");
  });
});

// 091 climb 1: a time the app sends with no zone is UTC, never this computer's own.
import { instantOf } from "../src/autofill/answerOnce.js";
describe("a time with no zone is the app's UTC", () => {
  it("reads the same moment with or without a Z", () => {
    expect(instantOf("2026-12-25T02:32:12.523272")).toBe(Date.parse("2026-12-25T02:32:12.523Z"));
    expect(instantOf("2026-12-25 02:32:12")).toBe(Date.parse("2026-12-25T02:32:12Z"));
    expect(instantOf("2026-12-25T02:32:12Z")).toBe(Date.parse("2026-12-25T02:32:12Z"));
    expect(instantOf("2026-12-24T18:32:12-08:00")).toBe(Date.parse("2026-12-25T02:32:12Z"));
    expect(Number.isNaN(instantOf("soon"))).toBe(true);
  });
});
