// @vitest-environment happy-dom
// Spec 091 FR-104 (T104, T101's table B): a personal detail is never put in
// a box that names another owner or thing. Every row was seen written into
// a page on 0.98.0 (two of them live). Made-up applicant.
import { describe, expect, it } from "vitest";
import { notMine } from "../src/autofill/classify/notMine.js";
import { profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";

const PROFILE = {
  first_name: "Wren",
  last_name: "Calloway",
  phone: "5035550142",
  address_line1: "12 Harbor Lane",
  city: "Harborview",
  state: "OR",
  postal_code: "97201",
  country: "United States",
  linkedin_url: "https://www.linkedin.example/in/wren-calloway",
  portfolio_url: "https://wren.example.com",
};
const copy = () => ({ values: profileValues(PROFILE, "wren@example.com", new Date("2026-12-24T12:00:00")), answers: [], taught: [] });
const box = (question, kind = "text") => ({ id: "b", key: question.toLowerCase(), question, kind, options: [], hints: {} });

// [label, the key today's path reads it as (when it reads one)]
const NOT_MINE = [
  "Manager's LinkedIn",
  "Company LinkedIn page",
  "Company website",
  "Employer website",
  "Work email",
  "Supervisor's email",
  "Reference phone number",
  "Company address",
  "Previous employer address",
  "Employer city",
  "Country where you studied",
  "Zip code of the store you are applying to",
  "Home Address CEP (Brazil Only)",
  "State of licensure",
  "School website",
  "Emergency contact phone",
];
const MINE = ["First name", "Email", "Phone", "LinkedIn Profile", "Home address", "City", "State", "Zip code", "Country", "Personal website", "Mobile phone", "Current city", "Address line 1"];

describe("the owner guard (091 FR-104)", () => {
  it.each(NOT_MINE)("%s: the user's own detail never goes in", (label) => {
    const field = box(label);
    const d = resolve(field, copy());
    expect(d?.values, `${label} → ${JSON.stringify(d?.values)}`).toBeUndefined();
    // Whatever key today's path reads it as, the guard says it isn't theirs.
    const key = profileKeyFor(field);
    if (key) expect(notMine(label, key) || !["email", "phone", "city", "state", "postal_code", "country", "address_line1", "linkedin_url", "portfolio_url", "github_url"].includes(key), `${label} read as ${key}`).toBe(true);
  });

  it.each(MINE)("%s: still filled", (label) => {
    const d = resolve(box(label), copy());
    expect(d?.values?.length, label).toBeGreaterThan(0);
  });

  it("only personal keys are guarded: a question about the company is asked as before", () => {
    expect(notMine("Company website", "portfolio_url")).toBe(true);
    expect(notMine("Current company", "current_company")).toBe(false);
    expect(notMine("Are you willing to relocate to our office?", "willing_to_relocate")).toBe(false);
    expect(notMine("", "email")).toBe(false);
    expect(notMine("Email", null)).toBe(false);
  });
});

// ── 091 FR-105, FR-106, FR-108: today's path may not answer another question ──
describe("a yes/no the profile knows is not every question that shares its word", () => {
  const YN = [{ label: "Yes" }, { label: "No" }];
  const ask = (question, profile = {}) => resolve({ id: "b", key: question.toLowerCase(), question, kind: "radio", options: YN, hints: {} }, { values: profileValues({ ...PROFILE, willing_to_relocate: false, requires_sponsorship: false, address_line2: "Suite 4", ...profile }, "wren@example.com", new Date("2026-12-24T12:00:00")), answers: [], taught: [] });

  it("the plain relocation question is still answered", () => {
    expect(ask("Are you willing to relocate?").values).toEqual(["No"]);
  });

  it("a named place is still the same question (the question bank's own rows)", () => {
    expect(ask("Are you willing to relocate to Harborview if needed?").values).toEqual(["No"]);
  });

  it.each([
    "Are you currently located within, or planning to relocate to be within, a reasonable commute of our San Francisco office?",
    "Do you live in, or are you willing to relocate to, the Denver area?",
  ])("%s: offered on a card, never written", (q) => {
    const d = ask(q);
    expect(d.values).toBeUndefined();
    expect(d).toMatchObject({ skip: "unknown", key: "willing_to_relocate", offer: "No" });
  });

  it("sponsorship for a security clearance is not visa sponsorship", () => {
    expect(ask("Do you need sponsorship for a security clearance?").values).toBeUndefined();
    expect(ask("Will you now or in the future require visa sponsorship?").values).toEqual(["No"]);
  });

  it("'suite' is an address part only", () => {
    const key = (q) => profileKeyFor({ id: "b", key: q.toLowerCase(), question: q, kind: "text", options: [], hints: {} });
    expect(key("Experience with Google suite of products?")).not.toBe("address_line2");
    expect(key("Apartment, suite, etc.")).toBe("address_line2");
    expect(key("Apt / Suite")).toBe("address_line2");
    expect(key("Suite number")).toBe("address_line2");
    expect(key("Address line 2")).toBe("address_line2");
  });
});
