// @vitest-environment happy-dom
// Spec 091, climb round 1: a group of choices is named by its question, not
// by the help line between the question and the choices. Seen live (Ashby):
//   <label>Are you able to work from our … HQ 3 days per week?</label>
//   <div class="…question-description"><p>*if open to relocation in order to
//     accommodate, please select "Yes".</p></div>
//   <div role="group"><button>Yes</button><button>No</button></div>
// was read as the help line, taken for "willing to relocate?" and answered
// "No" — a wrong fill on an office-days question. Made-up page and applicant.
import { describe, expect, it } from "vitest";
import { collectFields } from "../src/autofill/scan.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";

const QUESTION = "Are you able to work from our Harborview, OR HQ 3 days per week?";
const HELP = '*if open to relocation in order to accommodate, please select "Yes".';
const page = (between) => {
  document.body.innerHTML = `
    <form>
      <div class="_fieldEntry_x ashby-application-form-field-entry">
        <label class="_heading_x ashby-application-form-question-title" for="q1">${QUESTION}</label>
        ${between}
        <div role="group" class="_yesno_x">
          <button type="button" aria-pressed="false">Yes</button>
          <button type="button" aria-pressed="false">No</button>
          <input type="checkbox" tabindex="-1" name="q1" style="display:none">
        </div>
      </div>
    </form>`;
  return collectFields(document, { visible: () => true }).find((f) => f.kind === "buttons");
};
const PROFILE = { first_name: "Wren", last_name: "Calloway", country: "United States", willing_to_relocate: false };
const copy = () => ({ values: profileValues(PROFILE, "wren@example.com", new Date("2026-12-24T12:00:00")), answers: [], taught: [] });

describe("a Yes / No group with a help line under its question", () => {
  it("is named by the question", () => {
    expect(page(`<div class="_description_x ashby-application-form-question-description"><p>${HELP}</p></div>`).question).toBe(QUESTION);
    expect(page(`<p class="help-text">${HELP}</p>`).question).toBe(QUESTION);
    expect(page(`<small class="field-hint">${HELP}</small>`).question).toBe(QUESTION);
  });
  it("with no help line: as before", () => {
    expect(page("").question).toBe(QUESTION);
  });
  it("is never answered as the relocation question", () => {
    const field = page(`<div class="_description_x ashby-application-form-question-description"><p>${HELP}</p></div>`);
    const d = resolve({ ...field, key: QUESTION.toLowerCase() }, copy());
    expect(d.values).toBeUndefined();
  });
  it("a help line that is all the group has still names it", () => {
    document.body.innerHTML = `<form><div><div class="question-description">Do you have a valid passport?</div><div role="group"><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button></div></div></form>`;
    expect(collectFields(document, { visible: () => true }).find((f) => f.kind === "buttons").question).toBe("Do you have a valid passport?");
  });
});
