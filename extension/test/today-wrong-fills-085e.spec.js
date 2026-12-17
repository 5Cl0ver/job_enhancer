// @vitest-environment happy-dom
// Spec 085 part E: the wrong fills the live run found on today's path, each
// on the structure of the recorded real page (test/fixtures/*-085e.html,
// every value replaced). Invented applicant only.
//   W3  JazzHR's CC-305 "Name" and "Date" (named eeoc_disability_signature
//       and _date) were filled; today's date was the UTC day, ISO.
//   W7  "How do you pronounce your name?" got the full name.
//   W5  Teamtailor's intl-tel-input phone ("+46" shown) got "+46…" + the
//       number again; a write that doesn't stick is never left garbled.
//   W1  Breezy's "Cover Letter" box got a saved dropdown phrase from a match.
//   JazzHR's default "No answer" lists read as answered (left silent).
//   "Current company" could never be learned.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { dateForBox, fieldGuard, profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { isSignatureBox } from "../src/autofill/classify/precedence.js";
import { createResolveClient } from "../src/autofill/profile/resolveClient.js";
import { choiceForWriting, profileDecision } from "../src/autofill/profile/values.js";
import { noticeFrom } from "../src/autofill/profile/save.js";
import { resolve } from "../src/autofill/resolve.js";
import { collectFields, itiDialCode } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { garbledPhone, hasValue, readField } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const page = (name) => new DOMParser().parseFromString(readFileSync(join(here, "fixtures", name), "utf8"), "text/html");
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const INDEX = JSON.parse(readFileSync(join(here, "fixtures", "match-index.json"), "utf8")).index;

const EMAIL = "wren@example.com";
const PROFILE = {
  first_name: "Wren",
  last_name: "Calloway",
  phone: "(503) 555-0142",
  city: "Harborview",
  state: "OR",
  country: "United States",
  authorized_to_work: true,
  requires_sponsorship: false,
  linkedin_url: "https://www.linkedin.example/in/wren-calloway",
};
// 7 pm on Dec 16 in Portland is already Dec 17 in UTC.
const EVENING = new Date("2026-12-17T03:00:00Z");
const copyOf = (over = {}) => ({ values: profileValues(PROFILE, EMAIL, EVENING), answers: [], taught: [], ...over });

async function fillToday(doc, copy = copyOf()) {
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
  await session.fillKnown(copy);
  return session;
}
const box = (q, hints = {}, kind = "text") => ({ question: q, kind, hints, options: [] });

describe("W3: a self-identification form's signature boxes (JazzHR CC-305)", () => {
  it("its Name and Date, named eeoc_disability_signature and _date, are never filled; the contact boxes still are", async () => {
    const doc = page("jazzhr-cc305-085e.html");
    const session = await fillToday(doc);
    expect(doc.querySelector("#resumator-firstname-value").value).toBe("Wren");
    expect(doc.querySelector("#resumator-email-value").value).toBe(EMAIL);
    expect(doc.querySelector("#resumator-eeoc_disability_signature-value").value).toBe("");
    expect(doc.querySelector("#resumator-eeoc_disability_date-value").value).toBe("");
    // Left with a card that says why, never silently.
    const need = session.report().need_you;
    expect(need.find((n) => n.label === "Name")).toMatchObject({ reason: "sensitive" });
    expect(need.find((n) => n.label === "Date")).toBeTruthy();
  });

  it("the guard reads the box's own name and id: self-ID words are sensitive, a signature is the user's", () => {
    const named = (name, q = "Name") => box(q, { name, id: name });
    expect(fieldGuard(named("resumator-eeoc_disability_signature-value"))).toBe("sensitive");
    expect(fieldGuard(named("resumator-eeoc_disability_date-value", "Date"))).toBe("sensitive");
    expect(fieldGuard(named("selfIdentifiedDisabilityData--name"))).toBe("sensitive");
    expect(fieldGuard(named("self_id_date", "Date"))).toBe("sensitive");
    expect(fieldGuard(named("voluntary-disclosure-name"))).toBe("sensitive");
    expect(fieldGuard(named("applicant_signature"))).toBe("consent");
    expect(isSignatureBox(named("applicant_signature"))).toBe(true);
    expect(isSignatureBox(named("signature_date", "Date"))).toBe(true);
    // Look-alikes stay ordinary boxes.
    for (const n of ["first_name", "disabled_field_3", "candidate[phone]", "resumator-firstname-value", "date_available"]) expect(fieldGuard(named(n, "First name")), n).toBe(null);
    expect(isSignatureBox(named("first_name"))).toBe(false);
  });

  it("today's date is the user's own day, as the box takes it: MM/DD/YYYY, a date box's ISO, a shown layout", () => {
    const v = profileValues(PROFILE, EMAIL, EVENING);
    expect(v.today_date[0]).toBe("12/16/2026");
    expect(v.today_date).not.toContain("2026-12-17");
    const c = copyOf();
    expect(resolve(box("Date"), c)).toMatchObject({ values: ["12/16/2026"], key: "today_date" });
    expect(resolve(box("Date", { type: "date" }, "date"), c).values?.[0] ?? dateForBox({ hints: { type: "date" } }, "12/16/2026")).toBe("2026-12-16");
    expect(resolve(box("Date Signed", { placeholder: "DD/MM/YYYY" }), c).values).toEqual(["16/12/2026"]);
    expect(dateForBox(box("Today's date (yyyy-mm-dd)"), "12/16/2026")).toBe("2026-12-16");
    expect(dateForBox(box("Date"), "nope")).toBe(null);
  });
});

describe("W7: how the name is said is not the name", () => {
  it("\"Name Pronunciation\" and \"How do you pronounce your name?\" are their own key, with no value: a card, never the full name", () => {
    for (const q of ["Name Pronunciation", "How do you pronounce your name?", "How do you pronounce your name? (e.g., 'An-na' or 'Ah-na')", "Phonetic spelling of your name"]) {
      expect(profileKeyFor(box(q)), q).toBe("name_pronunciation");
      const d = resolve(box(q), copyOf());
      expect(d.values, q).toBeUndefined();
      expect(d.skip, q).toBeTruthy();
    }
  });

  it("\"your name\" is the full name only as the whole label", () => {
    for (const q of ["Your name", "Your Name *", "What is your name?", "Your full name", "Full name", "Legal name", "Name"]) expect(profileKeyFor(box(q)), q).toBe("full_name");
    for (const q of ["Is your name on the lease?", "Has your name ever changed?"]) expect(profileKeyFor(box(q)), q).not.toBe("full_name");
  });
});

describe("W5: a phone box with intl-tel-input's code picker (Teamtailor)", () => {
  const usa = (doc) => {
    const b = doc.querySelector(".iti__selected-country");
    b.setAttribute("aria-label", "Change country, selected United States (+1)");
    b.setAttribute("title", "United States");
  };

  it("reads the code the picker shows", () => {
    const doc = page("teamtailor-iti-085e.html");
    const phone = collectFields(doc, { visible: () => true }).find((f) => f.el.id === "candidate_phone");
    expect(itiDialCode(phone.el)).toBe("46");
    expect(phone.hints).toMatchObject({ dialCode: true, itiDial: "46" });
    usa(doc);
    expect(itiDialCode(doc.querySelector("#candidate_phone"))).toBe("1");
    expect(itiDialCode(doc.querySelector("#candidate_email"))).toBe(null);
  });

  it("a picker with no country picked (Greenhouse's globe) is no code: the number is typed as before", async () => {
    const doc = page("teamtailor-iti-085e.html");
    const b = doc.querySelector(".iti__selected-country");
    b.setAttribute("aria-label", "Select country");
    b.setAttribute("title", "Select country");
    b.querySelector(".iti__flag").className = "iti__flag iti__globe";
    expect(itiDialCode(doc.querySelector("#candidate_phone"))).toBe(null);
    await fillToday(doc);
    expect(doc.querySelector("#candidate_phone").value).toBe("(503) 555-0142");
  });

  it("with another country's code shown, the box is left with \"pick +1 first\", never garbled", async () => {
    const doc = page("teamtailor-iti-085e.html");
    const session = await fillToday(doc);
    expect(doc.querySelector("#candidate_phone").value).toBe("");
    const card = session.report().need_you.find((n) => /phone/i.test(n.label));
    expect(card?.note).toMatch(/Pick \+1/);
  });

  it("with +1 shown, the national number goes in", async () => {
    const doc = page("teamtailor-iti-085e.html");
    usa(doc);
    await fillToday(doc);
    expect(doc.querySelector("#candidate_phone").value).toBe("(503) 555-0142");
  });

  it("a write that doesn't stick is undone: the box gets back what it held", async () => {
    const doc = parse(`<form><label for="ph">Phone</label><input id="ph" type="text"></form>`);
    const el = doc.querySelector("#ph");
    // A page script that puts its own code in front of whatever is typed.
    el.addEventListener("input", () => {
      const digits = el.value.replace(/\D/g, "");
      if (digits && !el.value.startsWith("+46")) el.value = `+46${el.value}`;
    });
    const session = await fillToday(doc);
    expect(el.value).toBe("");
    expect(session.report().entries.some((e) => e.label === "Phone")).toBe(false);
  });

  it("a garbled phone: the number twice or another code in front; the US +1 a box adds is fine", () => {
    expect(garbledPhone("+465035550142(503) 555-0142", "(503) 555-0142")).toBe(true);
    expect(garbledPhone("+46 503 555 0142", "(503) 555-0142")).toBe(true);
    expect(garbledPhone("+1 503 555 0142", "(503) 555-0142")).toBe(false);
    expect(garbledPhone("503-555-0142", "(503) 555-0142")).toBe(false);
    expect(garbledPhone("Harborview", "Harborview")).toBe(false);
  });
});

describe("W3 and W5 on the matcher's path (the live fills came through a match)", () => {
  // As recorded: the CC-305 "Name" matched contact.full_name (catalog_example),
  // Teamtailor's phone matched contact.phone (user_wording).
  const server = { Name: "contact.full_name", Date: "app.today_date", Phone: "contact.phone", "First Name": "contact.first_name" };
  const fields = {
    "contact.full_name": { value: "Wren Calloway", source: "you", confirmed: true },
    "contact.first_name": { value: "Wren", source: "you", confirmed: true },
    "contact.phone": { value: "(503) 555-0142", source: "you", confirmed: true },
  };
  async function fillMatched(doc) {
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    const send = vi.fn(async (msg) => ({
      ok: true,
      ai: "off",
      matches: msg.questions.map((q) => {
        const key = server[String(q.text).replace(/\*/g, "").trim()] || null;
        return { id: q.id, transform: null, runner_up: null, ai: null, answer: null, field_key: key, layer: "catalog_example", score: 1, decision: key ? "fill" : "unknown" };
      }),
    }));
    const decider = createResolveClient({ send, index: INDEX, site: "jobs.example", system: "generic" });
    await session.fillKnown(copyOf({ matcher: { mode: "on", index_etag: '"e1"', ai: "off" }, fields, job_fields: [], needs_confirm: [] }), { decider });
    return session;
  }

  it("JazzHR's CC-305 Name and Date are left though the match says full name and today's date", async () => {
    const doc = page("jazzhr-cc305-085e.html");
    await fillMatched(doc);
    expect(doc.querySelector("#resumator-firstname-value").value).toBe("Wren");
    expect(doc.querySelector("#resumator-eeoc_disability_signature-value").value).toBe("");
    expect(doc.querySelector("#resumator-eeoc_disability_date-value").value).toBe("");
  });

  it("Teamtailor's phone with +46 shown is left though the match says phone", async () => {
    const doc = page("teamtailor-iti-085e.html");
    await fillMatched(doc);
    expect(doc.querySelector("#candidate_phone").value).toBe("");
  });
});

describe("W1: a cover letter box is never filled from a match (Breezy)", () => {
  const index = { ...INDEX, fields: { ...INDEX.fields, "custom.cover_pick": { label: "Cover letter", legacy_key: null, legacy_keys: [], legacy_not_key: null, reuse: "everywhere", sensitive: false, type: "text" } } };
  const fields = { "custom.cover_pick": { value: "Apply without a cover letter", value_text: "Apply without a cover letter", source: "you", confirmed: true } };

  it("a saved dropdown phrase matched to \"Cover Letter\" or \"Experience Summary\" never goes in", async () => {
    const doc = page("breezy-cover-085e.html");
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    const send = vi.fn(async (msg) => ({ ok: true, ai: "off", matches: msg.questions.map((q) => ({ id: q.id, transform: null, runner_up: null, ai: null, answer: null, field_key: "custom.cover_pick", layer: "user_wording", score: 1, decision: "fill" })) }));
    const decider = createResolveClient({ send, index, site: "jobs.example", system: "generic" });
    await session.fillKnown(copyOf({ matcher: { mode: "on", index_etag: '"e1"', ai: "off" }, fields, job_fields: [], needs_confirm: [] }), { decider });
    expect(doc.querySelector("[name=cCoverLetter]").value).toBe("");
    expect(doc.querySelector("[name=cSummary]").value).toBe("");
  });

  it("profileDecision refuses a custom choice-like answer for a box to write in", () => {
    const f = index.fields["custom.cover_pick"];
    const entry = fields["custom.cover_pick"];
    expect(choiceForWriting("custom.cover_pick", f, entry, { kind: "textarea" })).toBe(true);
    expect(profileDecision({ field_key: "custom.cover_pick" }, f, entry, { kind: "textarea", question: "Cover Letter" })).toMatchObject({ skip: "no_answer" });
    // A short answer to a one-line box, and a real paragraph in a textarea, still go in.
    expect(profileDecision({ field_key: "custom.cover_pick" }, f, entry, { kind: "text", question: "Letter choice" })).toMatchObject({ values: ["Apply without a cover letter"] });
    const para = { value: "I have led support teams for six years. I like hard problems.", source: "you", confirmed: true };
    expect(choiceForWriting("custom.cover_pick", f, para, { kind: "textarea" })).toBe(false);
    expect(choiceForWriting("custom.cover_pick", { ...f, type: "choice" }, para, { kind: "textarea" })).toBe(true);
    expect(choiceForWriting("contact.first_name", f, entry, { kind: "textarea" })).toBe(false);
  });
});

describe("JazzHR's default \"No answer\" lists are empty, not answered", () => {
  it("\"No answer\" first and \"-- No answer --\" (resumator_no_selection) read as nothing chosen", () => {
    const doc = page("jazzhr-cc305-085e.html");
    const lists = collectFields(doc, { visible: () => true }).filter((f) => f.kind === "select");
    expect(lists).toHaveLength(3);
    for (const f of lists) {
      expect(readField(f), f.question).toBe("");
      expect(hasValue(f), f.question).toBe(false);
    }
    // A real choice picked is an answer.
    const sel = doc.querySelector("#resumator-education-value");
    sel.selectedIndex = 3;
    expect(readField(lists.find((f) => f.el === sel))).toBe("Bachelors Degree");
    // "Select..." / "--" first: empty too; a real first choice picked stays one.
    const d2 = parse(`<label for="a">Pick</label><select id="a"><option value="x">Select...</option><option>Yes</option></select><label for="b">Pick</label><select id="b"><option value="1">--</option><option>Yes</option></select><label for="c">Pick</label><select id="c"><option value="1">Yes</option><option>No</option></select>`);
    const [a, b, c] = collectFields(d2, { visible: () => true });
    expect([readField(a), readField(b), readField(c)]).toEqual(["", "", "Yes"]);
  });

  it("the lists get a card instead of being passed over in silence", async () => {
    const doc = page("jazzhr-cc305-085e.html");
    const session = await fillToday(doc);
    const labels = session.report().need_you.map((n) => n.label);
    expect(labels.some((l) => /security clearance/i.test(l))).toBe(true);
    expect(labels.some((l) => /citizenship/i.test(l))).toBe(true);
  });
});

describe("\"Current company\" can be learned", () => {
  it("what the user types in it is a typed answer for the current company (never dropped as a business's box)", async () => {
    const doc = parse(`<form><label for="cc">Current company</label><input id="cc" type="text"><label for="ca">Company address</label><input id="ca" type="text"></form>`);
    const edited = new WeakSet();
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: (el) => edited.has(el) });
    const server = { "Current company": "exp.current_company", "Company address": "address.line1" };
    const send = vi.fn(async (msg) => ({ ok: true, ai: "off", matches: msg.questions.map((q) => ({ id: q.id, transform: null, runner_up: null, field_key: server[q.text] || null, layer: "user_wording", score: 1, decision: server[q.text] ? "fill" : "unknown" })) }));
    const decider = createResolveClient({ send, index: INDEX, site: "jobs.example", system: "generic" });
    await session.fillKnown(copyOf({ matcher: { mode: "on", index_etag: '"e1"', ai: "off" }, fields: {}, job_fields: [], needs_confirm: [] }), { decider });
    for (const [sel, v] of [["#cc", "Northwind Labs"], ["#ca", "1 Main St"]]) {
      const el = doc.querySelector(sel);
      el.value = v;
      edited.add(el);
    }
    const out = noticeFrom(session.matcherBoxes());
    expect(out.typed).toContainEqual(expect.objectContaining({ field_key: "exp.current_company", value: "Northwind Labs" }));
    // A business's own address is still never the user's.
    expect(out.typed.some((t) => t.field_key === "address.line1")).toBe(false);
  });
});
