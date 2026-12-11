// @vitest-environment happy-dom
// Spec 060 C, "Filled means filled": a typed box holds an answer only when
// it holds exactly that answer; every box written is read again once the
// page has settled; a box the site changed or flags as not valid is "check
// this" with why, never "Filled". Invented people and places only.
import { describe, expect, it, vi } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { holdsText, same, sameChoice, sameDate, sameNumber, samePhoneDigits, siteInvalid, writeField } from "../src/autofill/widgets.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const PROFILE = {
  first_name: "Marisol",
  last_name: "Okafor",
  phone: "503-555-0188",
  address_line1: "123 Main St",
  city: "Fernwick",
  state: "OR",
  postal_code: "97999",
  country: "United States",
};
const EMAIL = "marisol.okafor@example.com";
const copy = () => ({ values: profileValues(PROFILE, EMAIL), answers: [], site: "careers.example" });
const session = (doc, deps = {}) => createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true, ...deps });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FORM = (inner) => parse(`<form><label for="fn">First name</label><input id="fn"><label for="ln">Last name</label><input id="ln">${inner}</form>`);
const labels = (list) => list.map((x) => x.label);

describe("a typed box holds an answer only when it holds exactly that answer", () => {
  it("part of the answer, or the answer with more around it, is not the answer", () => {
    // The old loose compare took all of these as filled.
    for (const [box, wanted] of [
      ["Portland, OR", "Portland"],
      ["Port", "Portland"],
      ["Platform Engineer (Cloud)", "Platform Engineer"],
      ["123 MAIN ST", "123 Main St"],
      ["N/A", "97999"],
    ]) {
      expect(holdsText(box, wanted), `${box} for ${wanted}`).toBe(false);
    }
    expect(same("Portland, OR", "Portland")).toBe(true); // why `same` is never proof
  });

  it("the named ways a site may write the same answer", () => {
    // Spaces: the ends, runs, line breaks, no-break spaces.
    expect(holdsText("  123  Main St ", "123 Main St")).toBe(true);
    expect(holdsText("line one\r\nline two", "line one\nline two")).toBe(true);
    // A phone in the site's own layout.
    expect(holdsText("(503) 555-0188", "503-555-0188")).toBe(true);
    expect(samePhoneDigits("503.555.0188", "(503) 555-0188")).toBe(true);
    expect(samePhoneDigits("503-555-0189", "503-555-0188")).toBe(false);
    expect(samePhoneDigits("Suite 5035550188", "503-555-0188")).toBe(false);
    // An amount with the site's own grouping.
    expect(holdsText("95,000", "95000")).toBe(true);
    expect(holdsText("$95,000.00", "95000")).toBe(true);
    expect(sameNumber("9,500", "95000")).toBe(false);
    expect(sameNumber("about 95000", "95000")).toBe(false);
    // A date in the site's own format.
    expect(holdsText("12/08/2026", "2026-12-08")).toBe(true);
    expect(holdsText("08/12/2026", "2026-12-08")).toBe(true); // day first
    expect(holdsText("Dec 8, 2026", "2026-12-08")).toBe(true);
    expect(holdsText("8 December 2026", "12/08/2026")).toBe(true);
    expect(holdsText("05/2021", "2021-05")).toBe(true);
    expect(sameDate("12/09/2026", "2026-12-08")).toBe(false);
    expect(sameDate("12/08/2025", "2026-12-08")).toBe(false);
    // An email in any case; nothing else is.
    expect(holdsText("Marisol.Okafor@Example.com", EMAIL)).toBe(true);
    expect(holdsText("MARISOL", "Marisol")).toBe(false);
  });

  it("a maximum length cuts the answer: the box must hold exactly that cut, never just something", () => {
    expect(holdsText("Okaf", "Okafor", { maxLength: 4 })).toBe(true);
    expect(holdsText("Oka", "Okafor", { maxLength: 4 })).toBe(false);
    expect(holdsText("N/A", "Okafor", { maxLength: 4 })).toBe(false);
    // A phone keeps its last digits (as it is typed there).
    expect(holdsText("5035550188", "+1 (503) 555-0188", { maxLength: 10 })).toBe(true);
    expect(holdsText("", "Okafor", { maxLength: 4 })).toBe(false);
  });

  it("a choice is this very choice: case and spaces aside, nothing else", () => {
    expect(sameChoice(" yes ", "Yes")).toBe(true);
    expect(sameChoice("Yes, with sponsorship", "Yes")).toBe(false);
    expect(sameChoice("", "")).toBe(false);
  });

  it("writing: a box that keeps its own word under a maximum length is not taken", async () => {
    const doc = parse(`<form><label for="z">Postal code</label><input id="z" maxlength="12"></form>`);
    const el = doc.getElementById("z");
    el.addEventListener("input", () => {
      if (el.value && el.value !== "N/A") el.value = "N/A";
    });
    const [field] = collectFields(doc, { visible: () => true });
    const res = await writeField(field, ["97999"]);
    expect(res.ok).toBe(false); // the old code: ok, "N/A" listed as filled
  });

  it("writing: taken but written another way is ok and says so (`changed`), exact is plain ok", async () => {
    const doc = parse(`<form><label for="a">Address line 1</label><input id="a"><label for="b">First name</label><input id="b"></form>`);
    const a = doc.getElementById("a");
    a.addEventListener("input", () => {
      a.value = a.value.toUpperCase();
    });
    const [addr, first] = collectFields(doc, { visible: () => true });
    expect(await writeField(addr, ["123 Main St"])).toMatchObject({ ok: true, changed: true, actual: "123 MAIN ST" });
    const plain = await writeField(first, ["Marisol"]);
    expect(plain).toMatchObject({ ok: true, actual: "Marisol" });
    expect(plain.changed).toBeUndefined();
  });
});

describe("what the site itself says is wrong with a box", () => {
  it("aria-invalid on the box, its group or one of its choices", () => {
    const doc = parse(`
      <form>
        <input id="a" aria-invalid="true">
        <input id="b" aria-invalid="false">
        <fieldset aria-invalid="true"><input id="c"></fieldset>
        <div role="radiogroup" aria-invalid="true"><input type="radio" id="d" name="r"></div>
        <input id="e">
      </form>`);
    const f = (id, kind = "text") => ({ el: doc.getElementById(id), kind });
    expect(siteInvalid(f("a"))).toEqual({ invalid: true, message: "" });
    expect(siteInvalid(f("b")).invalid).toBe(false);
    // A group's flag is its choices' (radios, buttons, a checkbox list)…
    expect(siteInvalid(f("d", "radio")).invalid).toBe(true);
    expect(siteInvalid(f("c", "checkbox_list")).invalid).toBe(true);
    expect(siteInvalid(f("e")).invalid).toBe(false);
  });

  it("a typed box or a list inside a flagged fieldset is never blamed for another box's flag", () => {
    const doc = parse(`
      <form>
        <fieldset aria-invalid="true" aria-describedby="addr-err">
          <legend>Address</legend>
          <div id="wrap"><input id="street"><input id="zip"></div>
          <select id="state"><option>Oregon</option></select>
          <span id="addr-err" role="alert">Enter a postal code.</span>
        </fieldset>
        <div id="own" aria-invalid="true"><input id="solo"></div>
      </form>`);
    const f = (id, kind, mark) => ({ el: doc.getElementById(id), kind, ...(mark ? { mark: doc.getElementById(mark) } : {}) });
    expect(siteInvalid(f("street", "text")).invalid).toBe(false);
    expect(siteInvalid(f("state", "select")).invalid).toBe(false);
    // A wrapper it shares with another box says nothing about this one…
    doc.getElementById("wrap").setAttribute("aria-invalid", "true");
    expect(siteInvalid(f("street", "text", "wrap")).invalid).toBe(false);
    // …its own wrapper does.
    expect(siteInvalid(f("solo", "text", "own")).invalid).toBe(true);
  });

  it("an error message nobody can see is no message", () => {
    const doc = parse(`
      <form>
        <input id="a" aria-describedby="a-err"><span id="a-err" role="alert" style="display: none">Old error.</span>
        <input id="b" aria-describedby="b-err"><span id="b-err" role="alert" style="visibility: hidden">Old error.</span>
        <input id="c" aria-describedby="c-err"><span id="c-err" role="alert" style="opacity: 0">Old error.</span>
        <input id="d" aria-errormessage="d-err"><div style="display: none"><span id="d-err">Old error.</span></div>
        <input id="e" aria-errormessage="e-err"><div aria-hidden="true"><span id="e-err">Old error.</span></div>
        <input id="f" aria-describedby="f-err"><span id="f-err" role="alert">Enter a number.</span>
      </form>`);
    const f = (id) => ({ el: doc.getElementById(id), kind: "text" });
    for (const id of ["a", "b", "c", "d", "e"]) expect(siteInvalid(f(id)), id).toEqual({ invalid: false, message: "" });
    expect(siteInvalid(f("f"))).toEqual({ invalid: true, message: "Enter a number." });
  });

  it("an error message the page ties to the box comes back with it, cut to 120 characters; help text never counts", () => {
    const long = "This value is not valid because ".repeat(8);
    const doc = parse(`
      <form>
        <input id="a" aria-describedby="a-help a-err" aria-invalid="true">
        <span id="a-help">We only write about this application.</span>
        <span id="a-err" class="field-error">Use your work address.</span>
        <input id="b" aria-describedby="b-help">
        <span id="b-help">Ten digits, no spaces.</span>
        <input id="c" aria-errormessage="c-msg">
        <span id="c-msg">${long}</span>
        <input id="d" aria-describedby="d-err">
        <span id="d-err" role="alert" hidden>Old error, no longer on show.</span>
        <input id="e" aria-describedby="e-err">
        <span id="e-err" role="alert"></span>
      </form>`);
    const f = (id) => ({ el: doc.getElementById(id), kind: "text" });
    expect(siteInvalid(f("a"))).toEqual({ invalid: true, message: "Use your work address." });
    expect(siteInvalid(f("b"))).toEqual({ invalid: false, message: "" });
    const c = siteInvalid(f("c"));
    expect(c.invalid).toBe(true);
    expect(c.message.length).toBe(120);
    expect(c.message.endsWith("…")).toBe(true);
    expect(siteInvalid(f("d")).invalid).toBe(false);
    expect(siteInvalid(f("e")).invalid).toBe(false);
  });
});

describe("after the page settles, every box written is read again", () => {
  it("(a) a box the site re-writes 200 ms after typing: check this, with why — never Filled", async () => {
    const doc = FORM(`<label for="a1">Address line 1</label><input id="a1">`);
    const a1 = doc.getElementById("a1");
    a1.addEventListener("input", () => setTimeout(() => (a1.value = `${a1.value}, Harbor District`), 200));
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled();
    const r = s.report();
    const street = r.entries.find((e) => e.label === "Address line 1");
    expect(street).toMatchObject({ unsure: true, verify: "changed", check_note: "The site changed this after it was filled", value: "123 Main St, Harbor District" });
    // The others held: plain entries.
    expect(r.entries.find((e) => e.label === "First name")).toMatchObject({ value: "Marisol" });
    expect(r.entries.find((e) => e.label === "First name").verify).toBeUndefined();
    const out = s.fillOutcomes();
    expect(out.find((b) => b.meaning === "address_line1")).toMatchObject({ outcome: "did_not_stick", reason_code: "site_changed", source: "profile" });
    expect(out.find((b) => b.meaning === "first_name")).toMatchObject({ outcome: "verified", reason_code: null });
  });

  it("(b) a box the site flags as not valid: check this, with the site's own message", async () => {
    const doc = FORM(`<label for="em">Email</label><input id="em" type="email" aria-describedby="em-err"><span id="em-err" role="alert"></span>`);
    const em = doc.getElementById("em");
    em.addEventListener("input", () => {
      em.setAttribute("aria-invalid", "true");
      doc.getElementById("em-err").textContent = "Use your work address.";
    });
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled();
    const email = s.report().entries.find((e) => e.label === "Email");
    expect(email).toMatchObject({ unsure: true, verify: "invalid", check_note: "The site says this isn't valid: Use your work address.", value: EMAIL });
    expect(s.fillOutcomes().find((b) => b.meaning === "email")).toMatchObject({ outcome: "invalid", reason_code: "site_error" });
    // The site takes its flag back (its own check passed late): a plain filled box again.
    em.setAttribute("aria-invalid", "false");
    doc.getElementById("em-err").textContent = "";
    await s.verifySettled({ wait: 0 });
    const again = s.report().entries.find((e) => e.label === "Email");
    expect(again.verify).toBeUndefined();
    expect(again.unsure).toBeUndefined();
    expect(again.check_note).toBeUndefined();
  });

  it("(c) a maximum length: the cut answer is filled, as cut", async () => {
    const doc = parse(`<form><label for="fn">First name</label><input id="fn"><label for="ln">Last name</label><input id="ln" maxlength="4"><label for="em">Email</label><input id="em"></form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled();
    const last = s.report().entries.find((e) => e.label === "Last name");
    expect(last).toMatchObject({ value: "Okaf" });
    expect(last.verify).toBeUndefined();
    expect(s.fillOutcomes().find((b) => b.meaning === "last_name").outcome).toBe("verified");
  });

  it("(d) a text box the site empties after it's left: it didn't stick — Needs you, never Filled", async () => {
    const doc = FORM(`<label for="ph">Phone</label><input id="ph" type="tel">`);
    const ph = doc.getElementById("ph");
    ph.addEventListener("blur", () => setTimeout(() => (ph.value = ""), 150));
    const s = session(doc);
    await s.fillKnown(copy());
    // (The old code reported here: the box, just put back, still held its value.)
    await s.verifySettled();
    const r = s.report();
    expect(labels(r.entries)).not.toContain("Phone");
    expect(r.need_you.find((n) => n.label === "Phone")).toMatchObject({ reason: "didnt_stick" });
    expect(s.fillOutcomes().find((b) => b.meaning === "phone")).toMatchObject({ outcome: "did_not_stick", source: "profile", reason_code: "didnt_stick" });
  });

  it("a choice the site switches after it was made is check this too (not only typed boxes)", async () => {
    const doc = FORM(`<label for="st">State</label><select id="st"><option value="">Select</option><option>Oregon</option><option>Ohio</option></select>`);
    const st = doc.getElementById("st");
    st.addEventListener("change", () => setTimeout(() => (st.value = "Ohio"), 100));
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled();
    expect(s.report().entries.find((e) => e.label === "State")).toMatchObject({ verify: "changed", value: "Ohio" });
  });

  it("the user's own edit after the fill is theirs: never flagged, and the record says changed by you", async () => {
    const doc = FORM("");
    const edited = new Set();
    const s = session(doc, { userEdited: (el) => edited.has(el) });
    await s.fillKnown(copy());
    const fn = doc.getElementById("fn");
    fn.value = "Mari";
    edited.add(fn);
    await s.verifySettled();
    const first = s.report().entries.find((e) => e.label === "First name");
    expect(first.verify).toBeUndefined();
    const out = s.fillOutcomes();
    expect(out.find((b) => b.meaning === "first_name")).toMatchObject({ outcome: "changed_by_user", source: "profile" });
    expect(out.find((b) => b.meaning === "last_name").outcome).toBe("verified");
    // Emptied by the user: no longer listed as Job Catcher's, still "changed by you" in the record.
    const ln = doc.getElementById("ln");
    ln.value = "";
    edited.add(ln);
    const r = s.report();
    expect(labels(r.entries)).not.toContain("Last name");
    expect(labels(r.need_you)).not.toContain("Last name");
    expect(s.fillOutcomes().find((b) => b.meaning === "last_name")).toMatchObject({ outcome: "changed_by_user", reason_code: "emptied" });
  });

  it("a Fix is read again once the page has settled: re-written is check this, emptied is not taken", async () => {
    const doc = FORM(`<label for="a1">Address line 1</label><input id="a1"><label for="ph">Phone</label><input id="ph" type="tel">`);
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled();
    const a1 = doc.getElementById("a1");
    const ph = doc.getElementById("ph");
    const id = (label) => s.report().entries.find((e) => e.label === label).id;
    const streetId = id("Address line 1");
    const phoneId = id("Phone");
    // From now on the site re-writes the street and empties the phone, a moment later.
    a1.addEventListener("input", () => setTimeout(() => (a1.value = a1.value.toUpperCase()), 150));
    ph.addEventListener("blur", () => setTimeout(() => (ph.value = ""), 150));
    const fixed = await s.fix(streetId, "40 Quay Road", { remember: false });
    expect(fixed.ok).toBe(true);
    expect(s.report().entries.find((e) => e.id === streetId)).toMatchObject({ fixed: true, verify: "changed", value: "40 QUAY ROAD", check_note: "The site changed this after it was filled" });
    const gone = await s.fix(phoneId, "503-555-0199", { remember: false });
    expect(gone).toMatchObject({ ok: false, reason: "didnt_stick" });
    const r = s.report();
    expect(r.entries.some((e) => e.id === phoneId)).toBe(false);
    expect(r.need_you.find((n) => n.id === phoneId)).toMatchObject({ reason: "didnt_stick" });
    // The record: the user changed Job Catcher's street; the phone didn't stick.
    expect(s.fillOutcomes().find((b) => b.meaning === "address_line1").outcome).toBe("changed_by_user");
  });
});

describe("a box left for the user is never dropped for a reason the list doesn't know", () => {
  it("an unknown reason is listed with its reason; only 'fine' stays out", () => {
    const doc = FORM(`<label for="x">Badge colour</label><input id="x"><label for="y">Shoe size</label><input id="y">`);
    const s = session(doc);
    const fields = s.scan();
    s.leaveField(fields.find((f) => f.question === "Badge colour"), "a_reason_from_the_future");
    s.leaveField(fields.find((f) => f.question === "Shoe size"), "fine");
    const need = s.report().need_you;
    expect(need.find((n) => n.label === "Badge colour")).toMatchObject({ reason: "a_reason_from_the_future" });
    expect(labels(need)).not.toContain("Shoe size");
  });
});

describe("what a fill record's boxes say", () => {
  it("ids and fixed words only: never a value, a label or a question", async () => {
    const doc = FORM(`
      <label for="ph">Phone</label><input id="ph" type="tel">
      <label for="q1">What is your favourite harbour bird, and why?</label><input id="q1">
      <fieldset><legend>Are you a protected veteran?</legend>
        <label><input type="radio" name="vet" value="y">I am a protected veteran</label>
        <label><input type="radio" name="vet" value="n">I am not a protected veteran</label>
      </fieldset>`);
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled();
    s.report();
    const out = s.fillOutcomes();
    expect(out.length).toBeGreaterThanOrEqual(4);
    for (const b of out) expect(Object.keys(b).sort()).toEqual(["meaning", "method", "outcome", "reason_code", "source", "widget"]);
    expect(out.find((b) => b.meaning === "custom")).toMatchObject({ outcome: "left_no_answer", source: "none", widget: "text" });
    expect(out.find((b) => b.meaning === "veteran")).toMatchObject({ outcome: "left_risky", source: "none", widget: "radio" });
    const said = JSON.stringify(out);
    for (const secret of ["Marisol", "Okafor", "503", "0188", "harbour", "favourite", "protected", "First name", "Phone"]) {
      expect(said.includes(secret), `"${secret}" must never be in a record`).toBe(false);
    }
  });
});

// The settle wait itself: long enough for a site's own handlers, short enough to stay quick.
describe("the settle wait", () => {
  it("is waited before the re-check (a box re-written 200 ms after typing is seen)", async () => {
    const doc = FORM(`<label for="a1">Address line 1</label><input id="a1">`);
    const a1 = doc.getElementById("a1");
    const s = session(doc);
    await s.fillKnown(copy());
    setTimeout(() => (a1.value = "9 Other Road"), 200);
    const t0 = Date.now();
    const flagged = await s.verifySettled();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(400);
    expect(flagged).toBe(1);
    await sleep(0);
  });
});
