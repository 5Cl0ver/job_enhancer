// @vitest-environment happy-dom
// Spec 060 D: a dropdown a web component draws inside its own shadow root
// (the box is role="button" with aria-expanded, its list beside it in the
// same shadow root) is read as a list, named by the component around it.
// The real-browser lab (e2e/shadow-lists-060.spec.js) fills it. Invented page.
import { describe, expect, it } from "vitest";
import { collectFields } from "../src/autofill/scan.js";
import { readField } from "../src/autofill/widgets.js";

const LIST = `
  <div class="combo">
    <div class="trigger" role="button" tabindex="0" aria-expanded="false" aria-labelledby="label selected-label select-placeholder">
      <span id="select-placeholder" part="placeholder">Pick one of these</span>
    </div>
    <div class="pane">
      <input id="filter" type="text" role="combobox" aria-controls="listbox" aria-label="Enter text to filter your options">
      <div role="listbox" id="listbox">
        <div role="option" value="OR">OR - Oregon</div>
        <div role="option" value="WA">WA - Washington</div>
      </div>
    </div>
  </div>`;

/** A page with one such list: `outer` wraps it in a second component. */
function page(hostHtml, { outer = false } = {}) {
  const doc = new DOMParser().parseFromString(`<form><label for="first">First name</label><input id="first">${hostHtml}</form>`, "text/html");
  let host = doc.querySelector("[data-host]");
  if (outer) {
    host.attachShadow({ mode: "open" }).innerHTML = "<x-select></x-select>";
    host = host.shadowRoot.querySelector("x-select");
  }
  host.attachShadow({ mode: "open" }).innerHTML = LIST;
  return { doc, trigger: host.shadowRoot.querySelector(".trigger") };
}

const fieldsOf = (doc) => collectFields(doc, { visible: () => true });

describe("a list drawn inside a shadow root", () => {
  it("is one list, named by the component around it; its filter box is never a question", () => {
    const { doc, trigger } = page('<label id="st">State / Territory<span>*</span></label><x-field data-host id="addr_state" label-text="State / Territory" aria-labelledby="st" required="true"></x-field>', { outer: true });
    const fields = fieldsOf(doc);
    expect(fields.map((f) => [f.kind, f.question])).toEqual([
      ["text", "First name"],
      ["combobox", "State / Territory"],
    ]);
    const list = fields[1];
    expect(list.el).toBe(trigger);
    expect(list.mark).toBe(doc.getElementById("addr_state"));
    expect(list.hints).toMatchObject({ id: "addr_state", required: true });
  });

  it("is named by a label for the component, its label-text or its aria-label", () => {
    const q = (html) => fieldsOf(page(html).doc).find((f) => f.kind === "combobox")?.question;
    expect(q('<label for="q1">Have you worked at Tidewell Freight before?</label><x-select data-host id="q1"></x-select>')).toBe("Have you worked at Tidewell Freight before?");
    expect(q('<x-select data-host label-text="Preferred shift"></x-select>')).toBe("Preferred shift");
    expect(q('<x-select data-host aria-label="Select currency type"></x-select>')).toBe("Select currency type");
  });

  it("reads what the box shows as chosen, never its placeholder", () => {
    const { doc, trigger } = page('<x-select data-host label-text="State / Territory"></x-select>');
    const list = fieldsOf(doc).find((f) => f.kind === "combobox");
    expect(readField(list)).toBe("");
    trigger.innerHTML = '<span id="selected-label">OR - Oregon</span>';
    expect(readField(list)).toBe("OR - Oregon");
  });

  it("a press-to-open button with no list beside it is no field", () => {
    const doc = new DOMParser().parseFromString('<form><x-more></x-more><input id="a"><input id="b"></form>', "text/html");
    doc.querySelector("x-more").attachShadow({ mode: "open" }).innerHTML = '<div role="button" aria-expanded="false" tabindex="0">Show more</div><div class="details">More about the job</div>';
    expect(fieldsOf(doc).map((f) => f.kind)).toEqual(["text", "text"]);
  });
});
