// @vitest-environment happy-dom
// Spec 091 FR-201 (T201): a pick in a drawn list (react-select, as on
// Greenhouse and Ashby) is read as what the box shows, so the user's own
// pick is seen as a change and learned. Made-up page.
import { beforeEach, describe, expect, it } from "vitest";
import { shownValue } from "../src/autofill/widgets.js";

const PAGE = `
  <label id="q1-label" for="q1">Do you have 5 years of IT support experience?</label>
  <div class="select__control">
    <div class="select__value-container">
      <div class="select__placeholder">Select...</div>
      <div class="select__input-container"><input id="q1" role="combobox" aria-expanded="false" value=""></div>
    </div>
  </div>
  <div class="select__control" id="many">
    <div class="select__value-container">
      <div class="select__multi-value"><div class="select__multi-value__label">Python</div></div>
      <div class="select__multi-value"><div class="select__multi-value__label">Go</div></div>
      <input id="q2" role="combobox" value="">
    </div>
  </div>
  <input id="plain" value="">
  <input id="typed" role="combobox" value="Port">`;

describe("what a drawn list shows (091 FR-201)", () => {
  beforeEach(() => {
    document.body.innerHTML = PAGE;
  });

  it("nothing picked: empty, as before", () => {
    expect(shownValue(document.querySelector("#q1"))).toBe("");
  });

  it("a pick shows beside the empty search box: that is the box's value", () => {
    const box = document.querySelector("#q1");
    const before = shownValue(box);
    box.closest(".select__value-container").querySelector(".select__placeholder").outerHTML = '<div class="select__single-value">No</div>';
    expect(shownValue(box)).toBe("No");
    expect(shownValue(box)).not.toBe(before); // seen as a change: the user's pick
  });

  it("several picks are read together; what is being typed is the typed text", () => {
    expect(shownValue(document.querySelector("#q2"))).toBe("Python, Go");
    expect(shownValue(document.querySelector("#typed"))).toBe("Port");
  });

  it("a plain box is untouched", () => {
    expect(shownValue(document.querySelector("#plain"))).toBe("");
  });
});
