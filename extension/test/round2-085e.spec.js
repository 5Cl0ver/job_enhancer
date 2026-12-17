// @vitest-environment happy-dom
// Spec 085 part E, round 2: the wrong fills the live re-run still found, each
// on the structure of the recorded real page (test/fixtures/*-085e2.html,
// every value replaced). Invented applicant only.
//   W7 again  Lever's "Name Pronunciation" got the full name through a
//             laundered "you" wording (user_wording → contact.full_name).
//   W6 again  Lever's "Highest Education Completed?" got a stored "Other"
//             (today's learned path) though the list has concrete levels.
//   Phone     Recruitee's separate "Country code: Netherlands +31" picker
//             stayed at +31 while the US number went into the phone box.
//   List      Greenhouse's "primary programming language" box got the whole
//             skills list from the AI ("please check").
//   Search    iCIMS's careers search box got an imported answer.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { pickerDial } from "../src/autofill/classify/dial.js";
import { pickCodeNote } from "../src/autofill/classify/precedence.js";
import { fieldGuard, profileValues, siteSearchBox } from "../src/autofill/classify/profileKeys.js";
import { createResolveClient, legacyContradicts } from "../src/autofill/profile/resolveClient.js";
import { noticeFrom } from "../src/autofill/profile/save.js";
import { CATCH_ALL_NOTE, vagueKept } from "../src/autofill/resolve.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const page = (name) => new DOMParser().parseFromString(readFileSync(join(here, "fixtures", name), "utf8"), "text/html");
const INDEX = JSON.parse(readFileSync(join(here, "fixtures", "match-index.json"), "utf8")).index;

const EMAIL = "wren@example.com";
const PROFILE = {
  first_name: "Wren",
  last_name: "Calloway",
  phone: "(503) 555-0142",
  phone_country: "United States of America (+1)",
  city: "Harborview",
  state: "OR",
  country: "United States",
};
const MATCHER = { mode: "on", index_etag: '"e1"', ai: "on" };
const copyOf = (over = {}) => ({ values: profileValues(PROFILE, EMAIL, new Date("2026-12-17T12:00:00")), answers: [], taught: [], ...over });

/** A fake background answering each question by its words (`server`: text → match). */
function matcherFill(doc, server, { fields = {}, index = INDEX, answers = [] } = {}) {
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
  const send = vi.fn(async (msg) => ({
    ok: true,
    ai: "used",
    matches: msg.questions.map((q) => {
      const m = server[String(q.text).replace(/[*✱]/g, "").trim()];
      return { id: q.id, transform: null, runner_up: null, ai: null, answer: null, field_key: null, layer: null, score: 0, decision: "fallback", ...(m || {}) };
    }),
  }));
  const decider = createResolveClient({ send, index, site: "jobs.example", system: "generic" });
  return session.fillKnown(copyOf({ matcher: MATCHER, fields, job_fields: [], needs_confirm: [], answers }), { decider }).then(() => session);
}
const valOf = (doc, sel) => doc.querySelector(sel).value;

describe("W7 again: a laundered wording never fills how the name is said (Lever)", () => {
  const PRONOUNCE = "Name Pronunciation | How do you pronounce your name?";
  const fields = {
    "contact.full_name": { value: "Wren Calloway", value_text: "Wren Calloway", source: "you", confirmed: true },
    "contact.preferred_name": { value: "Wren", value_text: "Wren", source: "you", confirmed: true },
  };
  // As recorded: the user's own wording row for the pronunciation box names the full name.
  const server = {
    [PRONOUNCE]: { field_key: "contact.full_name", layer: "user_wording", score: 1, decision: "fill" },
    "Preferred Name | What would you like us to call you?": { field_key: "contact.preferred_name", layer: "user_wording", score: 1, decision: "fill" },
  };

  it("the pronunciation box stays empty with a card; the preferred name still fills", async () => {
    const doc = page("lever-cards-085e2.html");
    const session = await matcherFill(doc, server, { fields });
    expect(valOf(doc, "[name='cards[00000000-0000-0000-0000-00000000aaaa][field2]']")).toBe("");
    expect(valOf(doc, "[name='cards[00000000-0000-0000-0000-00000000aaaa][field1]']")).toBe("Wren");
    expect(session.report().entries.some((e) => /pronounce/i.test(e.label))).toBe(false);
  });

  it("today's key the profile keeps empty, or another name, overrules the match", () => {
    expect(legacyContradicts("name_pronunciation", "full_name")).toBe(true);
    expect(legacyContradicts("name_prefix", "full_name")).toBe(true);
    expect(legacyContradicts("work_phone", "phone")).toBe(true);
    expect(legacyContradicts("other_email", "email")).toBe(true);
    expect(legacyContradicts("preferred_name", "full_name")).toBe(true);
    // The same name, or a box today's path doesn't read as a name: the match decides.
    expect(legacyContradicts("full_name", "full_name")).toBe(false);
    expect(legacyContradicts("phone", "phone")).toBe(false);
    expect(legacyContradicts(null, "full_name")).toBe(false);
    expect(legacyContradicts("city", "full_name")).toBe(false);
  });

  it("learning never links such a wording to a field, nor saves what is typed there as one", () => {
    const base = { field_key: "contact.full_name", layer: "legacy", decision: "legacy", wording: PRONOUNCE, kind: "text", legacy_key: "name_pronunciation" };
    const kept = noticeFrom([{ ...base, value: "Wren Calloway", kept: true, typed: false }]);
    expect(kept.kept).toEqual([]);
    const typed = noticeFrom([{ ...base, decision: "fill", layer: "user_wording", value: "REN KAL-oh-way", kept: false, typed: true }]);
    expect(typed.typed).toEqual([]);
    expect(typed.unknown).toMatchObject([{ wording: PRONOUNCE, value: "REN KAL-oh-way" }]);
    // A full-name box is linked as before.
    const plain = noticeFrom([{ ...base, wording: "Full name", legacy_key: "full_name", value: "Wren Calloway", kept: true, typed: false }]);
    expect(plain.kept).toMatchObject([{ field_key: "contact.full_name", wording: "Full name" }]);
  });
});

describe("W6 again: a stored catch-all never picks a list with concrete levels (Lever)", () => {
  const SELECT = "[name='cards[00000000-0000-0000-0000-00000000bbbb][field3]']";
  const answer = (a) => [{ question_key: "@education_level", question_text: "Highest level of education", answer: a }];

  it("today's path: a remembered \"Other\" leaves the list with a card", async () => {
    const doc = page("lever-cards-085e2.html");
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf({ answers: answer("Other") }));
    expect(valOf(doc, SELECT)).toBe("");
    expect(session.report().need_you.find((n) => /education/i.test(n.label))).toMatchObject({ note: CATCH_ALL_NOTE });
  });

  it("the matcher's path: its catch-all is no answer, and today's path no longer fills it either", async () => {
    const doc = page("lever-cards-085e2.html");
    const fields = { "exp.education_level": { value: "Other", value_text: "Other", source: "import", confirmed: true } };
    const server = { "Highest Education Completed?": { field_key: "exp.education_level", layer: "user_wording", score: 1, decision: "fill" } };
    await matcherFill(doc, server, { fields, answers: answer("Other") });
    expect(valOf(doc, SELECT)).toBe("");
  });

  it("a concrete remembered level still fills", async () => {
    const doc = page("lever-cards-085e2.html");
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf({ answers: answer("High School Diploma") }));
    expect(valOf(doc, SELECT)).toBe("High School Diploma");
  });

  it("this site's own \"Other\", a list with only catch-alls, or a question of no standing kind: as before", () => {
    const list = (labels, question = "Highest Education Completed?") => ({ question, kind: "select", options: labels.map((label) => ({ label })) });
    const other = { answer: "Other", question_key: "@education_level" };
    expect(vagueKept(list(["Bachelor's", "Other"]), { ...other, tier: "key" })).toMatchObject({ skip: "unknown", note: CATCH_ALL_NOTE });
    expect(vagueKept(list(["Bachelor's", "Other"]), { ...other, tier: "site" })).toBe(null);
    expect(vagueKept(list(["Select...", "Other", "N/A"]), { ...other, tier: "key" })).toBe(null);
    expect(vagueKept(list(["LinkedIn", "Other"], "How did you hear about us?"), { ...other, tier: "exact" })).toBe(null);
  });
});

describe("a phone box with its own separate code picker (Recruitee)", () => {
  const PHONE = "#input-phone-x2";

  it("reads the code the picker shows now", () => {
    const doc = page("recruitee-phone-085e2.html");
    expect(pickerDial(doc.querySelector(PHONE))).toBe("31");
    doc.querySelector("button[aria-haspopup]").setAttribute("aria-label", "Country code: United States +1");
    doc.querySelector("button[aria-haspopup] span").textContent = "+1";
    expect(pickerDial(doc.querySelector(PHONE))).toBe("1");
    // No picker beside the box: nothing to read.
    expect(pickerDial(doc.querySelector("#input-name-x1"))).toBe(null);
  });

  it("with +31 still shown, the US number never goes in: the box gets \"pick +1 first\"", async () => {
    const doc = page("recruitee-phone-085e2.html");
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf());
    expect(valOf(doc, "#input-name-x1")).toBe("Wren Calloway");
    expect(valOf(doc, PHONE)).toBe("");
    expect(session.report().need_you.find((n) => /phone number/i.test(n.label))).toMatchObject({ note: pickCodeNote("1") });
  });

  it("on the matcher's path too (the live fill was a user_wording match)", async () => {
    const doc = page("recruitee-phone-085e2.html");
    const fields = { "contact.phone": { value: "(503) 555-0142", value_text: "(503) 555-0142", source: "you", confirmed: true } };
    await matcherFill(doc, { "What is your phone number?": { field_key: "contact.phone", layer: "user_wording", score: 1, decision: "fill" } }, { fields });
    expect(valOf(doc, PHONE)).toBe("");
  });

  it("with +1 shown, the national number goes in", async () => {
    const doc = page("recruitee-phone-085e2.html");
    doc.querySelector("button[aria-haspopup]").setAttribute("aria-label", "Country code: United States +1");
    doc.querySelector("button[aria-haspopup] span").textContent = "+1";
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf());
    expect(valOf(doc, PHONE)).toBe("(503) 555-0142");
  });
});

describe("a whole list never answers a question asking for one thing (Greenhouse)", () => {
  const Q = "What is your primary programming language and/or framework?";
  const fields = { "exp.skills": { value: ["Directory services", "Identity management", "Python"], source: "you", confirmed: true } };

  it("the AI naming the skills list is only offered (Which is this?), never filled to check", async () => {
    const doc = page("greenhouse-primary-085e2.html");
    const session = await matcherFill(doc, { [Q]: { field_key: "exp.skills", layer: "ai", score: 0.8, decision: "check" } }, { fields });
    expect(valOf(doc, "#question_9000001")).toBe("");
    expect(session.report().entries.some((e) => /primary programming/i.test(e.label))).toBe(false);
  });

  it("the catalog's own skills wording still fills the list", async () => {
    const doc = new DOMParser().parseFromString(`<form><label for="sk">Skills</label><input id="sk" type="text"></form>`, "text/html");
    await matcherFill(doc, { Skills: { field_key: "exp.skills", layer: "catalog_example", score: 0.97, decision: "fill" } }, { fields });
    expect(valOf(doc, "#sk")).toBe("Directory services, Identity management, Python");
  });
});

describe("a site's own job search box is never filled (iCIMS)", () => {
  const index = { ...INDEX, fields: { ...INDEX.fields, "custom.search_box": { label: "Start your job search here", legacy_key: null, legacy_keys: [], legacy_not_key: null, reuse: "everywhere", sensitive: false, type: "text" } } };
  const fields = { "custom.search_box": { value: "analyst", value_text: "analyst", source: "import", confirmed: true } };

  it("its keyword box and its lists are page furniture", () => {
    const doc = page("icims-search-085e2.html");
    const boxes = collectFields(doc.body, { visible: () => true });
    const kw = boxes.find((f) => f.el.id === "jsb_f_keywords_i");
    expect(kw).toBeTruthy();
    expect(siteSearchBox(kw)).toBe(true);
    expect(fieldGuard(kw)).toBe("noise");
    const loc = boxes.find((f) => f.el.id === "jsb_f_location_s");
    if (loc) expect(fieldGuard(loc)).toBe("noise");
  });

  it("an imported answer linked to its wording never goes in", async () => {
    const doc = page("icims-search-085e2.html");
    await matcherFill(doc, { "Start your job search here": { field_key: "custom.search_box", layer: "user_wording", score: 1, decision: "fill" } }, { fields, index });
    expect(valOf(doc, "#jsb_f_keywords_i")).toBe("");
    expect(valOf(doc, "#jsb_f_location_s")).toBe("");
  });

  it("application questions with search words are still questions", () => {
    const q = (question, hints = {}) => ({ question, kind: "text", hints, options: [] });
    expect(siteSearchBox(q("How long have you been on your job search?"))).toBe(false);
    expect(siteSearchBox(q("Search jobs"))).toBe(true);
    expect(siteSearchBox(q("Keywords"))).toBe(true);
    expect(siteSearchBox(q("Which job search website did you use?"))).toBe(false);
    expect(siteSearchBox(q("Describe your research interests", { name: "research_interests" }))).toBe(false);
    expect(siteSearchBox(q("City", { name: "city" }))).toBe(false);
    // A list's own search box (Ant Design's select) is never one.
    expect(siteSearchBox({ question: "Country", kind: "combobox", hints: { type: "search" }, options: [] })).toBe(false);
  });
});

describe("silent boxes: Ashby's \"select all that apply\" list (each box named by its choice)", () => {
  it("is one list with its question, not seven lone boxes", () => {
    const doc = page("ashby-heard-085e2.html");
    const boxes = collectFields(doc.body, { visible: () => true });
    const heard = boxes.filter((f) => /hear about/i.test(f.question));
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ kind: "checkbox_list" });
    expect(heard[0].options.map((o) => o.label)).toEqual(["LinkedIn", "Glassdoor", "Company Blog", "Company Employee", "Company Website", "Billboard/Outdoor Ads", "Conference or Meetup"]);
    expect(boxes.some((f) => f.kind === "checkbox" && f.question === "Glassdoor")).toBe(false);
    // A lone agreement stays a lone box.
    expect(boxes.find((f) => f.el.id === "c1")).toMatchObject({ kind: "checkbox" });
  });

  it("gets a card instead of being passed over", async () => {
    const doc = page("ashby-heard-085e2.html");
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf());
    expect([...doc.querySelectorAll("fieldset input[type=checkbox]")].some((b) => b.checked)).toBe(false);
    expect(session.report().need_you.some((n) => /hear about/i.test(n.label))).toBe(true);
  });
});
