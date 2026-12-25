// @vitest-environment happy-dom
// Spec 084 T026 (contracts/extension-messages.md sections 1 and 2): the new
// path's fill, with a fake background. Exact wordings fill at once from the
// match index, the rest when the server answers; `fallback` and a failed or
// late call go to today's path (D52); every value passes the kept gate with
// the legacy key (D51); a box the user typed in meanwhile is theirs; the fill
// record names the field and the layer, never a value. Invented applicant only.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { cleanRecord } from "../src/autofill/fillRecord.js";
import { fingerprintOf } from "../src/autofill/fingerprint.js";
import { CHECK_NOTE, PENDING, createResolveClient, jobEntry, matcherMode, recordKey } from "../src/autofill/profile/resolveClient.js";
import { siteKey } from "../src/autofill/hosts.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { SELF_ID_SIGNATURE_NOTE } from "../src/autofill/resolve.js";

const here = dirname(fileURLToPath(import.meta.url));
const INDEX = JSON.parse(readFileSync(join(here, "fixtures", "match-index.json"), "utf8")).index;
const parse = (html) => new DOMParser().parseFromString(html, "text/html");

const EMAIL = "wren@example.com";
const PROFILE = {
  first_name: "Wren",
  last_name: "Calloway",
  city: "Harborview",
  state: "OR",
  country: "United States",
  authorized_to_work: true,
  requires_sponsorship: false,
  linkedin_url: "https://www.linkedin.example/in/wren-calloway",
};
const FIELDS = {
  "contact.first_name": { value: "Wren", value_text: "Wren", source: "you", confirmed: true },
  "contact.email": { value: EMAIL, value_text: EMAIL, source: "you", confirmed: true },
  "auth.authorized": { value: true, value_text: "Yes", source: "you", confirmed: true },
  "address.city": { value: "Harborview", value_text: "Harborview", source: "you", confirmed: true },
};

const FORM = `<form>
  <label for="fn">First name</label><input id="fn" type="text">
  <label for="em">Email</label><input id="em" type="email">
  <label for="wa">Legally authorized to work in the United States</label>
  <select id="wa"><option value="">Select…</option><option>Yes</option><option>No</option></select>
  <label for="ci">Town you live in</label><input id="ci" type="text">
  <label for="li">Link to your LinkedIn</label><input id="li" type="text">
  <label for="sh">Shoe size</label><input id="sh" type="text">
</form>`;

function copyOf(over = {}) {
  return {
    values: profileValues(PROFILE, EMAIL, new Date("2026-11-23T12:00:00")),
    answers: [],
    taught: [],
    matcher: { mode: "on", index_etag: '"e1"', ai: "off" },
    fields: FIELDS,
    job_fields: [],
    needs_confirm: [],
    ...over,
  };
}

/** The server's word per question, by its words. */
const SERVER = {
  "Town you live in": { field_key: "address.city", layer: "near", score: 0.84, decision: "check" },
  "Link to your LinkedIn": { field_key: null, layer: null, score: 0, decision: "fallback" },
  "Shoe size": { field_key: null, layer: null, score: 0, decision: "fallback" },
};

/**
 * A fake background: `resolveQuestions` answers from `SERVER` (or `answer`),
 * held until `release()` when `hold` is set.
 */
function background({ answer = null, hold = false } = {}) {
  const asked = [];
  let release;
  const gate = hold ? new Promise((r) => (release = r)) : Promise.resolve();
  const send = vi.fn(async (msg) => {
    if (msg.type !== "resolveQuestions") return null;
    asked.push(msg);
    await gate;
    if (answer) return answer(msg);
    return { ok: true, ai: "off", matches: msg.questions.map((q) => ({ id: q.id, transform: null, runner_up: null, ai: null, answer: null, ...(SERVER[q.text] || { decision: "fallback" }) })) };
  });
  return { send, asked, release: () => release?.() };
}

function setup({ bg = background(), html = FORM, userEdited = new WeakSet(), timeoutMs } = {}) {
  const doc = parse(html);
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: (el) => userEdited.has(el) });
  const decider = createResolveClient({ send: bg.send, index: INDEX, site: "jobs.example", system: "generic", company: "Larkspur", ...(timeoutMs ? { timeoutMs } : {}) });
  return { doc, session, decider, bg, userEdited };
}
const val = (doc, sel) => doc.querySelector(sel).value;
const boxesOf = (session) => cleanRecord({ client_record_id: "fr_0123456789ab", host: "jobs.example", boxes: session.fillOutcomes() }).boxes;

describe("which path a fill takes (contracts section 1)", () => {
  it("only `on` takes the new path; `off`, `shadow`, a missing or unknown mode fill as today", () => {
    expect(matcherMode({ matcher: { mode: "on" } })).toBe("on");
    expect(matcherMode({ matcher: { mode: "shadow" } })).toBe("shadow");
    for (const c of [{ matcher: { mode: "off" } }, {}, { matcher: null }, { matcher: { mode: "pilot" } }, null]) expect(matcherMode(c)).toBe("off");
  });

  it("with no decider (off, shadow) a fill is today's to the letter, and nothing is asked of the background", async () => {
    const bg = background();
    const today = setup({ bg });
    await today.session.fillKnown(copyOf({ matcher: { mode: "off" } }));
    const plain = setup();
    await plain.session.fillKnown(copyOf({ matcher: { mode: "off" }, fields: {} }));
    expect(bg.send).not.toHaveBeenCalled();
    for (const sel of ["#fn", "#em", "#wa", "#ci", "#li", "#sh"]) expect(val(today.doc, sel)).toBe(val(plain.doc, sel));
    expect(today.session.report().entries.map((e) => e.label)).toEqual(plain.session.report().entries.map((e) => e.label));
    expect(boxesOf(today.session).some((b) => "match_layer" in b || "field_key" in b)).toBe(false);
  });
});

describe("the new path (contracts section 2)", () => {
  it("exact wordings fill from the index before the server answers; the rest when it does", async () => {
    const bg = background({ hold: true });
    const { doc, session, decider } = setup({ bg });
    const done = session.fillKnown(copyOf(), { decider });
    await vi.waitFor(() => expect(val(doc, "#wa")).toBe("Yes"));
    // The server hasn't answered: the exact hits are in, the rest wait.
    expect(val(doc, "#fn")).toBe("Wren");
    expect(val(doc, "#em")).toBe(EMAIL);
    expect(val(doc, "#ci")).toBe("");
    // Only the boxes the local match left were asked, in one message, with the page's company.
    expect(bg.asked).toHaveLength(1);
    expect(bg.asked[0]).toMatchObject({ type: "resolveQuestions", ai: true, system: "generic", site: "jobs.example", company: "Larkspur" });
    expect(bg.asked[0].questions.map((q) => q.text)).toEqual(["Town you live in", "Link to your LinkedIn", "Shoe size"]);
    bg.release();
    await done;
    expect(val(doc, "#ci")).toBe("Harborview");
  });

  it("a `check` match is filled and listed to check", async () => {
    const { session, decider } = setup();
    await session.fillKnown(copyOf(), { decider });
    const city = session.report().entries.find((e) => /town/i.test(e.label));
    expect(city).toMatchObject({ value: "Harborview", unsure: true, check_note: CHECK_NOTE });
  });

  it("`fallback` goes to today's path (D52), recorded with the layer `legacy`", async () => {
    const { doc, session, decider } = setup();
    await session.fillKnown(copyOf(), { decider });
    expect(val(doc, "#li")).toBe(PROFILE.linkedin_url);
    expect(val(doc, "#sh")).toBe(""); // today's path has nothing for it either
    const boxes = boxesOf(session);
    const linkedin = boxes.find((b) => b.meaning === "linkedin_url");
    expect(linkedin).toMatchObject({ outcome: "verified", match_layer: "legacy" });
    // The matcher's own fills name their field and layer.
    expect(boxes.find((b) => b.meaning === "first_name")).toMatchObject({ field_key: "contact.first_name", match_layer: "catalog_example" });
    expect(boxes.find((b) => b.meaning === "city")).toMatchObject({ field_key: "address.city", match_layer: "near" });
  });

  it("a failed call sends every box it held to today's path", async () => {
    const bg = background({ answer: () => ({ ok: false, why: "offline" }) });
    const { doc, session, decider } = setup({ bg });
    await session.fillKnown(copyOf(), { decider });
    expect(val(doc, "#fn")).toBe("Wren"); // the index's own
    expect(val(doc, "#li")).toBe(PROFILE.linkedin_url);
    expect(val(doc, "#ci")).toBe("Harborview"); // today's path reads "Town" as the city too
    expect(boxesOf(session).find((b) => b.meaning === "linkedin_url").match_layer).toBe("legacy");
  });

  it("a call that never answers is given up after the limit, and its boxes go to today's path", async () => {
    const bg = { send: vi.fn((msg) => (msg.type === "resolveQuestions" ? new Promise(() => {}) : Promise.resolve(null))) };
    const { doc, session, decider } = setup({ bg, timeoutMs: 60 });
    await session.fillKnown(copyOf(), { decider });
    expect(val(doc, "#li")).toBe(PROFILE.linkedin_url);
    expect(boxesOf(session).find((b) => b.meaning === "linkedin_url").match_layer).toBe("legacy");
  });

  it("a box the user started typing in is never filled by a late answer", async () => {
    const bg = background({ hold: true });
    const typed = new WeakSet();
    const { doc, session, decider } = setup({ bg, userEdited: typed });
    const done = session.fillKnown(copyOf(), { decider });
    await vi.waitFor(() => expect(bg.asked).toHaveLength(1));
    const town = doc.querySelector("#ci");
    town.value = "Port Ellery";
    typed.add(town);
    bg.release();
    await done;
    expect(town.value).toBe("Port Ellery");
  });

  it("every value passes the kept gate with the legacy key (D51): a work-authorization answer for another country is left", async () => {
    const html = `<form><label for="ca">Are you legally authorized to work in Canada?</label>
      <select id="ca"><option value="">Select…</option><option>Yes</option><option>No</option></select></form>`;
    const bg = background({ answer: (msg) => ({ ok: true, ai: "off", matches: msg.questions.map((q) => ({ id: q.id, field_key: "auth.authorized", layer: "pattern", score: 0.95, decision: "fill", answer: null })) }) });
    const { doc, session, decider } = setup({ bg, html });
    await session.fillKnown(copyOf(), { decider });
    expect(val(doc, "#ca")).toBe("");
    const left = session.report().need_you.find((n) => /canada/i.test(n.label));
    expect(left).toBeTruthy();
  });

  it("the decision handed to the gate is keyed by the legacy key, and a flipped one by its not_ key", async () => {
    const field = { id: "x", question: "Do you need visa sponsorship?", kind: "radio", options: [{ label: "Yes" }, { label: "No" }], el: null };
    const known = { decision: "fill", field_key: "auth.sponsorship", layer: "pattern", transform: null, answer: { value: false } };
    // Answered as the server would, then decided.
    // (The index knows this wording: the local match fills it from the copy's answer.)
    const copy = copyOf({ fields: { ...FIELDS, "auth.sponsorship": { value: false, value_text: "No", confirmed: true } } });
    const d = await decideWith(field, known, copy);
    expect(d).toMatchObject({ key: "requires_sponsorship", values: ["No"], source: "profile", fieldKey: "auth.sponsorship" });
    const flipped = await decideWith({ ...field, id: "y", question: "Can you work without sponsorship?" }, { ...known, transform: "negate" }, copy);
    expect(flipped).toMatchObject({ key: "no_sponsorship_needed", values: ["Yes"] });
  });

  it("ask on a box today's path fills from the profile as the very field the matcher puts first: filled as today (091 climb 2)", async () => {
    const field = { id: "city", question: "Town you sleep in most nights", kind: "text", options: [], el: null };
    const match = { decision: "ask", field_key: "address.city", runner_up: "address.state", layer: "near" };
    const ask = async (legacy) => {
      const d = createResolveClient({ send: async (msg) => ({ ok: true, matches: msg.questions.map((q) => ({ ...match, id: q.id })) }), index: INDEX });
      d.start([field]);
      await d.wait();
      return d.decide(field, copyOf(), legacy);
    };
    expect(await ask(() => ({ values: ["Harborview"], source: "profile", key: "city" }))).toMatchObject({ key: "city", values: ["Harborview"], source: "profile", matchField: "address.city", matchLayer: "legacy" });
    // Today's path reads another field, fills from memory, or leaves it: still asked.
    expect(await ask(() => ({ values: ["OR"], source: "profile", key: "state" }))).toMatchObject({ skip: "unsure_match" });
    expect(await ask(() => ({ values: ["Harborview"], source: "learned", key: "city" }))).toMatchObject({ skip: "unsure_match" });
    expect(await ask(() => ({ skip: "unknown" }))).toMatchObject({ skip: "unsure_match" });
  });

  it("ask, never and unknown leave the box with the matcher's reasons; ask offers the two fields", async () => {
    const field = (id) => ({ id, question: "Where?", kind: "text", options: [], el: null });
    expect(await decideWith(field("a"), { decision: "ask", field_key: "address.city", runner_up: "address.state", layer: "near" }, copyOf())).toMatchObject({
      skip: "unsure_match",
      key: "address.city",
      choices: [
        { field_key: "address.city", label: "City" },
        { field_key: "address.state", label: expect.any(String) },
      ],
    });
    expect(await decideWith(field("b"), { decision: "never", field_key: "legal.agreement", layer: "pattern" }, copyOf())).toMatchObject({ skip: "never_fill" });
    expect(await decideWith(field("c"), { decision: "unknown", field_key: null, layer: null }, copyOf())).toMatchObject({ skip: "new_question" });
    // A named field with no answer, and a sensitive one waiting to be confirmed.
    expect(await decideWith(field("d"), { decision: "fill", field_key: "address.state", layer: "pattern" }, copyOf())).toMatchObject({ skip: "no_answer" });
    expect(await decideWith({ ...field("e"), kind: "radio", options: [{ label: "Yes" }, { label: "No" }] }, { decision: "fill", field_key: "auth.citizen", layer: "pattern" }, copyOf({ needs_confirm: ["auth.citizen"] }))).toMatchObject({ skip: "confirm_sensitive" });
  });

  it("a `check` match is never also a Need you row: it is shown with the filled rows to check", async () => {
    const { session, decider } = setup();
    await session.fillKnown(copyOf(), { decider });
    const r = session.report();
    expect(r.entries.find((e) => /town/i.test(e.label))).toMatchObject({ unsure: true, check_note: CHECK_NOTE });
    expect(r.need_you.some((n) => /town/i.test(n.label))).toBe(false);
  });

  it("a box today's guard keeps for the user is never filled by a match: the Name on a self-ID form signs it (spec 056)", async () => {
    const html = `<form><h3>Voluntary Self-Identification of Disability</h3>
      <label for="nm">Name</label><input id="nm" type="text">
      <label for="dt">Date</label><input id="dt" type="text"></form>`;
    const fields = { ...FIELDS, "contact.full_name": { value: "Wren Calloway", value_text: "Wren Calloway", source: "you", confirmed: true } };
    const { doc, session, decider } = setup({ html });
    await session.fillKnown(copyOf({ fields }), { decider });
    expect(val(doc, "#nm")).toBe("");
    const name = session.report().need_you.find((n) => n.label === "Name");
    expect(name).toMatchObject({ reason: "sensitive" });
    expect(name.note).toBe(SELF_ID_SIGNATURE_NOTE);
  });

  it("an agreement, a secret or a sensitive question for a plain field goes to today's path, whatever the match", async () => {
    const legacy = () => ({ skip: "consent" });
    const fill = (field_key) => ({ decision: "fill", field_key, layer: "pattern", score: 0.95 });
    const copy = copyOf({ fields: { ...FIELDS, "contact.full_name": { value: "Wren Calloway", value_text: "Wren Calloway", confirmed: true } } });
    const decideOne = async (field, match) => {
      const d = createResolveClient({ send: async (msg) => ({ ok: true, matches: msg.questions.map((q) => ({ ...match, id: q.id })) }), index: INDEX });
      d.start([field]);
      await d.wait();
      return d.decide(field, copy, legacy);
    };
    const agree = { id: "g", question: "I agree to the terms and conditions", kind: "checkbox", options: [], el: null };
    expect(await decideOne(agree, fill("contact.full_name"))).toMatchObject({ skip: "consent", matchLayer: "legacy" });
    const sign = { id: "s", question: "Full name", kind: "text", options: [], el: null, hints: { section: "Voluntary Self-Identification of Disability" } };
    expect(await decideOne(sign, fill("contact.full_name"))).toMatchObject({ skip: "consent", matchLayer: "legacy" });
    // A sensitive field asked for by name is the new path's own (its answer is confirmed, or it waits).
    const gender = { id: "x", question: "Gender", kind: "select", options: [{ label: "Woman" }, { label: "Man" }], el: null };
    expect(await decideOne(gender, fill("selfid.gender"))).toMatchObject({ skip: "no_answer", fieldKey: "selfid.gender" });
    expect((await decideOne(gender, fill("selfid.gender"))).matchLayer).not.toBe("legacy");
  });

  it("a box today's path reads as a field's opposite (a not_ key) names that field under `negate`", async () => {
    const field = { id: "n", question: "I will not require visa sponsorship now or in the future", kind: "radio", options: [{ label: "Yes" }, { label: "No" }], el: null };
    const d = createResolveClient({ send: async (msg) => ({ ok: true, matches: msg.questions.map((q) => ({ id: q.id, decision: "fallback", field_key: null, layer: null })) }), index: INDEX });
    d.start([field]);
    await d.wait();
    expect(d.decide(field, copyOf(), () => ({ skip: "unknown", key: "no_sponsorship_needed" }))).toMatchObject({ matchField: "auth.sponsorship", matchLayer: "legacy", transform: "negate" });
    expect(d.decide(field, copyOf(), () => ({ values: ["Yes"], source: "profile", key: "no_sponsorship_needed" }))).toMatchObject({ matchField: "auth.sponsorship", transform: "negate" });
    // Its plain key: the field the plain way round.
    expect(d.decide(field, copyOf(), () => ({ skip: "unknown", key: "requires_sponsorship" }))).toMatchObject({ matchField: "auth.sponsorship", transform: null });
  });
});

describe("taught boxes and fill rules still win (step 1)", () => {
  it("a taught box is filled as taught and never asked of the matcher", async () => {
    const doc = parse(FORM);
    const fields = collectFields(doc, { visible: () => true });
    const town = fields.find((f) => f.el.id === "ci");
    const taught = [{ id: "t1", site: siteKey(doc.location?.href || ""), fingerprint: fingerprintOf(town, fields), answer: "Lantern Bay" }];
    const bg = background();
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    const decider = createResolveClient({ send: bg.send, index: INDEX });
    await session.fillKnown(copyOf({ taught }), { decider });
    expect(doc.querySelector("#ci").value).toBe("Lantern Bay");
    expect(bg.asked[0].questions.map((q) => q.text)).not.toContain("Town you live in");
  });
});

describe("small parts", () => {
  it("the job's own answer: the saved job's first, else its company's", () => {
    const copy = { savedJobId: "j-1", company: "Larkspur", job_fields: [{ field_key: "app.why", value: "A", company_key: "larkspur", saved_job_id: null }, { field_key: "app.why", value: "B", company_key: "larkspur", saved_job_id: "j-1" }] };
    expect(jobEntry(copy, "app.why").value).toBe("B");
    expect(jobEntry({ ...copy, savedJobId: null }, "app.why").value).toBe("A");
    expect(jobEntry({ ...copy, savedJobId: null, company: "Other" }, "app.why")).toBeNull();
  });

  it("the fill record names the user's own fields only as `custom`", () => {
    expect(recordKey("custom.ab12cd34")).toBe("custom");
    expect(recordKey("contact.email")).toBe("contact.email");
    expect(recordKey(null)).toBeNull();
  });

  it("the fill record keeps only a known layer and a field key that is a short id", () => {
    const rec = (b) => cleanRecord({ client_record_id: "fr_0123456789ab", host: "jobs.example", boxes: [{ meaning: "phone", widget: "text", source: "profile", outcome: "verified", ...b }] }).boxes[0];
    expect(rec({ field_key: "contact.phone", match_layer: "attribute" })).toMatchObject({ field_key: "contact.phone", match_layer: "attribute" });
    expect(rec({ field_key: "Marisol's phone", match_layer: "attribute" })).not.toHaveProperty("field_key");
    expect(rec({ field_key: "contact.phone", match_layer: "guess" })).not.toHaveProperty("match_layer");
    expect(rec({ field_key: "contact.phone", match_layer: "guess" })).not.toHaveProperty("field_key");
  });

  it("a sensitive field too: today's profile holds only confirmed answers (083 D14), so its work status comes from a confirmed citizenship", async () => {
    const f = { id: "s", question: "Work authorization status", kind: "select", options: [{ label: "U.S. Citizen" }, { label: "Permanent Resident" }], el: null };
    const legacy = () => ({ values: ["U.S. Citizen"], source: "profile", key: "work_auth_status" });
    const d = createResolveClient({ send: async (msg) => ({ ok: true, matches: msg.questions.map((q) => ({ id: q.id, field_key: "auth.status", layer: "catalog_example", score: 0.97, decision: "fill" })) }), index: INDEX });
    d.start([f]);
    await d.wait();
    expect(d.decide(f, copyOf(), legacy)).toMatchObject({ values: ["U.S. Citizen"], matchLayer: "legacy" });
  });

  it("a named field with no answer goes to today's path, which fills what it worked out itself (T030, D52)", async () => {
    // Today's path calls the first name the preferred name; the profile has no preferred name of its own.
    const f = { id: "p", question: "Preferred First Name", kind: "text", options: [], el: null };
    const legacy = () => ({ values: ["Wren"], source: "profile", key: "preferred_name" });
    const d = createResolveClient({ send: async () => ({ ok: true, matches: [] }), index: INDEX });
    d.start([f]);
    await d.wait();
    const got = d.decide(f, copyOf(), legacy);
    expect(got).toMatchObject({ values: ["Wren"], key: "preferred_name", fieldKey: "contact.preferred_name", matchLayer: "legacy" });
    // Today's path leaves it too: the new path's own reason stays.
    const left = d.decide(f, copyOf(), () => ({ skip: "no_data", key: "preferred_name" }));
    expect(left).toMatchObject({ skip: "no_answer", fieldKey: "contact.preferred_name", matchLayer: "catalog_example" });
  });

  it("never for an answer waiting for its confirmation or the sponsorship note", async () => {
    const legacyYes = () => ({ values: ["Yes"], source: "profile", key: "citizen" });
    const d = createResolveClient({ send: async (msg) => ({ ok: true, matches: msg.questions.map((q) => ({ id: q.id, field_key: "auth.authorized", layer: "pattern", score: 0.93, decision: "fill" })) }), index: INDEX });
    const auth = { id: "a", question: "Are you legally authorized to work here?", kind: "radio", options: [{ label: "Yes" }, { label: "No" }], el: null };
    d.start([auth]);
    await d.wait();
    const sponsored = copyOf({ fields: { ...FIELDS, "auth.sponsorship": { value: true, value_text: "Yes", source: "you", confirmed: true } } });
    expect(d.decide(auth, sponsored, legacyYes)).toMatchObject({ skip: "no_answer", note: expect.any(String) });
    const waiting = copyOf({ fields: {}, needs_confirm: ["auth.authorized"] });
    expect(d.decide(auth, waiting, legacyYes)).toMatchObject({ skip: "confirm_sensitive" });
  });

  it("an undecided box is PENDING until the server answers", () => {
    const decider = createResolveClient({ send: () => new Promise(() => {}), index: INDEX });
    const f = { id: "z", question: "Shoe size", kind: "text", options: [], el: null };
    decider.start([f]);
    expect(decider.decide(f, copyOf(), () => ({ skip: "unknown" }))).toBe(PENDING);
  });
});

/** Decide one box as if the server had answered `match` for it. */
function decideWith(field, match, copy) {
  const d = createResolveClient({ send: async (msg) => ({ ok: true, matches: msg.questions.map((q) => ({ ...match, id: q.id })) }), index: INDEX });
  d.start([field]);
  return d.wait().then(() => d.decide(field, copy, () => ({ skip: "unknown" })));
}
