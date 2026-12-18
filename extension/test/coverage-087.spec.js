// @vitest-environment happy-dom
// Spec 087 PR 5, coverage: value-to-choice fitting with parent lists first
// (T501), the phone code from the profile (T502), group labels and weak
// labels never learned (T503), spam traps (T504), Indeed Apply frames (T505)
// and every filled box in the review (T506). Pages: the recorded live runs'
// structure (test/fixtures/087, test/fixtures/085e, test/real), every value
// replaced. Invented applicant only.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectFields } from "../src/autofill/scan.js";
import { readField } from "../src/autofill/widgets.js";
import { childReady, fitChoice, parentFirst, placeLevel, shownChoice, twinChoices } from "../src/autofill/fitChoice.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { dialForms, dialOf, numberDial, profileDial } from "../src/autofill/classify/dial.js";
import { gate, homeDial } from "../src/autofill/classify/precedence.js";
import { weakLabel } from "../src/autofill/classify/weakLabel.js";
import { hiddenReason, honeypot } from "../src/autofill/visible.js";
import { applyFrameHost } from "../src/autofill/hosts.js";
import { reviewBoxes } from "../src/autofill/reviewSnap.js";
import { createSession } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const html = (path) => readFileSync(join(here, path), "utf8");
const load = (path) => {
  document.documentElement.innerHTML = html(path).replace(/^[\s\S]*?<html[^>]*>/, "");
};
// What the page draws: never a list's hidden <select> stand-in (aria-hidden, display:none).
const drawnOnly = (el) => !el.closest("[hidden], [aria-hidden='true']") && el.style?.display !== "none";
const scan = () => collectFields(document, { visible: drawnOnly });
// Every box, the hidden inputs behind drawn choices too (as forms-reach-085e).
const scanAll = () => collectFields(document, { visible: () => true });
const inForm = (id) => scan().filter((f) => f.el.closest("form")?.id === id);
const EMAIL = "wren@example.com";
const PERSON = { first_name: "Wren", last_name: "Calloway", phone: "555-010-4477", city: "Harborview", state: "OR", country: "United States", postal_code: "97000" };

// ---- T501 --------------------------------------------------------------------------
describe("T501 value to choice, parent lists first (BambooHR, Paylocity, Pinpoint recordings)", () => {
  it("Country lists are parents, State lists children; a whole-place box is neither", () => {
    load("fixtures/087/address-lists-087.html");
    for (const form of ["paylocity", "bamboohr", "pinpoint"]) {
      const lists = inForm(form).filter((f) => placeLevel(f));
      expect(lists.map((f) => [f.question.replace(/\s*\*$/, ""), placeLevel(f)])).toEqual(
        form === "bamboohr" ? [["State", "child"], ["Country", "parent"]] : [["Country", "parent"], ["State", "child"]],
      );
    }
    expect(placeLevel({ kind: "combobox", question: "City, State, Country", hints: {} })).toBe("");
    expect(placeLevel({ kind: "combobox", question: "Where do you plan on working from?", hints: {} })).toBe("");
    expect(placeLevel({ kind: "combobox", question: "Country code", hints: {} })).toBe("");
    expect(placeLevel({ kind: "text", question: "State", hints: {} })).toBe("");
  });

  it("BambooHR draws State above Country: Country is worked first, everything else keeps its place", () => {
    load("fixtures/087/address-lists-087.html");
    const fields = inForm("bamboohr");
    const before = fields.map((f) => f.question.replace(/\s*\*$/, ""));
    expect(before).toEqual(["City", "State", "ZIP", "Country"]);
    expect(parentFirst(fields).map((f) => f.question.replace(/\s*\*$/, ""))).toEqual(["City", "Country", "State", "ZIP"]);
    // Another form's Country never moves.
    expect(parentFirst([...inForm("bamboohr").slice(0, 2), ...inForm("paylocity")]).map((f) => f.el.closest("form").id)).toEqual(["bamboohr", "bamboohr", "paylocity", "paylocity", "paylocity"]);
  });

  it("Paylocity's chosen country, drawn beside an empty search box, is what the list holds (it was read as empty)", () => {
    load("fixtures/087/address-lists-087.html");
    const [country, , state] = inForm("paylocity");
    expect(country.kind).toBe("combobox");
    expect(readField(country)).toBe("United States");
    // "Select a state" is the State list's prompt: nothing chosen.
    expect(readField(state)).toBe("");
    expect(shownChoice(state.el, state.question)).toBe("");
  });

  it("Pinpoint's list keeps every choice in a <select> beside it: the value fits ONE choice in the list's own words", () => {
    load("fixtures/087/address-lists-087.html");
    const [country, , state] = inForm("pinpoint");
    expect(readField(country)).toBe("United States");
    // The State placeholder is never read as a choice.
    expect(readField(state)).toBe("");
    const states = twinChoices(state.el);
    expect(states).toEqual(["Alaska", "Georgia", "Oregon", "Washington"]);
    expect(states[fitChoice(["OR"], states, { level: "child" })]).toBe("Oregon");
    expect(states[fitChoice(["Oregon"], states, { level: "child" })]).toBe("Oregon");
    const countries = twinChoices(country.el);
    expect(countries[fitChoice(["US"], countries, { level: "parent" })]).toBe("United States");
    expect(countries[fitChoice(["United States of America"], countries, { level: "parent" })]).toBe("United States");
  });

  it("fits exactly one choice or none: two choices saying it, or a near word, is no fit", () => {
    expect(fitChoice(["Georgia"], ["Georgia", "Georgia"], { level: "child" })).toBe(-1);
    expect(fitChoice(["OR"], ["Oregon (OR)", "Ohio (OH)"], { level: "child" })).toBe(0);
    expect(fitChoice(["Oregon"], ["Oregon City"], { level: "child" })).toBe(-1);
    expect(fitChoice(["US"], ["United States (+1)", "Canada (+1)"], { level: "parent" })).toBe(0);
    expect(fitChoice(["Canada"], ["United States"], { level: "parent" })).toBe(-1);
  });

  it("waits for a child list to get its choices, bounded", async () => {
    const doc = new Window().document;
    doc.body.innerHTML = `<select id="s"><option value="">Select a state</option></select>`;
    const el = doc.getElementById("s");
    setTimeout(() => el.insertAdjacentHTML("beforeend", `<option value="OR">Oregon</option>`), 150);
    expect(await childReady({ el, kind: "select" }, { ms: 1500, stepMs: 20 })).toBe(true);
    const empty = doc.createElement("select");
    doc.body.append(empty);
    expect(await childReady({ el: empty, kind: "select" }, { ms: 120, stepMs: 20 })).toBe(false);
  });

  it("a State list drawn above its Country, and filled only once a country is chosen, gets the state (it was left 'no option')", async () => {
    const w = new Window({ url: "https://acme.bamboohr.com/careers/12" });
    const doc = w.document;
    doc.body.innerHTML = `<form>
      <label for="st">State</label><select id="st" name="state.value"><option value="">–Select–</option></select>
      <label for="zip">ZIP</label><input id="zip" name="zip.value">
      <label for="co">Country</label><select id="co" name="countryId.value"><option value="">–Select–</option><option value="2">Canada</option><option value="1">United States</option></select>
    </form>`;
    const co = doc.getElementById("co");
    const st = doc.getElementById("st");
    // The page brings the country's states a moment after the country is chosen.
    co.addEventListener("change", () => {
      setTimeout(() => {
        st.innerHTML = `<option value="">–Select–</option>${co.value === "1" ? `<option value="OR">Oregon</option><option value="WA">Washington</option>` : `<option value="BC">British Columbia</option>`}`;
      }, 200);
    });
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true });
    await s.fillKnown({ values: profileValues(PERSON, EMAIL), answers: [], taught: [] });
    expect(co.options[co.selectedIndex].textContent).toBe("United States");
    expect(st.options[st.selectedIndex]?.textContent).toBe("Oregon");
  });
});

// ---- T502 --------------------------------------------------------------------------
describe("T502 the phone code from the profile", () => {
  it("reads the code from the phone country, the number's own '+44', else the home country", () => {
    expect(dialOf("GB")).toBe("44");
    expect(dialOf("United Kingdom (+44)")).toBe("44");
    expect(dialOf("Netherlands")).toBe("31");
    expect(dialOf("Atlantis")).toBe("");
    expect(numberDial("+44 20 7946 0000")).toBe("44");
    expect(numberDial("+353 1 555 0000")).toBe("353");
    expect(numberDial("020 7946 0000")).toBe("");
    expect(profileDial({ phone: "020 7946 0000", country: "Ireland" })).toBe("353");
    expect(profileDial({ phone_country: "+31", phone: "+44 20 7946 0000" })).toBe("31");
    expect(dialForms("44", "GB")).toEqual(["United Kingdom (+44)", "United Kingdom", "United Kingdom +44", "+44 United Kingdom", "+44"]);
    // "+1" is two countries': named only when the country is known.
    expect(dialForms("1")).toEqual(["+1"]);
  });

  it("a UK profile's phone list says +44, and the US one is unchanged", () => {
    const uk = profileValues({ ...PERSON, country: "United Kingdom", phone: "+44 20 7946 0000", state: "" }, EMAIL);
    expect(uk.phone_country[0]).toBe("United Kingdom (+44)");
    expect(homeDial(uk)).toBe("44");
    const byCode = profileValues({ ...PERSON, phone_country: "GB", phone: "020 7946 0000" }, EMAIL);
    expect(homeDial(byCode)).toBe("44");
    expect(profileValues(PERSON, EMAIL).phone_country[0]).toBe("United States of America (+1)");
    expect(homeDial(profileValues(PERSON, EMAIL))).toBe("1");
  });

  it("a US home with a number written '+44 …' never gets the US code (the number's own code wins; an unknown one is none)", () => {
    const expat = profileValues({ ...PERSON, phone: "+44 20 7946 0000" }, EMAIL);
    expect(expat.phone_country[0]).toBe("United Kingdom (+44)");
    expect(homeDial(expat)).toBe("44");
    const unknown = profileValues({ ...PERSON, phone: "+7 495 555 0000" }, EMAIL);
    expect(unknown.phone_country).toEqual([]);
    expect(profileValues({ ...PERSON, phone: "+1 503 555 0142" }, EMAIL).phone_country[0]).toBe("United States of America (+1)");
  });

  it("a phone box beside a picker showing the profile's +44 gets the national number (it was 'pick your code first')", () => {
    const doc = new Window().document;
    // The code picker as Recruitee draws it (085-E round 2): a button saying the country and its code.
    doc.body.innerHTML = `<form><label for="p">Phone</label><div><button type="button" id="code" aria-label="Country code: United Kingdom +44">+44</button><input id="p" type="tel"></div></form>`;
    const el = doc.getElementById("p");
    const values = profileValues({ ...PERSON, country: "United Kingdom", phone: "+44 20 7946 0000", state: "" }, EMAIL);
    const out = gate({ kind: "text", el, question: "Phone", hints: {} }, { values }, { key: "phone", values: ["+44 20 7946 0000"], source: "profile" });
    expect(out.skip).toBeUndefined();
    expect(out.values).toEqual(["20 7946 0000"]);
    // A picker on another code still leaves the box for the user.
    const code = doc.getElementById("code");
    code.setAttribute("aria-label", "Country code: Netherlands +31");
    code.textContent = "+31";
    expect(gate({ kind: "text", el, question: "Phone", hints: {} }, { values }, { key: "phone", values: ["+44 20 7946 0000"], source: "profile" }).skip).toBe("unknown");
  });
});

// ---- T503 --------------------------------------------------------------------------
describe("T503 group labels (Rippling, JazzHR, Lever recordings); weak labels never learned", () => {
  it("Rippling: each drawn choice is named by its own label; the question is the words above the group", () => {
    load("fixtures/085e/rippling-1.html");
    const radios = scanAll().filter((f) => f.kind === "radio");
    const sms = radios.find((f) => f.options.some((o) => /text messages/.test(o.label)));
    expect(sms.options.map((o) => o.label)).toEqual(["Yes - I consent to receiving text messages", "No - I do not consent to receiving text messages"]);
    expect(sms.question).toMatch(/^Check Yes or No to indicate your agreement to receive text message updates/);
    const heard = radios.find((f) => f.options.some((o) => o.label === "LinkedIn"));
    expect(heard.question).toBe("How did you learn about this position?");
    expect(heard.options.map((o) => o.label)).toContain("ClearanceJobs.com");
    expect(heard.options.every((o) => o.label)).toBe(true);
  });

  it("JazzHR: tick boxes held by one hidden answer are ONE list, named by its question", () => {
    load("real/jazzhr-a-1.html");
    const years = scanAll().filter((f) => /0-2 years|How many years of professional software/.test(f.question + f.options?.map((o) => o.label).join(" ")));
    expect(years).toHaveLength(1);
    expect(years[0].kind).toBe("checkbox_list");
    expect(years[0].question).toBe("How many years of professional software engineering experience do you have?");
    expect(years[0].options.map((o) => o.label)).toEqual(["0-2 years", "2-5 years", "5+ years"]);
  });

  it("…while JazzHR's Yes / No pair stays two named boxes (085 E)", () => {
    load("fixtures/085e/jazzhr-1.html");
    const pair = scanAll().filter((f) => f.question === "Are you comfortable working 100% onsite?");
    expect(pair.map((f) => f.kind)).toEqual(["checkbox", "checkbox"]);
  });

  it("Lever's groups keep their own questions", () => {
    load("real/lever-a-1.html");
    const qs = scanAll().filter((f) => f.kind === "radio").map((f) => f.question);
    expect(qs).toContain("Are you legally authorized to work in the country for which you are applying?");
    expect(qs.every((q) => !weakLabel(q))).toBe(true);
  });

  it("weak labels: a section title, a bare choice, a prompt, a stand-in, or the choices run together", () => {
    for (const q of ["", "3. Questions", "Questions", "Section 2", "Yes", "true", "Select...", "–Select–", "Unlabelled field", "4.", "Other"]) expect(weakLabel(q)).toBe(true);
    expect(weakLabel("Yes - I consent No - I do not consent", ["Yes - I consent", "No - I do not consent"])).toBe(true);
    for (const q of ["Are you willing to relocate?", "Country", "State", "How did you hear about us?", "Additional information", "1. Are you 21 years of age or older?"]) expect(weakLabel(q)).toBe(false);
    expect(weakLabel("Do you consent?", ["Yes", "No"])).toBe(false);
  });

  it("an answer typed into a box read only as a section's title is never learned; a real question is", async () => {
    const w = new Window({ url: "https://acme.example/careers/apply" });
    const doc = w.document;
    doc.body.innerHTML = `<form>
      <fieldset><legend>3. Questions</legend><input id="a" type="text"></fieldset>
      <label for="b">What is your favorite programming language?</label><input id="b" type="text">
    </form>`;
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true });
    await s.fillKnown({ values: profileValues(PERSON, EMAIL), answers: [], taught: [] });
    doc.getElementById("a").value = "Rust";
    doc.getElementById("b").value = "Rust";
    expect(s.typedAnswers().map((a) => a.question_text)).toEqual(["What is your favorite programming language?"]);
  });
});

// ---- T504 --------------------------------------------------------------------------
// Rendering, as Chrome draws these boxes (happy-dom draws nothing).
const drawn = {};
beforeEach(() => {
  const P = globalThis.Element?.prototype;
  if (!P) return;
  for (const k of ["checkVisibility", "getClientRects", "getBoundingClientRect"]) drawn[k] = P[k];
  P.checkVisibility = () => true;
  P.getClientRects = () => [{}];
  P.getBoundingClientRect = () => ({ left: 10, top: 10, right: 310, bottom: 40, width: 300, height: 30, x: 10, y: 10 });
});
afterEach(() => {
  const P = globalThis.Element?.prototype;
  if (!P) return;
  for (const [k, v] of Object.entries(drawn)) P[k] = v;
});

// BambooHR's recorded trap, word for word, in an application drawn as a
// pop-up whose other boxes wait out of the tab order (a "locked" form).
const BAMBOO_TRAP = `<div role="dialog" aria-modal="true"><form id="job-application-form" novalidate="">
  <div data-fabric-component="LayoutBox" aria-hidden="true"><div data-fabric-component="Label"><label for="nickname_hpcsaf">Please leave this field blank</label></div><input name="nickname_hpcsaf" autocomplete="newAppNicknameInput_hpcsaf" data-1p-ignore="true" data-bi-id="nickname-input-hpcsaf" data-lpignore="true" id="nickname_hpcsaf" placeholder="Enter your text here" tabindex="-1" type="text"></div>
  <label for="firstName">First Name</label><input id="firstName" name="firstName" type="text" tabindex="-1">
  <label for="lastName">Last Name</label><input id="lastName" name="lastName" type="text" tabindex="-1">
  <label for="email">Email</label><input id="email" name="email" type="text" tabindex="-1">
  <label for="nick">Preferred name</label><input id="nick" name="preferredName" type="text" tabindex="-1">
</form></div>`;

describe("T504 spam traps are never filled or learned (BambooHR recording)", () => {
  it("the trap says so: its words or its name", () => {
    document.body.innerHTML = BAMBOO_TRAP;
    expect(honeypot(document.getElementById("nickname_hpcsaf"))).toBe(true);
    expect(hiddenReason(document.getElementById("nickname_hpcsaf"))).toBe("honeypot");
    expect(hiddenReason(document.getElementById("firstName"))).toBe("");
    document.body.innerHTML = `<label for="m">Middle name (leave blank if none)</label><input id="m"><label for="w">Website</label><input id="w" name="hp_field">`;
    expect(honeypot(document.getElementById("m"))).toBe(false);
    expect(honeypot(document.getElementById("w"))).toBe(true);
  });

  it("inside a pop-up and a locked form, where the other rules let boxes through, the trap is no box: never filled, never learned", async () => {
    const w = new Window({ url: "https://acme.bamboohr.com/careers/12" });
    const P = w.Element.prototype;
    P.checkVisibility = () => true;
    P.getClientRects = () => [{}];
    P.getBoundingClientRect = () => ({ left: 10, top: 10, right: 310, bottom: 40, width: 300, height: 30, x: 10, y: 10 });
    const doc = w.document;
    doc.body.innerHTML = BAMBOO_TRAP;
    const s = createSession({ doc, send: async () => ({ ok: true }) });
    expect(s.scan().map((f) => f.el.id)).not.toContain("nickname_hpcsaf");
    await s.fillKnown({ values: profileValues({ ...PERSON, preferred_name: "Wren" }, EMAIL), answers: [], taught: [] });
    expect(doc.getElementById("firstName").value).toBe("Wren");
    expect(doc.getElementById("nickname_hpcsaf").value).toBe("");
    doc.getElementById("nickname_hpcsaf").value = "spam";
    expect(s.typedAnswers().map((a) => a.question_text)).not.toContain("Please leave this field blank");
  });
});

// ---- T505 --------------------------------------------------------------------------
describe("T505 an application's frame on another site's page", () => {
  it("Indeed Apply's frame and an embedded board are the application's; an ad's frame never", () => {
    expect(applyFrameHost("https://smartapply.indeed.com/beta/indeedapply/form/questions/1")).toBe(true);
    expect(applyFrameHost("https://boards.greenhouse.io/embed/job_app?for=acme&token=1")).toBe(true);
    expect(applyFrameHost("https://jobs.lever.co/acme/1/apply")).toBe(true);
    expect(applyFrameHost("https://ads.adnet.example/frame.html")).toBe(false);
    expect(applyFrameHost("https://smartapply.indeed.com.evil.example/")).toBe(false);
    expect(applyFrameHost("not a url")).toBe(false);
  });
});

// ---- T506 --------------------------------------------------------------------------
describe("T506 every filled box is in the review", () => {
  const deps = (entries, all = []) => ({
    read: (f) => f.now ?? "",
    filledEntry: (id) => entries[id] || null,
    filledAll: () => all,
    secret: () => false,
    sensitive: () => false,
  });
  const box = (id, question, now, extra = {}) => ({ id, question, kind: "text", hints: {}, now, el: { isConnected: true }, ...extra });

  it("a box Job Catcher filled that the page emptied again is listed, for the user to check (it was dropped)", () => {
    const rows = reviewBoxes([box("f1", "Preferred name", "")], deps({ f1: { value: "Wren", source: "profile" } }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "f1", source: "profile", value: "", required: true, unsure: true });
  });

  it("…and so is one whose fill the session already wrote off as not kept ('didn't stick')", () => {
    const d = { ...deps({}), tried: (id) => (id === "f4" ? "profile" : null) };
    const rows = reviewBoxes([box("f4", "Phone", ""), box("f5", "Fax", "")], d);
    expect(rows.map((r) => [r.id, r.source, r.required])).toEqual([["f4", "profile", true]]);
  });

  it("a box the page drew anew keeps where its answer came from (its new box had no source)", () => {
    const old = box("f2", "City", "Harborview", { el: { isConnected: false } });
    const now = box("f9", "City", "Harborview");
    const rows = reviewBoxes([now], deps({}, [{ id: "f2", field: old, entry: { value: "Harborview", source: "profile" } }]));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "f9", question: "City", source: "profile", value: "Harborview" });
  });

  it("a redrawn box's source goes only to a box showing what Job Catcher wrote, never to another box with the same question", () => {
    const old = box("f2", "Job title", "Analyst", { el: { isConnected: false } });
    const theirs = box("f7", "Job title", "Barista");
    const redrawn = box("f9", "Job title", "Analyst");
    const rows = reviewBoxes([theirs, redrawn], deps({}, [{ id: "f2", field: old, entry: { value: "Analyst", source: "profile" } }]));
    expect(rows.map((r) => [r.id, r.source])).toEqual([["f7", null], ["f9", "profile"]]);
  });

  it("a filled box the scan no longer lists, still on the page, is listed from the box itself", () => {
    const gone = box("f3", "LinkedIn", "https://www.linkedin.com/in/wren-example");
    const rows = reviewBoxes([], deps({}, [{ id: "f3", field: gone, entry: { value: "https://www.linkedin.com/in/wren-example", source: "profile" } }]));
    expect(rows.map((r) => r.id)).toEqual(["f3"]);
  });

  it("over 150 boxes, every filled one stays", () => {
    const fields = Array.from({ length: 200 }, (_, i) => box(`f${i}`, `Question ${i}`, `v${i}`));
    const entries = { f170: { value: "v170", source: "profile" }, f199: { value: "v199", source: "learned" } };
    const rows = reviewBoxes(fields, deps(entries));
    expect(rows).toHaveLength(150);
    expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining(["f170", "f199"]));
  });
});
