// @vitest-environment happy-dom
// Spec 091, climb round 1: a radio the page itself keeps (Workable's) reads
// unticked right after the click and ticked a moment later, once the page's
// own code agrees. Read too soon, the fill looked refused: the box was
// ticked on the page and no list of the panel named it (seen live on four
// Workable applications). The answer is waited for; and a choice that still
// reads refused but holds the answer after all is listed as filled.
import { describe, expect, it, vi } from "vitest";
import { collectFields } from "../src/autofill/scan.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession } from "../src/autofill/session.js";
import { readField, writeField } from "../src/autofill/widgets.js";

const PROFILE = { first_name: "Wren", last_name: "Calloway", country: "United States", authorized_to_work: true, requires_sponsorship: false };
const copy = () => ({ values: profileValues(PROFILE, "wren@example.com", new Date("2026-12-24T12:00:00")), answers: [], taught: [], jobPlace: { place: "Denver, CO" } });

/** A Yes / No pair the page keeps itself: a click is un-ticked at once and ticked `ms` later. */
function latePage(ms) {
  document.body.innerHTML = `
    <form>
      <label>First name <input name="first"></label>
      <label>Last name <input name="last"></label>
      <label>Email <input name="email" type="email"></label>
      <fieldset><legend>Are you authorized to work in the United States?</legend>
        <label><input type="radio" name="auth" value="true"> YES</label>
        <label><input type="radio" name="auth" value="false"> NO</label>
      </fieldset>
    </form>`;
  for (const r of document.querySelectorAll("input[type=radio]")) {
    r.addEventListener("click", () => {
      r.checked = false;
      setTimeout(() => (r.checked = true), ms);
    });
  }
  return document;
}
const radio = (doc) => collectFields(doc, { visible: () => true }).find((f) => f.kind === "radio");

describe("a radio ticked by the page a moment after its click", () => {
  it("is waited for, and read as taken", async () => {
    const field = radio(latePage(60));
    const res = await writeField(field, ["Yes"]);
    expect(res.ok).toBe(true);
    expect(readField(field)).toBe("YES");
  });

  it("is listed as filled, never left ticked with no list naming it", async () => {
    const doc = latePage(60);
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
    await session.fillKnown(copy());
    const r = session.report();
    expect(r.entries.map((e) => [e.label, e.value])).toContainEqual(["Are you authorized to work in the United States?", "YES"]);
  });

  it("ticked later than the wait: still listed once it shows", async () => {
    const doc = latePage(900);
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
    await session.fillKnown(copy());
    await new Promise((r) => setTimeout(r, 1000));
    expect(readField(radio(doc))).toBe("YES");
    const r = session.report();
    const label = "Are you authorized to work in the United States?";
    expect(r.entries.map((e) => e.label)).toContain(label);
    expect(r.need_you.map((n) => n.label)).not.toContain(label);
  });
});
