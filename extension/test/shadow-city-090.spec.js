// Spec 090 FR-507: a City type-ahead inside a shadow root whose suggestions
// show in ANOTHER component's shadow root (as SmartRecruiters may: the real
// SBT Global page needs a recording, T602). Only options that weren't there
// before typing count. Made-up lab page in happy-dom.
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { writeField } from "../src/autofill/widgets.js";

function cityPage() {
  const w = new Window();
  const doc = w.document;
  doc.body.innerHTML = '<form id="f"><spl-input id="city-host"></spl-input><spl-popover id="pop-host"></spl-popover></form>';
  const inputRoot = doc.getElementById("city-host").attachShadow({ mode: "open" });
  inputRoot.innerHTML = '<label for="c">City</label><input id="c" role="combobox" aria-autocomplete="list" aria-expanded="false">';
  const popRoot = doc.getElementById("pop-host").attachShadow({ mode: "open" });
  const input = inputRoot.getElementById("c");
  const CITIES = ["Portland, Oregon, United States", "Portland, Maine, United States", "Salem, Oregon, United States"];
  input.addEventListener("input", () => {
    popRoot.innerHTML = "";
    const q = input.value.trim().toLowerCase();
    if (!q) return;
    const ul = doc.createElement("ul");
    ul.setAttribute("role", "listbox");
    for (const c of CITIES.filter((x) => x.toLowerCase().startsWith(q))) {
      const li = doc.createElement("li");
      li.setAttribute("role", "option");
      li.textContent = c;
      li.addEventListener("click", () => {
        input.value = c;
        popRoot.innerHTML = "";
      });
      ul.appendChild(li);
    }
    popRoot.appendChild(ul);
    input.setAttribute("aria-expanded", "true");
  });
  return { input, field: { id: "c", el: input, kind: "combobox", question: "City", hints: {} } };
}

describe("a City search inside a shadow root (FR-507)", () => {
  it("picks the one suggestion that is the user's city, from another component", { timeout: 30_000 }, async () => {
    const { input, field } = cityPage();
    const r = await writeField(field, ["Salem, Oregon, United States", "Salem"]);
    expect(input.value).toBe("Salem, Oregon, United States");
    expect(r.ok).toBe(true);
  });
});
