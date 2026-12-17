// @vitest-environment happy-dom
// Spec 085 part E, round 3: the wrong fills the second live re-run still
// found, each on the structure of the recorded real page
// (test/fixtures/*-085e3.html, every value replaced). Invented applicant only.
//   Clearance  Lyntris (Rippling): "Do you currently hold an active DoD
//              security clearance?" got Yes from a Yes typed on Palantir's
//              "eligible to obtain" question (one meaning read both).
//   Phone      Channable (Recruitee): react-phone-number-input showed
//              Netherlands "+31"; the US number went in after the "+" and the
//              box read it as Argentina ("+54 …"), recorded as "verified".
//   Link       Hugging Face (Workable): "Share 2–3 of your open-source
//              contributions" got only the GitHub profile link (an AI match).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { ownDial, pickerDial } from "../src/autofill/classify/dial.js";
import { readMeaning } from "../src/autofill/classify/meaningLibrary.js";
import { pickCodeNote } from "../src/autofill/classify/precedence.js";
import { asksForSeveral, profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { createResolveClient } from "../src/autofill/profile/resolveClient.js";
import { shownFields } from "../src/autofill/profile/save.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { garbledPhone } from "../src/autofill/widgets.js";
import { isResumeUpload, parseUploader } from "../src/autofill/resolve.js";

const here = dirname(fileURLToPath(import.meta.url));
const page = (name) => new DOMParser().parseFromString(readFileSync(join(here, "fixtures", name), "utf8"), "text/html");
const INDEX = JSON.parse(readFileSync(join(here, "fixtures", "match-index.json"), "utf8")).index;

const EMAIL = "wren@example.com";
const GITHUB = "https://github.com/wren-example";
const PROFILE = {
  first_name: "Wren",
  last_name: "Calloway",
  phone: "(503) 555-0142",
  phone_country: "United States of America (+1)",
  city: "Harborview",
  state: "OR",
  country: "United States",
  github_url: GITHUB,
};
const MATCHER = { mode: "on", index_etag: '"e1"', ai: "on" };
const copyOf = (over = {}) => ({ values: profileValues(PROFILE, EMAIL, new Date("2026-12-17T12:00:00")), answers: [], taught: [], ...over });

/** A fake background answering each question by its words (`server`: text → match). */
function matcherFill(doc, server, { fields = {}, index = INDEX } = {}) {
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
  const send = vi.fn(async (msg) => ({
    ok: true,
    ai: "used",
    matches: msg.questions.map((q) => {
      const key = Object.keys(server).find((t) => String(q.text).replace(/[*✱]/g, "").trim().startsWith(t));
      const m = key ? server[key] : null;
      return { id: q.id, transform: null, runner_up: null, ai: null, answer: null, field_key: null, layer: null, score: 0, decision: "fallback", ...(m || {}) };
    }),
  }));
  const decider = createResolveClient({ send, index, site: "jobs.example", system: "generic" });
  return session.fillKnown(copyOf({ matcher: MATCHER, fields, job_fields: [], needs_confirm: [] }), { decider }).then(() => session);
}
const valOf = (doc, sel) => doc.querySelector(sel).value;

// ---- Clearance ---------------------------------------------------------------

describe("eligible to obtain a clearance is never the clearance held (Lyntris, Palantir)", () => {
  const ELIGIBLE = "Do you believe you are you eligible to obtain and maintain a U.S. national security clearance?";
  const HOLD = "Do you currently hold an active U.S. Department of Defense (DoD) security clearance?";
  const LEVEL = "If yes, what level of U.S. Department of Defense (DoD) security clearance do you hold?";

  it("reads the two questions as two meanings", () => {
    expect(readMeaning(ELIGIBLE, "combobox")?.id).toBe("security_clearance_eligible");
    expect(readMeaning("Are you eligible to obtain a U.S. security clearance?", "radio")?.id).toBe("security_clearance_eligible");
    expect(readMeaning("Are you willing to obtain a security clearance?", "radio")?.id).toBe("security_clearance_eligible");
    expect(readMeaning(HOLD, "combobox")?.id).toBe("security_clearance");
    expect(readMeaning(LEVEL, "combobox")?.id).toBe("security_clearance");
    expect(readMeaning("Do you hold an active security clearance?", "radio")?.id).toBe("security_clearance");
  });

  it("the waiting answer's card shows the page's own question under the field's name", () => {
    const shown = shownFields({
      "auth.clearance_eligible": { label: "Eligible to obtain a security clearance", value: "Yes", question_text: "Are you eligible to obtain a U.S. security clearance?", field_key: "auth.clearance_eligible" },
      "contact.city": { label: "City", value: "Harborview", question_text: "City" },
    });
    expect(shown["auth.clearance_eligible"]).toEqual({ label: "Eligible to obtain a security clearance", value: "Yes", asked: "Are you eligible to obtain a U.S. security clearance?" });
    // The same words as the name: nothing more to show.
    expect(shown["contact.city"]).toEqual({ label: "City", value: "Harborview" });
  });
});

// ---- Phone -------------------------------------------------------------------

describe("react-phone-number-input's own code (Channable's Recruitee)", () => {
  const PHONE = "#input-candidate\\.phone-x3";
  const BUTTON = "button[aria-haspopup]";
  /** The library: a box that always keeps a "+" in front of what it holds. */
  const library = (doc) => {
    const el = doc.querySelector(PHONE);
    el.addEventListener("input", () => {
      if (el.value && !el.value.startsWith("+")) el.value = `+${el.value.replace(/\D/g, "")}`;
    });
    return el;
  };
  const toUS = (doc, value = "+1") => {
    doc.querySelector(BUTTON).setAttribute("aria-label", "Select country calling code: United States");
    doc.querySelector(PHONE).value = value;
  };

  it("reads the code the box and its country button show", () => {
    const doc = page("recruitee-phoneinput-085e3.html");
    const el = doc.querySelector(PHONE);
    expect(ownDial(el)).toBe("31");
    expect(pickerDial(el)).toBe("31");
    // A named country that isn't +1, with nothing in the box: a code is shown that isn't ours.
    el.value = "";
    expect(pickerDial(el)).toBe("");
    toUS(doc, "");
    expect(pickerDial(el)).toBe("1");
    doc.querySelector(BUTTON).setAttribute("aria-label", "Select country calling code: International");
    expect(pickerDial(el)).toBe(null);
  });

  it("with Netherlands +31 shown, the US number never goes in: \"pick +1 first\"", async () => {
    const doc = page("recruitee-phoneinput-085e3.html");
    library(doc);
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf());
    expect(valOf(doc, "#input-candidate\\.name-x1")).toBe("Wren Calloway");
    expect(valOf(doc, PHONE)).toBe("+31");
    expect(session.report().need_you.find((n) => /phone number/i.test(n.label))).toMatchObject({ note: pickCodeNote("1") });
  });

  it("on the matcher's path too", async () => {
    const doc = page("recruitee-phoneinput-085e3.html");
    library(doc);
    const fields = { "contact.phone": { value: "(503) 555-0142", value_text: "(503) 555-0142", source: "you", confirmed: true } };
    await matcherFill(doc, { "Phone number": { field_key: "contact.phone", layer: "user_wording", score: 1, decision: "fill" } }, { fields });
    expect(valOf(doc, PHONE)).toBe("+31");
  });

  it("with +1 shown, the whole number goes in with its code, as the box reads it", async () => {
    const doc = page("recruitee-phoneinput-085e3.html");
    library(doc);
    toUS(doc);
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf());
    expect(valOf(doc, PHONE)).toBe("+1 (503) 555-0142");
  });

  it("a box that read the national digits as another country's code: undone, never \"verified\"", async () => {
    expect(garbledPhone("+50 35 5501 42", "(503) 555-0142")).toBe(true);
    expect(garbledPhone("+1 503 555 0142", "(503) 555-0142")).toBe(false);
    expect(garbledPhone("(503) 555-0142", "(503) 555-0142")).toBe(false);
    expect(garbledPhone("+1 503 555 0142", "+1 503 555 0142")).toBe(false);
    // The button says United States but the box holds nothing yet: the
    // national number is typed, the library puts its "+" before it.
    const doc = page("recruitee-phoneinput-085e3.html");
    library(doc);
    toUS(doc, "");
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf());
    expect(valOf(doc, PHONE)).toBe("");
    expect(session.report().entries.some((e) => /phone number/i.test(e.label) && e.outcome === "verified")).toBe(false);
  });
});

// ---- Link --------------------------------------------------------------------

describe("a profile link never answers a request for several contributions (Hugging Face)", () => {
  const Q = "Share 2–3 of your open-source contributions";
  const AREA = "#QA_9000002";

  it("reads the question as one asking for several things", () => {
    const doc = page("workable-contributions-085e3.html");
    const boxes = collectFields(doc.body, { visible: () => true });
    const area = boxes.find((f) => f.el.id === "QA_9000002");
    expect(asksForSeveral(area.question)).toBe(true);
    expect(profileKeyFor(area)).not.toBe("github_url");
    expect(profileKeyFor(boxes.find((f) => f.el.id === "github"))).toBe("github_url");
    // Plain link questions stay link questions.
    for (const q of ["GitHub", "GitHub profile URL", "Can you share your GitHub profile?", "Portfolio or work samples (link)", "Link to your projects"]) expect(asksForSeveral(q)).toBe(false);
    for (const q of ["Please list 2-3 projects with links", "Link a pull request you authored", "Your best open-source contribution"]) expect(asksForSeveral(q)).toBe(true);
  });

  it("today's path: the GitHub box gets the link, the contributions box is left", async () => {
    const doc = page("workable-contributions-085e3.html");
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf());
    expect(valOf(doc, "#github")).toBe(GITHUB);
    expect(valOf(doc, AREA)).toBe("");
  });

  it("the matcher's path: the AI naming the GitHub field never fills the contributions box", async () => {
    const doc = page("workable-contributions-085e3.html");
    const fields = { "links.github": { value: GITHUB, value_text: GITHUB, source: "you", confirmed: true } };
    await matcherFill(doc, { [Q]: { field_key: "links.github", layer: "ai", score: 0.9, decision: "fill" } }, { fields });
    expect(valOf(doc, AREA)).toBe("");
  });

  // 087 FR-14: an AI match is never written, not even as "please check";
  // it is only offered ("Which is this?"), never the value.
  it("an AI link match on a plain link box is only offered, never written", async () => {
    const doc = new DOMParser().parseFromString(`<form><label for="gh">Where can we see your code?</label><input id="gh" type="text"></form>`, "text/html");
    const [field] = collectFields(doc.body, { visible: () => true });
    const send = vi.fn(async (msg) => ({ ok: true, ai: "used", matches: msg.questions.map((q) => ({ id: q.id, field_key: "links.github", layer: "ai", score: 0.9, decision: "fill", transform: null, runner_up: null, ai: null, answer: null })) }));
    const d = createResolveClient({ send, index: INDEX, site: "jobs.example", system: "generic" });
    d.start([field]);
    await d.wait();
    const fields = { "links.github": { value: GITHUB, value_text: GITHUB, source: "you", confirmed: true } };
    const got = d.decide(field, copyOf({ matcher: MATCHER, fields, job_fields: [], needs_confirm: [] }), () => null);
    expect(got).toMatchObject({ skip: "unsure_match", key: "links.github" });
    expect(got.values).toBeUndefined();
  });
});

// ---- Silent boxes: Ashby's "Autofill from resume" uploader --------------------

describe("Ashby's autofill uploader is never the résumé's box (Notion)", () => {
  it("only the Resume box is the résumé's", () => {
    const doc = page("ashby-autofill-085e3.html");
    const files = collectFields(doc.body, { visible: () => true }).filter((f) => f.kind === "file");
    expect(files).toHaveLength(2);
    const [parser, resume] = files;
    expect(parseUploader(parser)).toBe(true);
    expect(isResumeUpload(parser)).toBe(false);
    expect(parseUploader(resume)).toBe(false);
    expect(isResumeUpload(resume)).toBe(true);
  });

  it("the fill never lists or fills the uploader", async () => {
    const doc = page("ashby-autofill-085e3.html");
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    await session.fillKnown(copyOf());
    expect(session.report().need_you.some((n) => /overview|application|autofill/i.test(n.label))).toBe(false);
  });
});
