// @vitest-environment happy-dom
// 053 — boxes Job Catcher missed or couldn't operate, tested on REAL saved
// markup where it can be reached (test/real/greenhouse-c2-*.html: public
// Greenhouse apply forms, structure real, text replaced):
//   - "Where do you live?" asked as a whole sentence (city/state/country text,
//     a state-or-province list) is the user's place, never a yes/no about it;
//   - a place list's choice must be the user's place, its state too;
//   - a pick-several list (react-select multi) shows its choice;
//   - a choice that shows its follow-up a little later gets it filled;
//   - an optional phone extension is never "needs you";
//   - Workday skills: short names one at a time, never résumé phrases;
//   - a required empty box in a Workday row (Education) is said.
// Invented applicant (test/bank/profile-alex.json) only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";
import { collectFields } from "../src/autofill/scan.js";
import { requiredErrors } from "../src/autofill/sections/workday.js";
import { REVEAL_WAITS, createSession } from "../src/autofill/session.js";
import { placeFits, readField, skillTerms } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const real = (n) => new DOMParser().parseFromString(readFileSync(join(here, "real", `greenhouse-c2-${n}.html`), "utf8"), "text/html");
const parse = (html) => new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
const alex = JSON.parse(readFileSync(join(here, "bank", "profile-alex.json"), "utf8"));
const copy = () => ({ values: profileValues(alex.profile, alex.email, new Date("2026-11-30T12:00:00"), alex.history), answers: [], history: alex.history, years: 7 });
const visible = (el) => !el.closest("[hidden], [aria-hidden='true']");
const boxOf = (doc, start) => collectFields(doc, { visible }).find((f) => f.question.startsWith(start));

afterEach(() => vi.useRealTimers());

describe("where the user lives, asked as a sentence (real Greenhouse questions)", () => {
  it("'your current city, state, and country' gets the place with its country", () => {
    const f = boxOf(real(1), "Please indicate your current city, state, and country");
    expect(f.kind).toBe("text");
    expect(profileKeyFor(f)).toBe("location_country");
    expect(resolve(f, copy()).values).toEqual(["Maplewood, OR, United States"]);
  });

  it("'Which state or province do you currently live in?' is the state list", () => {
    const f = boxOf(real(3), "Which state or province do you currently live in");
    expect(f.kind).toBe("combobox");
    expect(profileKeyFor(f)).toBe("state");
    expect(resolve(f, copy()).values).toEqual(["Oregon", "OR"]);
  });

  it("'What U.S State do you currently reside in?' stays the state list", () => {
    expect(profileKeyFor(boxOf(real(2), "What U.S State do you currently reside in"))).toBe("state");
  });

  it("a yes/no about living near an office is never the user's place", () => {
    const f = boxOf(real(1), "This role requires that you live near one of our hubs");
    expect(["location", "location_country", "state", "city"]).not.toContain(profileKeyFor(f));
    for (const q of ["Are you currently located within 50 mi of the Harborview area?", "Do you currently live in Oregon?", "Which state would you be willing to relocate to?"]) {
      expect(["location", "location_country", "state"]).not.toContain(profileKeyFor({ question: q, kind: "text", hints: {} }));
    }
  });

  it("where an employer, the job or a school is, is never the user's home", () => {
    for (const q of [
      "Which city is your current employer located in?",
      "Which city and state is your most recent employer located in?",
      "What city is the position you are applying for located in?",
      "Which state or province is your employer based in?",
      "Which state is the company you currently work for based in?",
    ]) {
      expect(profileKeyFor({ question: q, kind: "text", hints: {} })).toBeNull();
    }
  });

  it("the plain 'Location (City)' list is still the place", () => {
    expect(profileKeyFor(boxOf(real(1), "Location (City)"))).toBe("location");
  });
});

describe("a place list's choice is the user's place (Greenhouse 'Location (City)')", () => {
  const fits = placeFits(["Maplewood, OR", "Maplewood, Oregon", "Maplewood"]);
  it("the same town in the same state, however the list words it", () => {
    expect(fits("Maplewood, Oregon, United States")).toBe(true);
    expect(fits("Maplewood, OR, USA")).toBe(true);
    expect(fits("Maplewood")).toBe(true);
  });
  it("never the same name in another state, or a longer name", () => {
    expect(fits("Maplewood, Maryland, United States")).toBe(false);
    expect(fits("Maplewood Heights, Oregon, United States")).toBe(false);
    expect(fits("Maplewood, Ontario, Canada")).toBe(false);
  });
  it("a City list is judged by the whole place (the session passes the profile's place wordings)", () => {
    const placeOf = (profile) => profileValues(profile, "a@example.com").location;
    const oregon = placeFits(placeOf({ city: "Maplewood", state: "OR" }));
    for (const ok of ["Maplewood", "Maplewood, OR", "Maplewood, Oregon, United States", "Maplewood (OR)", "Maplewood OR"]) expect(oregon(ok)).toBe(true);
    for (const no of ["Maplewood, Maryland", "Maplewood (MD)", "Maplewood MD", "Maplewood Heights, OR"]) expect(oregon(no)).toBe(false);
    // No state on the profile: the town alone decides.
    const london = placeFits(placeOf({ city: "London" }));
    expect(london("London, England, United Kingdom")).toBe(true);
    expect(london("London")).toBe(true);
    expect(london("Londonderry, Northern Ireland")).toBe(false);
  });
});

describe("a pick-several list shows its choice (real Greenhouse Race/Ethnicity)", () => {
  it("react-select's chosen chip is read as the box's value", () => {
    const doc = real(2);
    const f = boxOf(doc, "Race/Ethnicity");
    expect(f.kind).toBe("combobox");
    expect(readField(f)).toBe("");
    // What react-select draws for a choice in a multi list (classNamePrefix "select").
    const values = doc.querySelectorAll(".select__value-container--is-multi")[0];
    values.querySelector(".select__placeholder").remove();
    values.insertAdjacentHTML("afterbegin", `<div class="select__multi-value"><div class="select__multi-value__label">I don't wish to answer</div><div role="button" class="select__multi-value__remove" aria-label="Remove I don't wish to answer"></div></div>`);
    expect(readField(f)).toBe("I don't wish to answer");
  });
});

describe("a choice that shows its follow-up a little later", () => {
  it("the question it shows is filled too, within the bounded wait", async () => {
    const doc = parse(`<form>
      <label for="auth">Are you legally authorized to work in the United States?</label>
      <select id="auth"><option value="">Select One</option><option>Yes</option><option>No</option></select>
      <label for="fn">First Name</label><input id="fn" type="text">
      <div id="later"></div></form>`);
    // The site asks its server first: the next question comes after 600 ms.
    doc.getElementById("auth").addEventListener("change", () => {
      setTimeout(() => {
        doc.getElementById("later").innerHTML = `<label for="em">Email Address</label><input id="em" type="text">`;
      }, 600);
    });
    expect(600).toBeLessThan(350 + REVEAL_WAITS.ms);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const s = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
    let done = false;
    s.fillKnown(copy()).finally(() => (done = true));
    for (let t = 0; !done && t < 200; t++) await vi.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
    expect(doc.getElementById("auth").value).toBe("Yes");
    expect(doc.getElementById("em").value).toBe(alex.email);
  });

  it("nothing shown: the wait ends, bounded", async () => {
    const doc = parse(`<form><label for="auth">Are you legally authorized to work in the United States?</label>
      <select id="auth"><option value="">Select One</option><option>Yes</option><option>No</option></select>
      <label for="fn">First Name</label><input id="fn" type="text"></form>`);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const s = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
    let done = false;
    const start = Date.now();
    s.fillKnown(copy()).finally(() => (done = true));
    for (let t = 0; !done && t < 200; t++) await vi.advanceTimersByTimeAsync(50);
    expect(done).toBe(true);
    expect(Date.now() - start).toBeLessThan(3000);
  });
});

describe("an optional phone extension (Workday My Information)", () => {
  it("is never 'needs you'; a required one still is", async () => {
    const page = (required) =>
      parse(`<form><label for="ph">Phone Number</label><input id="ph" type="text" aria-required="true">
        <label for="ext">Phone Extension</label><input id="ext" type="text" ${required ? 'aria-required="true"' : ""}></form>`);
    for (const required of [false, true]) {
      const doc = page(required);
      const s = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
      await s.fillKnown(copy());
      expect(doc.getElementById("ext").value).toBe("");
      const need = s.report().need_you.filter((n) => /Extension/.test(n.label));
      expect(need.length).toBe(required ? 1 : 0);
    }
  });
});

describe("Workday skills: short names, one at a time", () => {
  it("a résumé's skills row becomes names; phrases are never typed", () => {
    expect(skillTerms(["Project & program delivery, Cross-functional roadmaps, Stakeholder management across regions...", "Python; SQL | PowerShell", "• Microsoft Azure", "CI/CD", "C++", ".NET", "python"])).toEqual([
      "Cross-functional roadmaps",
      "Python",
      "SQL",
      "PowerShell",
      "Microsoft Azure",
      "CI/CD",
      "C++",
      ".NET",
    ]);
  });
  it("brackets stay with their name, a row's label and a lone level are no skills", () => {
    expect(skillTerms(["React (Hooks, Redux), TypeScript", "Languages: Go, Rust", "Python - advanced", "Spanish (fluent)", "Expert"])).toEqual(["React", "TypeScript", "Go", "Rust", "Python", "Spanish"]);
  });
  it("at most the cap", () => {
    expect(skillTerms(Array.from({ length: 80 }, (_, i) => `Skill${i}`)).length).toBe(60);
  });
});

describe("a required Workday row box nothing went into (Education left empty)", () => {
  it("is listed before Workday says so; an optional or filled one is not", () => {
    // Workday's own ids (research R4: open-source Workday fillers).
    const doc = parse(`<div aria-labelledby="Education-section"><h3 id="Education-section">Education</h3>
      <div role="group" aria-labelledby="Education-1-panel"><h4 id="Education-1-panel">Education 1</h4>
        <div data-automation-id="formField-schoolName"><label>School or University*</label><input aria-required="true"></div>
        <div data-automation-id="formField-degree"><label>Degree*</label><button aria-haspopup="listbox" aria-required="true">Select One</button></div>
        <div data-automation-id="formField-fieldOfStudy"><label>Field of Study</label><input></div>
        <div data-automation-id="formField-gpa"><label>Overall Result (GPA)*</label><input aria-required="true" value="3.5"></div>
      </div></div>`);
    expect(requiredErrors(doc).map((f) => f.question)).toEqual(["Education 1 · School or University", "Education 1 · Degree"]);
  });
});
