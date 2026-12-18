// @vitest-environment happy-dom
// 071 A, "Fills that stick": a box the page didn't keep is typed again like a
// person once (the write ladder), the email and the phone go only into the
// short one-line boxes that ask for them (one phone box), a past job's
// Location comes from the user's own kept answer for that job, and a kept
// "I am not a veteran" answers a list that only asks about protected
// veterans. Invented people, companies and places only.
import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { mapKeptAnswer } from "../src/autofill/classify/optionMatch.js";
import { withKeptLocations } from "../src/autofill/classify/jobPlaces.js";
import { cleanRecord } from "../src/autofill/fillRecord.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { fillSections } from "../src/autofill/sections/index.js";

const here = dirname(fileURLToPath(import.meta.url));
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
const copy = (extra = {}) => ({ values: profileValues(PROFILE, EMAIL), answers: [], site: "careers.example", ...extra });
const session = (doc, deps = {}) => createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true, ...deps });
const FORM = (inner) => parse(`<form><label for="fn">First name</label><input id="fn"><label for="ln">Last name</label><input id="ln">${inner}</form>`);
const field = (question, kind = "text", hints = {}, options) => ({ question, kind, hints, ...(options ? { options: options.map((label) => ({ label })) } : {}) });

/**
 * A box that keeps only what a person typed: what the page holds is built
 * from the keys it saw (keydown, or beforeinput's data); a value set by
 * script is dropped when the box is left (the page re-draws it from what it
 * saw). `on`: "keydown" or "beforeinput". `later`: the re-draw comes that
 * long after leaving (else at once).
 */
function typedOnly(el, { on = "keydown", later = 0 } = {}) {
  let seen = "";
  el.addEventListener(on, (e) => {
    if (e.defaultPrevented) return; // a key the page refused
    const ch = on === "keydown" ? e.key : e.data;
    if (typeof ch === "string" && ch.length === 1) seen += ch;
  });
  // Emptied by the person (select all, delete): what it saw starts again.
  el.addEventListener("input", () => {
    if (el.value === "") seen = "";
  });
  const redraw = () => {
    el.value = seen;
  };
  el.addEventListener("blur", () => (later ? setTimeout(redraw, later) : redraw()));
  return { typed: () => seen };
}

// ---- 1. The write ladder ------------------------------------------------------

describe("the write ladder: a box the page didn't keep is typed again like a person, once", () => {
  it("a text area that keeps only typed text: typed, filled, and the record says so", async () => {
    const doc = FORM(`<label for="sum">Summary of qualifications</label><textarea id="sum"></textarea>`);
    const sum = doc.getElementById("sum");
    typedOnly(sum, { on: "beforeinput" });
    const s = session(doc);
    await s.fillKnown(copy({ answers: [{ question_key: "summary of qualifications", question_text: "Summary of qualifications", answer: "Ran the night dock." }] }));
    await s.verifySettled({ wait: 0 });
    expect(sum.value).toBe("Ran the night dock.");
    const r = s.report();
    expect(r.entries.find((e) => e.label === "Summary of qualifications")).toMatchObject({ value: "Ran the night dock." });
    expect(r.need_you.map((n) => n.label)).not.toContain("Summary of qualifications");
    const out = s.fillOutcomes();
    expect(out.find((b) => b.widget === "textarea")).toMatchObject({ outcome: "verified", method: "typed" });
    expect(out.find((b) => b.meaning === "first_name")).toMatchObject({ outcome: "verified", method: "set" });
  });

  it("a Workday-style month box that commits only typed digits: typed, kept", async () => {
    const doc = parse(`<div data-automation-id="dateInputWrapper"><input data-automation-id="dateSectionMonth-input" role="spinbutton" id="m"></div>`);
    const m = doc.getElementById("m");
    typedOnly(m);
    const s = session(doc);
    const res = await s.putSection({ id: "m", el: m, kind: "spin", question: "Work Experience 1 · From month", hints: {} }, ["09"]);
    expect(res.ok).toBe(true);
    expect(m.value).toBe("09");
    expect(s.fillOutcomes().find((b) => b.widget === "date")).toMatchObject({ outcome: "verified", method: "typed" });
  });

  it("a box the page empties a moment after it's left, unless keys were typed: typed again at the re-check, then kept", async () => {
    const doc = FORM(`<label for="ph">Phone</label><input id="ph" type="tel">`);
    const ph = doc.getElementById("ph");
    typedOnly(ph, { later: 150 });
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled({ retype: true }); // the settle right after the press
    expect(ph.value).toBe("503-555-0188");
    expect(s.report().need_you.map((n) => n.label)).not.toContain("Phone");
    expect(s.fillOutcomes().find((b) => b.meaning === "phone")).toMatchObject({ outcome: "verified", method: "typed" });
  });

  it("a box that keeps nothing at all: one extra try only, then left for the user as before", async () => {
    const doc = FORM(`<label for="ph">Phone</label><input id="ph" type="tel">`);
    const ph = doc.getElementById("ph");
    let typedTries = 0;
    ph.addEventListener("keydown", (e) => e.key === "5" && typedTries++);
    ph.addEventListener("blur", () => setTimeout(() => (ph.value = ""), 150));
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled({ retype: true });
    await s.verifySettled({ retype: true });
    // "503-555-0188" has two 5s up front: one typed pass is 4 fives.
    expect(typedTries).toBe(4);
    expect(s.report().need_you.find((n) => n.label === "Phone")).toMatchObject({ reason: "didnt_stick" });
    expect(s.fillOutcomes().find((b) => b.meaning === "phone")).toMatchObject({ outcome: "did_not_stick", method: null });
  });

  it("a box the site flags as not valid but that holds the answer is never typed again (no loop)", async () => {
    const doc = FORM(`<label for="em">Email</label><input id="em" type="email">`);
    const em = doc.getElementById("em");
    let keys = 0;
    em.addEventListener("keydown", () => keys++);
    em.addEventListener("input", () => em.setAttribute("aria-invalid", "true"));
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled({ wait: 0 });
    await s.verifySettled({ wait: 0 });
    expect(keys).toBe(0);
    expect(s.fillOutcomes().find((b) => b.meaning === "email")).toMatchObject({ outcome: "invalid", method: "set" });
  });

  it("a list whose first click didn't keep (it showed the choice, then dropped it): opened and clicked once more", async () => {
    const w = new Window();
    const doc = w.document;
    doc.body.innerHTML = `<div id="form"><button id="deg" aria-haspopup="listbox" aria-expanded="false">Select One</button></div>`;
    const btn = doc.getElementById("deg");
    let picks = 0;
    let popup = null;
    const close = () => {
      popup?.remove();
      popup = null;
      btn.setAttribute("aria-expanded", "false");
    };
    btn.addEventListener("click", () => {
      if (popup) return close();
      popup = doc.createElement("ul");
      popup.setAttribute("role", "listbox");
      for (const label of ["Associate's Degree", "Bachelor's Degree"]) {
        const li = doc.createElement("li");
        li.setAttribute("role", "option");
        li.textContent = label;
        li.addEventListener("click", () => {
          picks++;
          btn.textContent = label;
          close();
          // The page was still loading its list the first time: it drops that pick.
          if (picks === 1) btn.addEventListener("blur", () => (btn.textContent = "Select One"), { once: true });
        });
        popup.appendChild(li);
      }
      doc.body.appendChild(popup);
      btn.setAttribute("aria-expanded", "true");
    });
    const s = session(doc);
    const res = await s.putSection({ id: "deg", el: btn, kind: "combobox", question: "Education 1 · Degree", hints: {} }, ["Bachelor's Degree"]);
    expect(res.ok).toBe(true);
    expect(btn.textContent).toBe("Bachelor's Degree");
    expect(picks).toBe(2);
    expect(s.fillOutcomes()[0]).toMatchObject({ outcome: "verified", method: "repicked" });
  });

  it("the record carries the rung as a fixed word only", () => {
    const base = { client_record_id: "fr_0123456789ab", host: "careers.example", boxes: [] };
    const box = (method) => ({ meaning: "phone", widget: "text", source: "profile", outcome: "verified", reason_code: null, method });
    const rec = cleanRecord({ ...base, boxes: [box("set"), box("typed"), box("Marisol"), box(null), box(undefined)] });
    expect(rec.boxes.map((b) => b.method)).toEqual(["set", "typed", null, null, null]);
  });
});

// ---- 2. Email and phone: short one-line boxes only --------------------------------

describe("the email and the phone go only into a short one-line box that asks for them", () => {
  it("never a text area, an editable box, a list, choices, or a yes/no or consent question", () => {
    expect(profileKeyFor(field("Email", "textarea"))).toBeNull();
    expect(profileKeyFor(field("Email address", "editable"))).toBeNull();
    expect(profileKeyFor(field("Email", "textarea", { autocomplete: "email" }))).toBeNull();
    expect(profileKeyFor(field("Phone", "textarea", { type: "tel" }))).toBeNull();
    expect(profileKeyFor(field("Email", "select", {}, ["Yes", "No"]))).toBeNull();
    expect(profileKeyFor(field("May we contact you by email?", "radio", {}, ["Yes", "No"]))).toBeNull();
    expect(profileKeyFor(field("May we contact you by email?", "text"))).toBeNull();
    expect(profileKeyFor(field("Can we text your mobile phone about interviews?", "text"))).toBeNull();
    expect(profileKeyFor(field("I consent to receive emails about future openings", "text"))).toBeNull();
    expect(profileKeyFor(field("Please list any other email addresses you have used with us", "text"))).not.toBe("email");
    expect(profileKeyFor(field("List other emails", "textarea"))).toBeNull();
  });

  it("still the email's: a type=email box, a plain Email box, Confirm email, a phone box", () => {
    expect(profileKeyFor(field("Email", "text"))).toBe("email");
    expect(profileKeyFor(field("Email Address", "text", { type: "email" }))).toBe("email");
    expect(profileKeyFor(field("Your email (we only write about this job)", "text", { type: "email" }))).toBe("email");
    expect(profileKeyFor(field("Confirm email", "text"))).toBe("email_confirm");
    expect(profileKeyFor(field("Phone", "text", { type: "tel" }))).toBe("phone");
    expect(profileKeyFor(field("Phone Number", "text"))).toBe("phone");
    expect(profileKeyFor(field("Phone number (please include the area code, digits only)", "text"))).toBe("phone");
    // The country code's list beside the number stays the country code's.
    expect(profileKeyFor(field("Phone Number", "combobox"))).toBe("phone_country");
  });

  it("on a page: the email goes in the Email box and never in the text area that mentions email", async () => {
    const doc = FORM(`<label for="em">Email</label><input id="em">
      <label for="notes">Email addresses used on past applications</label><textarea id="notes"></textarea>
      <label for="ok">May we contact you by email?</label><input id="ok">`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.getElementById("em").value).toBe(EMAIL);
    expect(doc.getElementById("notes").value).toBe("");
    expect(doc.getElementById("ok").value).toBe("");
  });

  it("every Email and Phone box on the recorded real pages still gets the email or the phone", () => {
    const dir = join(here, "real");
    let seen = 0;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".html"))) {
      const doc = parse(readFileSync(join(dir, f), "utf8"));
      for (const x of collectFields(doc, { visible: () => true })) {
        const q = String(x.question || "").trim();
        if (/^(email( address)?|phone( number)?|cell phone)$/i.test(q)) {
          seen++;
          expect(profileKeyFor(x), `${f}: ${q}`).toBe(/mail/i.test(q) ? "email" : "phone");
        }
      }
    }
    expect(seen).toBeGreaterThanOrEqual(30);
  });
});

// ---- 3. One phone box ------------------------------------------------------------

describe("the phone goes into the main phone box only", () => {
  it("never a box labelled alternate, other, secondary, additional, emergency, work, business or fax", () => {
    for (const q of ["Alternate phone", "Other Phone Number", "Secondary phone", "Additional phone number", "Fax", "Fax number", "Phone 2"]) {
      expect(profileKeyFor(field(q, "text", { type: "tel" })), q).not.toBe("phone");
      expect(profileKeyFor(field(q, "text")), q).not.toBe("phone");
    }
    // Someone else's line, however the box is marked.
    expect(profileKeyFor(field("Work Phone", "text", { type: "tel" }))).not.toBe("phone");
    expect(profileKeyFor(field("Business phone", "text", { autocomplete: "tel" }))).not.toBe("phone");
    expect(profileKeyFor(field("Emergency contact phone", "text", { type: "tel" }))).not.toBe("phone");
  });

  it("Home and Mobile on one page: the mobile box only", async () => {
    const doc = FORM(`<label for="hp">Home Phone</label><input id="hp" type="tel"><label for="mp">Mobile Phone</label><input id="mp" type="tel">`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.getElementById("mp").value).toBe("503-555-0188");
    expect(doc.getElementById("hp").value).toBe("");
    // An optional second number isn't "for you".
    expect(s.report().need_you.map((n) => n.label)).not.toContain("Home Phone");
  });

  it("Phone and Alternate phone: the Phone box only", async () => {
    const doc = FORM(`<label for="p1">Phone</label><input id="p1" type="tel"><label for="p2">Alternate phone</label><input id="p2" type="tel">`);
    await session(doc).fillKnown(copy());
    expect(doc.getElementById("p1").value).toBe("503-555-0188");
    expect(doc.getElementById("p2").value).toBe("");
  });

  it("one phone box on the page, whatever it's called: filled as before", async () => {
    for (const label of ["Cell Phone", "Phone"]) {
      const doc = FORM(`<label for="p1">${label}</label><input id="p1" type="tel">`);
      await session(doc).fillKnown(copy());
      expect(doc.getElementById("p1").value, label).toBe("503-555-0188");
    }
  });

  // Changed in 087 PR 3b (written reason): a lone "Home Phone" box used to get
  // the main (mobile) number. The 087 Path L eval counts that as a wrong fill
  // (a home line is not the mobile), so it is now a one-tap card with the
  // number, and still filled when the profile says the phone is a home one.
  it("a lone Home Phone box: a card with the number, filled for a home phone", async () => {
    const doc = FORM(`<label for="p1">Home Phone</label><input id="p1" type="tel">`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.getElementById("p1").value).toBe("");
    const home = FORM(`<label for="p1">Home Phone</label><input id="p1" type="tel">`);
    await session(home).fillKnown({ ...copy(), values: profileValues({ ...PROFILE, phone_type: "home" }, EMAIL) });
    expect(home.getElementById("p1").value).toBe("503-555-0188");
  });
});

// ---- 4. A past job's Location from the user's own answers --------------------------

const WORK = [
  { title: "Dock Lead", company: "Marrow Bay Freight", location: "", start_month: 3, start_year: 2021, end_month: 6, end_year: 2023, current: false },
  { title: "Forklift Operator", company: "Quillstone Logistics", location: "", start_month: 1, start_year: 2018, end_month: 2, end_year: 2021, current: false },
];
const kept = (question_text, answer) => ({ question_key: question_text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim(), question_text, answer });

describe("a past job's Location from the user's own kept answer for that job", () => {
  it("'Where were you based as <title> at <employer>?' belongs to that job", () => {
    const h = withKeptLocations({ work: WORK }, [
      kept("Where were you based as Dock Lead at Marrow Bay Freight (Mar 2021 – Jun 2023)?", "Harborview, OR"),
      kept("Where were you based as Forklift Operator at Quillstone Logistics (Jan 2018 – Feb 2021)?", "Salem, OR"),
    ]);
    expect(h.work.map((w) => w.location)).toEqual(["Harborview, OR", "Salem, OR"]);
  });

  it("Workday's 'Work Experience N · Location' with that row's Company the same employer, rows in the same order", () => {
    const h = withKeptLocations({ work: WORK }, [
      kept("Work Experience 1 · Company", "Marrow Bay Freight"),
      kept("Work Experience 1 · Location", "Harborview, OR"),
      kept("Work Experience 2 · Company", "Quillstone Logistics"),
      kept("Work Experience 2 · Location", "Salem, OR"),
    ]);
    expect(h.work.map((w) => w.location)).toEqual(["Harborview, OR", "Salem, OR"]);
  });

  it("anything unclear is left for the user", () => {
    // Rows saved in another order (another page's employers): not ours.
    const swapped = withKeptLocations({ work: WORK }, [
      kept("Work Experience 1 · Company", "Quillstone Logistics"),
      kept("Work Experience 1 · Location", "Salem, OR"),
      kept("Work Experience 2 · Company", "Marrow Bay Freight"),
    ]);
    expect(swapped.work.map((w) => w.location)).toEqual(["", ""]);
    // A Location with no Company saved beside it: whose is it?
    expect(withKeptLocations({ work: WORK }, [kept("Work Experience 1 · Location", "Harborview, OR")]).work[0].location).toBe("");
    // Two answers for one job that disagree.
    const two = withKeptLocations({ work: WORK }, [
      kept("Where were you based as Dock Lead at Marrow Bay Freight?", "Harborview, OR"),
      kept("Where were you located while at Marrow Bay Freight?", "Fernwick, OR"),
    ]);
    expect(two.work[0].location).toBe("");
    // Two jobs at the same employer and a question that names only the employer.
    const same = withKeptLocations({ work: [WORK[0], { ...WORK[0], title: "Dock Clerk", start_year: 2019 }] }, [kept("Where were you based at Marrow Bay Freight?", "Harborview, OR")]);
    expect(same.work.map((w) => w.location)).toEqual(["", ""]);
    // An answer that isn't a place.
    expect(withKeptLocations({ work: WORK }, [kept("Where were you based as Dock Lead at Marrow Bay Freight?", "Yes")]).work[0].location).toBe("");
    // A job that has its own location keeps it.
    expect(withKeptLocations({ work: [{ ...WORK[0], location: "Coos Bay, OR" }] }, [kept("Where were you based as Dock Lead at Marrow Bay Freight?", "Harborview, OR")]).work[0].location).toBe("Coos Bay, OR");
  });

  it("Workday's Location box gets it (it was left 'required' before)", async () => {
    const w = new Window();
    w.document.write(readFileSync(join(here, "fixtures", "workday-experience.html"), "utf8"));
    const doc = w.document;
    const s = session(doc);
    const answers = [
      kept("Where were you based as Dock Lead at Marrow Bay Freight (Mar 2021 – Jun 2023)?", "Harborview, OR"),
      kept("Where were you based as Forklift Operator at Quillstone Logistics (Jan 2018 – Feb 2021)?", "Salem, OR"),
    ];
    await fillSections(doc, copy({ history: { work: WORK }, answers }), { session: s, auto: false, userEdited: () => false, wait: () => Promise.resolve() });
    const loc = [...doc.querySelectorAll('[data-automation-id="formField-location"] input')].map((i) => i.value);
    expect(loc).toEqual(["Harborview, OR", "Salem, OR"]);
  });

  it("another site's past-job Location box gets it too (the same work-entry code)", async () => {
    const doc = parse(`<form>
      <h2>Employment History</h2>
      <label for="en">Employer Name</label><input id="en">
      <label for="pt">Position Title</label><input id="pt">
      <label for="lc">Location</label><input id="lc">
    </form>`);
    const answers = [kept("Where were you based as Dock Lead at Marrow Bay Freight (Mar 2021 – Jun 2023)?", "Harborview, OR")];
    await session(doc).fillKnown(copy({ history: { work: [WORK[0]] }, answers }));
    expect(doc.getElementById("en").value).toBe("Marrow Bay Freight");
    expect(doc.getElementById("lc").value).toBe("Harborview, OR");
  });
});

// ---- 5. Veteran: not a veteran is not a protected veteran (one way only) ----------

describe("a kept 'I am not a veteran' answers a list that only asks about protected veterans", () => {
  const GH = ["I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran", "I don't wish to answer"];
  const map = (answer, options, question = "Veteran Status") => mapKeptAnswer({ answer, options: [], question: "" }, { options, question, kind: "veteran" })?.label ?? null;

  it("not a veteran → the one 'not a protected veteran' choice", () => {
    expect(map("I am not a veteran", GH)).toBe(GH[0]);
    expect(map("Not a veteran", ["Protected veteran", "Not a protected veteran", "Decline to answer"])).toBe("Not a protected veteran");
  });

  it("never the other way, never to 'protected', never where the list has its own not-a-veteran choice", () => {
    expect(map("I am not a protected veteran", ["I am a veteran", "I am not a veteran"])).toBeNull();
    expect(map("I am not a veteran", ["I am a protected veteran", "Decline"])).toBeNull();
    const WD = ["I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERANS LISTED ABOVE", "I IDENTIFY AS A VETERAN, JUST NOT A PROTECTED VETERAN", "I AM NOT A VETERAN", "I DO NOT WISH TO SELF-IDENTIFY"];
    expect(map("I am not a veteran", WD)).toBe(WD[2]);
    // Two "not protected" choices: whose?
    expect(map("I am not a veteran", ["I am not a protected veteran", "Non-protected veteran", "Decline"])).toBeNull();
    // A choice the mapper can't read still leaves the whole list.
    expect(map("I am not a veteran", [...GH, "Sí, soy veterano"])).toBeNull();
  });
});

// ---- PR #203 review: the cases the review found -------------------------------------

describe("review: a past job's Location only from a question that surely is about that job", () => {
  const job = (company, title) => ({ title, company, location: "", start_year: 2020, end_year: 2022 });
  it("never a preference, a how-heard or an applying-to question, whatever employer it names", () => {
    expect(withKeptLocations({ work: [job("Target", "Cashier")] }, [kept("What is your target work location?", "Seattle, WA")]).work[0].location).toBe("");
    expect(withKeptLocations({ work: [job("Acme Freight", "Driver")] }, [kept("Where did you hear about Acme Freight?", "LinkedIn")]).work[0].location).toBe("");
    expect(withKeptLocations({ work: [job("Acme Freight", "Driver")] }, [kept("Which Acme Freight location are you applying to?", "Tacoma Hub")]).work[0].location).toBe("");
    expect(withKeptLocations({ work: [job("Acme Freight", "Driver")] }, [kept("Preferred Acme Freight location", "Tacoma Hub")]).work[0].location).toBe("");
  });

  it("never an answer Claude or an AI gave", () => {
    const ai = { ...kept("Where were you based as Driver at Acme Freight?", "Tacoma, WA"), source: "claude" };
    expect(withKeptLocations({ work: [job("Acme Freight", "Driver")] }, [ai]).work[0].location).toBe("");
  });

  it("Workday rows are read per site: a Company and a Location from two sites' rows are never one row", () => {
    const site = (s, q, a) => ({ ...kept(q, a), question_key: `${s}|${kept(q, a).question_key}` });
    const h = withKeptLocations({ work: [job("Marrow Bay Freight", "Dock Lead"), job("Quillstone Logistics", "Forklift Operator")] }, [
      site("a.example", "Work Experience 1 · Company", "Marrow Bay Freight"),
      site("a.example", "Work Experience 2 · Company", "Quillstone Logistics"),
      site("b.example", "Work Experience 1 · Location", "Reno, NV"),
      site("b.example", "Work Experience 2 · Location", "Reno, NV"),
    ]);
    expect(h.work.map((w) => w.location)).toEqual(["", ""]);
  });
});

describe("review: the email's and the phone's main box, whatever its help text says", () => {
  it("'other' in brackets is help, not another address or number", () => {
    expect(profileKeyFor(field("Email (we never share it with other companies)", "text", { type: "email" }))).toBe("email");
    expect(profileKeyFor(field("Phone (mobile or other)", "text", { type: "tel" }))).toBe("phone");
  });

  it("a home phone user's number goes in the Home box; a required box beats an optional one", async () => {
    const home = (doc) => session(doc).fillKnown({ ...copy(), values: profileValues({ ...PROFILE, phone_type: "home" }, EMAIL) });
    const a = FORM(`<label for="hp">Home Phone</label><input id="hp" type="tel"><label for="mp">Mobile Phone</label><input id="mp" type="tel">`);
    await home(a);
    expect(a.getElementById("hp").value).toBe("503-555-0188");
    expect(a.getElementById("mp").value).toBe("");
    const b = FORM(`<label for="mp">Mobile Phone</label><input id="mp" type="tel"><label for="hp">Home Phone</label><input id="hp" type="tel"><label for="wp">Phone *</label><input id="wp" type="tel" required>`);
    await session(b).fillKnown(copy());
    expect(b.getElementById("wp").value).toBe("503-555-0188");
    expect(b.getElementById("mp").value).toBe("");
    // Changed in 087 PR 3b (written reason): a required Home box no longer
    // takes a mobile number over the Mobile box; the mobile box is the main one.
    const c = FORM(`<label for="mp">Mobile Phone</label><input id="mp" type="tel"><label for="hp">Home Phone *</label><input id="hp" type="tel" required>`);
    await session(c).fillKnown(copy());
    expect(c.getElementById("mp").value).toBe("503-555-0188");
    expect(c.getElementById("hp").value).toBe("");
  });
});

describe("review: typing again only right after a press, never over the page or the user", () => {
  it("a later look (after Done, after a panel answer) never types a box again", async () => {
    const doc = FORM(`<label for="ph">Phone</label><input id="ph" type="tel">`);
    const ph = doc.getElementById("ph");
    const s = session(doc);
    await s.fillKnown(copy());
    await s.verifySettled({ retype: true });
    // The page clears it for the user later (its own ✕, a country change).
    ph.value = "";
    let keys = 0;
    ph.addEventListener("keydown", () => keys++);
    await s.verifySettled({ wait: 0 });
    await s.verifySettled();
    expect(keys).toBe(0);
    expect(ph.value).toBe("");
  });

  it("a box the user is in is never typed over; the focus is put back where it was", async () => {
    const doc = FORM(`<label for="ph">Phone</label><input id="ph" type="tel"><label for="nt">Note</label><input id="nt">`);
    doc.body.appendChild(doc.createElement("div"));
    const ph = doc.getElementById("ph");
    typedOnly(ph, { later: 150 });
    const nt = doc.getElementById("nt");
    const s = session(doc);
    await s.fillKnown(copy());
    nt.focus();
    await s.verifySettled({ retype: true });
    expect(ph.value).toBe("503-555-0188"); // typed again…
    expect(doc.activeElement).toBe(nt); // …and the user's place kept
    // The user is in the box itself: left as it is.
    const doc2 = FORM(`<label for="ph">Phone</label><input id="ph" type="tel">`);
    const ph2 = doc2.getElementById("ph");
    typedOnly(ph2, { later: 150 });
    const s2 = session(doc2);
    await s2.fillKnown(copy());
    let keys = 0;
    ph2.addEventListener("keydown", () => keys++);
    await new Promise((r) => setTimeout(r, 200));
    ph2.focus();
    await s2.verifySettled({ retype: true });
    expect(keys).toBe(0);
  });

  it("a retype that doesn't take is put back as the box was before the fill", async () => {
    const doc = FORM(`<label for="ph">Phone</label><input id="ph" type="tel">`);
    const ph = doc.getElementById("ph");
    // Keeps only typed keys, and refuses its 8s: typing leaves only part of it.
    ph.addEventListener("keydown", (e) => {
      if (e.key === "8") e.preventDefault();
    });
    typedOnly(ph, { later: 150 });
    const s = session(doc);
    await s.fillKnown(copy());
    let atRetype = "";
    ph.addEventListener("change", () => (atRetype ||= ph.value));
    await s.verifySettled({ retype: true });
    await new Promise((r) => setTimeout(r, 300));
    expect(atRetype).toBe("503-555-01"); // the retype typed what it could…
    expect(ph.value).toBe(""); // …and it was put back
  });
});
