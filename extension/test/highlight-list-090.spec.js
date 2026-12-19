// Spec 090 US4 (FR-401 to FR-403): a list that picks its HIGHLIGHTED row on
// a click, as BambooHR's lists may (the cause on Anova is unproven: needs a
// recording, T602). Made-up lab lists in happy-dom:
//
// - The highlight follows the mouse (mouseover / pointermove); a click picks
//   the highlighted row, whichever row the click lands on. A row the mouse
//   was last over stays highlighted ("Medical Doctor").
// - Job Catcher moves the mouse onto its row first: "Bachelor of Science"
//   and "Oregon" are picked, never the row under a fake mouse.
// - A list that picks a wrong row anyway (a page that ignores the mouse):
//   ANY other choice is a wrong pick, put back through the list itself; if it
//   won't go back, it's said and never written again on this page.
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { writeField } from "../src/autofill/widgets.js";

function page() {
  const w = new Window();
  const doc = w.document;
  doc.body.innerHTML = '<form id="form"></form>';
  return { w, doc };
}

/**
 * A button list whose click picks the highlighted row. `stuckOn`: the row
 * the (fake) mouse rests on when the list opens. `deaf`: the list ignores
 * the mouse entirely (it always picks `stuckOn`). `noBack`: once a row is
 * picked, the "–Select–" row is gone (it can't go back).
 */
function highlightList(doc, id, labels, { stuckOn = labels.length - 1, deaf = false, noBack = false } = {}) {
  const btn = doc.createElement("button");
  btn.id = id;
  btn.type = "button";
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");
  btn.textContent = "–Select–";
  doc.getElementById("form").appendChild(btn);
  // BambooHR-style hidden <select> holding only the current choice.
  const sel = doc.createElement("select");
  sel.style.display = "none";
  sel.innerHTML = '<option value="">–Select–</option>';
  btn.after(sel);
  let popup = null;
  let lit = null;
  const close = () => {
    popup?.remove();
    popup = null;
    btn.setAttribute("aria-expanded", "false");
  };
  const choose = (label) => {
    btn.textContent = label;
    sel.innerHTML = `<option value="x" selected>${label}</option>`;
    close();
  };
  btn.addEventListener("click", () => {
    if (popup) return close();
    popup = doc.createElement("ul");
    popup.setAttribute("role", "listbox");
    const rows = noBack && btn.textContent !== "–Select–" ? labels : ["–Select–", ...labels];
    rows.forEach((label) => {
      const li = doc.createElement("li");
      li.setAttribute("role", "option");
      li.textContent = label;
      if (label === labels[stuckOn]) lit = li;
      if (!deaf) {
        li.addEventListener("mouseover", () => (lit = li));
        li.addEventListener("pointermove", () => (lit = li));
      }
      li.addEventListener("click", () => choose(lit.textContent === "–Select–" ? "–Select–" : lit.textContent));
      popup.appendChild(li);
    });
    doc.body.appendChild(popup);
    btn.setAttribute("aria-expanded", "true");
  });
  return { field: { id, el: btn, kind: "combobox", question: id, hints: {} }, btn };
}

const DEGREES = ["High School", "Associate Degree", "Bachelor of Science", "Master of Science", "Medical Doctor"];
const STATES = ["Oregon", "Rhode Island", "Texas"];

describe("a list that picks its highlighted row (FR-401)", () => {
  it("Highest Education Obtained: Bachelor of Science, never the row the mouse rested on", async () => {
    const { doc } = page();
    const { field, btn } = highlightList(doc, "Highest Education Obtained", DEGREES);
    const r = await writeField(field, ["Bachelor of Science"]);
    expect(btn.textContent).toBe("Bachelor of Science");
    expect(r.ok).toBe(true);
  });
  it("State: Oregon, not Rhode Island", async () => {
    const { doc } = page();
    const { field, btn } = highlightList(doc, "State", STATES, { stuckOn: 1 });
    const r = await writeField(field, ["Oregon"]);
    expect(btn.textContent).toBe("Oregon");
    expect(r.ok).toBe(true);
  });
});

describe("a wrong pick anyway is put back, or said and blocked (FR-402, FR-403)", () => {
  it("a list deaf to the mouse: the wrong row is put back through the list", async () => {
    const { doc } = page();
    const { field, btn } = highlightList(doc, "State", STATES, { stuckOn: 1, deaf: true });
    const r = await writeField(field, ["Oregon"]);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("wrong_pick");
    expect(r.picked).toBe("Rhode Island");
    // Put back: "–Select–" is the deaf list's row too (it picks its stuck row: Rhode Island); not restorable here.
    expect(["–Select–", "Rhode Island"]).toContain(btn.textContent);
    if (btn.textContent !== "–Select–") expect(r.not_restored).toBe(true);
  });
  it("a list with no way back: not_restored", async () => {
    const { doc } = page();
    const { field } = highlightList(doc, "Highest Education Obtained", DEGREES, { deaf: true, noBack: true });
    const r = await writeField(field, ["Bachelor of Science"]);
    expect(r).toMatchObject({ ok: false, reason: "wrong_pick", picked: "Medical Doctor", not_restored: true });
  });
});
