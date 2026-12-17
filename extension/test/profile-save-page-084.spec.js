// @vitest-environment happy-dom
// Spec 084 T027 and T028 (contracts/extension-messages.md sections 3.3 and
// 4): on a page filled by the new path, what the user then keeps, changes,
// types or picks in "Which is this?" is what the page teaches
// (session.matcherBoxes → save.js noticeFrom), and a pick fills the box
// from the profile with the layer `chosen`. Invented applicant only.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { cleanRecord } from "../src/autofill/fillRecord.js";
import { createResolveClient } from "../src/autofill/profile/resolveClient.js";
import { noticeFrom, savesFor } from "../src/autofill/profile/save.js";
import { createSession } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const INDEX = JSON.parse(readFileSync(join(here, "fixtures", "match-index.json"), "utf8")).index;
const EMAIL = "wren@example.com";
const PROFILE = { first_name: "Wren", last_name: "Calloway", city: "Harborview", state: "OR", country: "United States", authorized_to_work: true, requires_sponsorship: false };
const FIELDS = {
  "contact.first_name": { value: "Wren", value_text: "Wren", source: "you", confirmed: true },
  "contact.email": { value: EMAIL, value_text: EMAIL, source: "you", confirmed: true },
  "address.city": { value: "Harborview", value_text: "Harborview", source: "you", confirmed: true },
};
const FORM = `<form>
  <label for="fn">First name</label><input id="fn" type="text">
  <label for="ci">Town you live in</label><input id="ci" type="text">
  <label for="wh">Where would you work from</label><input id="wh" type="text">
  <label for="sh">Shoe size</label><input id="sh" type="text">
  <label for="ag">I agree to the terms</label><input id="ag" type="checkbox">
</form>`;
const SERVER = {
  "Town you live in": { field_key: "address.city", layer: "near", score: 0.84, decision: "check" },
  "Where would you work from": { field_key: "address.city", layer: "near", score: 0.62, decision: "ask", runner_up: "address.state" },
  "Shoe size": { field_key: null, layer: null, score: 0, decision: "unknown" },
};
const copy = {
  values: profileValues(PROFILE, EMAIL, new Date("2026-11-23T12:00:00")),
  answers: [],
  taught: [],
  matcher: { mode: "on", index_etag: '"e1"', ai: "off" },
  fields: FIELDS,
  job_fields: [],
  needs_confirm: [],
};

async function filled({ html = FORM, server = SERVER, fields = FIELDS } = {}) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const edited = new WeakSet();
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: (el) => edited.has(el) });
  const send = vi.fn(async (msg) => ({ ok: true, ai: "off", matches: msg.questions.map((q) => ({ id: q.id, transform: null, runner_up: null, ...(server[q.text] || { decision: "fallback", field_key: null, layer: null }) })) }));
  const decider = createResolveClient({ send, index: INDEX, site: "jobs.example", system: "generic" });
  await session.fillKnown({ ...copy, fields }, { decider });
  const type = (sel, value) => {
    const el = doc.querySelector(sel);
    el.value = value;
    edited.add(el);
  };
  const notice = () => noticeFrom(session.matcherBoxes().map((b) => ({ ...b, same: b.typed && !!b.field_key && decider.saysAlready(b.field, b.field_key, b.transform, b.value, { ...copy, fields }) })));
  return { doc, session, decider, type, notice };
}

describe("what a page filled by the new path teaches", () => {
  it("fills left as they were are kept: a near match filled for sure links its wording; nothing typed yet", async () => {
    const sure = { ...SERVER, "Town you live in": { field_key: "address.city", layer: "near", score: 0.92, decision: "fill" } };
    const { doc, notice } = await filled({ server: sure });
    expect(doc.querySelector("#ci").value).toBe("Harborview");
    const out = notice();
    expect(out.kept).toContainEqual({ field_key: "address.city", wording: "Town you live in", layer: "near" });
    expect(out.typed).toEqual([]);
    expect(out.unknown).toEqual([]);
    // Never a value in a kept item.
    expect(JSON.stringify(out.kept)).not.toContain("Harborview");
  });

  it("a \"please check\" fill left as it was is never linked: nobody confirmed it (085-E, W2)", async () => {
    const { doc, notice } = await filled();
    expect(doc.querySelector("#ci").value).toBe("Harborview");
    expect(notice().kept.some((k) => k.wording === "Town you live in")).toBe(false);
  });

  it("a filled box the user changed is a typed answer for its field (waiting for the tap), and a new question typed in is `unknown`", async () => {
    const { type, notice } = await filled();
    type("#ci", "Lakeport");
    type("#sh", "9");
    const out = notice();
    expect(out.kept.some((k) => k.wording === "Town you live in")).toBe(false);
    expect(out.typed).toEqual([expect.objectContaining({ field_key: "address.city", wording: "Town you live in", value: "Lakeport" })]);
    expect(out.unknown).toEqual([expect.objectContaining({ wording: "Shoe size", value: "9" })]);
    const { entries, pending } = savesFor({ site: "jobs.example", ...out }, { copy, index: INDEX, today: "2026-12-16" });
    expect(pending["address.city"]).toMatchObject({ value: "Lakeport" });
    expect(entries.find((e) => e.question_key.startsWith("form:"))).toMatchObject({ question_text: "Shoe size", value: "9" });
  });

  it("typing the profile's own answer again teaches nothing new", async () => {
    const { type, notice } = await filled();
    type("#ci", "harborview");
    expect(notice().typed).toEqual([]);
  });

  it("\"Which is this?\": the pick fills the box from the profile, is recorded as `chosen`, and links the wording with `you`", async () => {
    const { doc, session, decider, notice } = await filled();
    const need = session.report().need_you.find((n) => n.label === "Where would you work from");
    expect(need).toMatchObject({ reason: "unsure_match", key: "address.city" });
    expect(need.choices.map((c) => c.field_key)).toEqual(["address.city", "address.state"]);
    const field = session.scan().find((f) => f.id === need.id);
    const r = await session.fillChosen(need.id, "address.city", decider.decideChosen(field, "address.city", copy));
    expect(r.ok).toBe(true);
    expect(doc.querySelector("#wh").value).toBe("Harborview");
    expect(session.report().need_you.some((n) => n.id === need.id)).toBe(false);
    const box = cleanRecord({ client_record_id: "fr_0123456789ab", host: "jobs.example", boxes: session.fillOutcomes() }).boxes.find((b) => b.match_layer === "chosen");
    expect(box).toMatchObject({ match_layer: "chosen", field_key: "address.city" });
    const out = notice();
    expect(out.chosen).toEqual([{ field_key: "address.city", wording: "Where would you work from" }]);
    const { entries } = savesFor({ site: "jobs.example", ...out }, { copy, index: INDEX, today: "2026-12-16" });
    expect(entries.find((e) => e.linked_by === "you")).toMatchObject({ field_key: "address.city", question_text: "Where would you work from" });
  });

  it("a pick for a field with no answer leaves the box with `no_answer`", async () => {
    const { session, decider } = await filled();
    const need = session.report().need_you.find((n) => n.label === "Where would you work from");
    const field = session.scan().find((f) => f.id === need.id);
    const r = await session.fillChosen(need.id, "address.state", decider.decideChosen(field, "address.state", { ...copy, fields: FIELDS }));
    expect(r.ok).toBe(false);
    expect(session.report().need_you.find((n) => n.id === need.id)).toMatchObject({ reason: "no_answer", key: "address.state" });
  });
});

describe("what the new path never learns from a page (today's guards)", () => {
  const PRIVATE_FORM = `<form>
    <label for="pp">Passport Number</label><input id="pp" type="text">
    <label for="dl">Driver's License Number</label><input id="dl" type="text">
    <label for="ba">Bank account number</label><input id="ba" type="text">
    <label for="cv">Have you ever been convicted of a felony? If yes, please explain</label><textarea id="cv"></textarea>
    <label for="hl">Do you have a medical condition that would affect your work? Please explain</label><textarea id="hl"></textarea>
    <label for="sh">Shoe size</label><input id="sh" type="text">
  </form>`;
  const unknown = { field_key: null, layer: null, score: 0, decision: "unknown" };
  const fallback = { field_key: null, layer: null, score: 0, decision: "fallback" };
  const server = {
    "Passport Number": fallback,
    "Driver's License Number": unknown,
    "Bank account number": fallback,
    "Have you ever been convicted of a felony? If yes, please explain": fallback,
    "Do you have a medical condition that would affect your work? Please explain": unknown,
    "Shoe size": unknown,
  };

  it("a private number, a conviction or a health answer typed in a box no field names is never sent", async () => {
    const { type, notice } = await filled({ html: PRIVATE_FORM, server });
    type("#pp", "X1234567");
    type("#dl", "D7654321");
    type("#ba", "000123456789");
    type("#cv", "An invented explanation");
    type("#hl", "An invented condition");
    type("#sh", "9");
    const out = notice();
    expect(out.unknown.map((u) => u.wording)).toEqual(["Shoe size"]);
    expect(out.typed).toEqual([]);
    const text = JSON.stringify(out);
    for (const v of ["X1234567", "D7654321", "000123456789", "An invented"]) expect(text).not.toContain(v);
    const { entries } = savesFor({ site: "jobs.example", ...out }, { copy, index: INDEX, today: "2026-12-16" });
    expect(entries.map((e) => e.question_text)).toEqual(["Shoe size"]);
  });

  it("two boxes asking the same field, or a company's or shipping box, never teach that field (today's typedProfile rule)", async () => {
    const html = `<form>
      <label for="p1">Phone</label><input id="p1" type="tel">
      <label for="p2">Emergency contact phone</label><input id="p2" type="tel">
      <label for="cp">Company phone number</label><input id="cp" type="tel">
      <label for="sh">Shoe size</label><input id="sh" type="text">
    </form>`;
    const phone = { field_key: "contact.phone", layer: "near", score: 0.9, decision: "fill" };
    const server = { Phone: phone, "Emergency contact phone": phone, "Company phone number": phone, "Shoe size": { field_key: null, layer: null, score: 0, decision: "unknown" } };
    const { type, notice } = await filled({ html, server });
    type("#p1", "555-0100");
    type("#p2", "555-0199");
    type("#cp", "555-0123");
    const out = notice();
    expect(out.typed.filter((t) => t.field_key === "contact.phone")).toEqual([]);
    const text = JSON.stringify(out);
    for (const v of ["555-0100", "555-0199", "555-0123"]) expect(text).not.toContain(v);
    const { entries, pending } = savesFor({ site: "jobs.example", ...out }, { copy, index: INDEX, today: "2026-12-16" });
    expect(JSON.stringify({ entries, pending })).not.toContain("555-01");
  });

  it("\"Which is this?\" picking a self-ID field may choose its answer (the user's own, confirmed)", async () => {
    const html = `<form><fieldset id="ty"><legend>Your gender identity</legend>
      <label><input type="radio" name="g" value="Man">Man</label><label><input type="radio" name="g" value="Woman">Woman</label>
      <label><input type="radio" name="g" value="Decline">I don't wish to answer</label></fieldset></form>`;
    const fields = { ...FIELDS, "selfid.gender": { value: { on: true, choices: ["Woman"] }, value_text: "Woman", source: "you", confirmed: true } };
    const server = { "Your gender identity": { field_key: "selfid.gender", runner_up: "selfid.pronouns", layer: "near", score: 0.6, decision: "ask" } };
    const { doc, session, decider } = await filled({ html, server, fields });
    // (However the fill read it, the pick is what is tested: the box starts empty.)
    for (const r of doc.querySelectorAll("input[name=g]")) r.checked = false;
    const field = session.scan().find((f) => f.kind === "radio");
    const d = decider.decideChosen(field, "selfid.gender", { ...copy, fields });
    expect(d).toMatchObject({ values: ["Woman"], sensitive: true });
    const r = await session.fillChosen(field.id, "selfid.gender", d);
    expect(r.ok).toBe(true);
    expect(doc.querySelector("input[value=Woman]").checked).toBe(true);
  });
});
