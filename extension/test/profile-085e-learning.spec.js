// @vitest-environment happy-dom
// Spec 085 part E: the live run's learning problems, on the page's side.
// - W2: an untouched AI or "please check" fill is never linked as the
//   user's wording; only a sure rules fill is.
// - A box of ticks (languages) is saved as the list of what is ticked, never
//   one string (that string broke every fill on the live run).
// - W6: a catalog field's catch-all answer ("Other") never fills a box.
// - A legal fact or the age noticed on a page always waits for the tap.
// - Only what the user made is learned: never a page's own default ("+1 US"
//   in a phone's country search box, the recorded Rippling page).
// Invented answers only.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { noticeFrom, profileSplit, savesFor } from "../src/autofill/profile/save.js";
import { isCatchAll, valueFor } from "../src/autofill/profile/values.js";
import { createSession } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const box = (over) => ({ field_key: null, layer: null, decision: "fill", wording: "Phone", kind: "text", value: "", kept: false, typed: false, ...over });
const same = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

describe("W2: a guess nobody confirmed is never linked", () => {
  it("an untouched AI fill or \"please check\" fill teaches no link; a sure rules fill does", () => {
    const out = noticeFrom([
      box({ field_key: "exp.skills", layer: "ai", decision: "check", wording: "What experience do you have with a help-desk tool?", kept: true }),
      box({ field_key: "exp.skills", layer: "ai", decision: "fill", wording: "Tools you have used", kept: true }),
      box({ field_key: "address.city", layer: "near", decision: "check", wording: "Town you live in", kept: true }),
      box({ field_key: "contact.phone", layer: "pattern", decision: "fill", wording: "Best number to reach you", kept: true }),
    ]);
    expect(out.kept).toEqual([{ field_key: "contact.phone", wording: "Best number to reach you", layer: "pattern" }]);
  });

  it("a pick in \"Which is this?\" is still the user's own link", () => {
    const out = noticeFrom([box({ field_key: "address.city", layer: "chosen", decision: "ask", chosen: true, wording: "Where would you work from", kept: true })]);
    expect(out.chosen).toEqual([{ field_key: "address.city", wording: "Where would you work from" }]);
  });
});

describe("a box of ticks is saved as a list", () => {
  it("a languages box the user ticked goes as the ticked labels", () => {
    const out = noticeFrom([
      box({ field_key: "exp.languages", layer: "pattern", wording: "Language Skill(s) (Check all that apply)", kind: "checkbox_list", options: ["English", "Spanish", "French"], value: "English, Spanish", picked: ["English", "Spanish"], typed: true }),
    ]);
    expect(out.typed).toEqual([expect.objectContaining({ field_key: "exp.languages", value: ["English", "Spanish"] })]);
    const { entries } = savesFor({ site: "jobs.example", ...out }, { copy: { fields: {}, job_fields: [] }, index: { fields: { "exp.languages": { reuse: "everywhere", type: "languages" } } }, today: "2026-12-17" });
    expect(entries[0]).toMatchObject({ question_key: "field:exp.languages", value: ["English", "Spanish"] });
  });

  it("a new question of ticks goes as a list too, and nothing ticked teaches nothing", () => {
    const out = noticeFrom([
      box({ wording: "Which shifts can you work?", decision: "unknown", kind: "checkbox_list", options: ["Days", "Nights"], value: "Days, Nights", picked: ["Days", "Nights"], typed: true }),
      box({ wording: "Which sites?", decision: "unknown", kind: "checkbox_list", options: ["A", "B"], value: "A", picked: [], typed: true }),
    ]);
    expect(out.unknown).toEqual([expect.objectContaining({ wording: "Which shifts can you work?", value: ["Days", "Nights"] })]);
  });
});

describe("W6: a catch-all answer never fills a catalog field's box", () => {
  const level = { type: "choice", key: "exp.education_level" };
  const list = { kind: "select", question: "Highest level of education", options: ["Select...", "High school", "Bachelor's", "Master's", "Other"] };

  it("\"Other\" kept for the education level leaves the box (a card), the concrete level fills it", () => {
    expect(isCatchAll("Other")).toBe(true);
    expect(isCatchAll("other (please specify)")).toBe(true);
    expect(isCatchAll("Bachelor's")).toBe(false);
    expect(valueFor(level, { value: "Other" }, list)).toBeNull();
    expect(valueFor(level, { value: "None of the above" }, list)).toBeNull();
    expect(valueFor(level, { value: "Bachelor's" }, list)).toEqual(["Bachelor's"]);
  });

  it("a question of the user's own keeps its own answer", () => {
    expect(valueFor({ type: "choice", key: "custom.ab12" }, { value: "N/A" }, { kind: "select", options: ["Yes", "No", "N/A"] })).toEqual(["N/A"]);
  });
});

describe("a legal fact or the age always waits for the tap", () => {
  it("a first sponsorship answer waits; a first city is saved at once", () => {
    const { fresh, changed } = profileSplit({ requires_sponsorship: false, authorized_to_work: true, over_18: true, city: "Harborview" }, { city: "" }, true, same);
    expect(fresh).toEqual({ city: "Harborview" });
    expect(changed).toEqual({ requires_sponsorship: false, authorized_to_work: true, over_18: true });
  });

  it("the same answer as the profile's is nothing new; with no copy everything waits", () => {
    expect(profileSplit({ city: "Harborview" }, { city: "harborview" }, true, same)).toEqual({ fresh: {}, changed: {} });
    expect(profileSplit({ city: "Harborview" }, {}, false, same)).toEqual({ fresh: {}, changed: { city: "Harborview" } });
  });
});

describe("only what the user made is learned (recorded Rippling page)", () => {
  const html = readFileSync(join(here, "fixtures", "rippling-phone-code-085e.html"), "utf8");
  function page() {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const edited = new WeakSet();
    const touched = new WeakMap();
    const session = createSession({
      doc,
      send: vi.fn(async () => ({})),
      visible: () => true,
      userEdited: (el) => edited.has(el),
      userTouchedSince: (el, at) => (touched.get(el) || 0) >= at,
    });
    return { doc, session, edited, touched };
  }

  it("the page's own \"+1 US\" in the country search box is never an answer", () => {
    const { session } = page();
    session.scan();
    expect(session.typedAnswers().filter((a) => /search/i.test(a.question_text || ""))).toEqual([]);
    expect(session.typedProfile({}, {})).toEqual({});
  });

  it("a country the user picked there is still theirs", () => {
    const { doc, session, touched } = page();
    session.scan();
    const code = doc.querySelector("#field-34");
    code.value = "+44 GB";
    touched.set(code, Date.now() + 1000);
    const got = session.typedAnswers().filter((a) => /search/i.test(a.question_text || ""));
    expect(got.map((a) => a.answer)).toEqual(["+44 GB"]);
  });

  it("typed into by the user, it is learned as before", () => {
    const { doc, session, edited } = page();
    session.scan();
    const code = doc.querySelector("#field-34");
    code.value = "+353 IE";
    edited.add(code);
    expect(session.typedAnswers().filter((a) => /search/i.test(a.question_text || "")).map((a) => a.answer)).toEqual(["+353 IE"]);
  });
});
