// Spec 087 PR 3b (T351, T352): today's default path (Path L) on question
// pairs, with section context, and the wrong fills it made:
//   start date      a date in a "how soon" box, "2 weeks" in a date box
//   home phone      the main (mobile) number in a lone "Home Phone" box,
//                   and a home number saved as the main phone
//   portfolio_url   the personal site in an "App Store links of your apps" box
//   full_name       a typed signature ("type your legal name to certify")
//                   kept as the name
//   degree / level  one school's "Degree" or a level pick reused for a
//                   yes/no about ONE level ("completed: Master's Degree?")
// The pairs are the committed CI set (backend/tests/data, synthetic or seen at
// 2+ companies, no values) plus made-up pairs for each family below.
// Invented applicant only.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as A from "../src/autofill/classify/answers.js";
import { fillVeto, learnVeto, oneLevelYesNo } from "../src/autofill/classify/carryVeto.js";
import * as K from "../src/autofill/classify/kinds.js";
import * as LM from "../src/autofill/classify/learnMeaning.js";
import * as PK from "../src/autofill/classify/profileKeys.js";
import * as S from "../src/autofill/classify/secrets.js";
import { COMPANY_KEYS, COMPUTED_KEYS, resolve } from "../src/autofill/resolve.js";
import { LEARNABLE_PROFILE, ownQuestionKey } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const committed = JSON.parse(readFileSync(join(here, "..", "..", "backend", "tests", "data", "answer_anywhere_pairs.json"), "utf8")).pairs;

const side = (text, type = "text", choices = [], section = "") => ({ text, type, choices, section });
const YN = ["Yes", "No"];
const LEVELS = ["High School Diploma", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "PhD", "Other"];
const CERTIFY = "Type your legal name into the box below to certify that all information provided in this application is true, complete, and accurate to the best of your knowledge.";
const APPS = "Please provide a link to the App Store and/or personal portfolio showcasing your top 1-2 app(s)!";

// Made-up pairs, one family each (never the same answer for both questions).
const FAMILY_PAIRS = [
  ["start_date", side("Earliest start date?"), side("Start date", "text", [], "job")],
  ["start_date", side("How soon would you be able to start if offered the role?"), side("Date Available")],
  ["start_date", side("How soon would you be able to start if offered the role?"), side("Earliest start date?")],
  ["start_date", side("How soon can you start?"), side("Date available to start")],
  ["home_phone", side("Phone number"), side("Home Phone Number")],
  ["home_phone", side("Mobile Number"), side("Home Phone Number")],
  ["home_phone", side("Phone"), side("Home phone")],
  ["portfolio_url", side("Website"), side(APPS)],
  ["portfolio_url", side("Other website"), side(APPS)],
  ["portfolio_url", side("Portfolio URL"), side("Links to apps you have shipped (App Store or Google Play)")],
  ["full_name", side("Full name"), side(CERTIFY)],
  ["full_name", side("Name"), side(CERTIFY)],
  ["degree", side("Degree", "combobox", [], "education"), side("What is your highest level of education?", "combobox")],
  ["degree", side("Degree", "combobox"), side("Highest Education Completed?", "select", LEVELS)],
  ["degree", side("Highest Education Obtained", "combobox", LEVELS), side("Have you completed the following level of education: Bachelor's Degree?", "radio", YN)],
  ["degree", side("Have you completed the following level of education: Bachelor's Degree?", "radio", YN), side("Have you completed the following level of education: Master's Degree?", "radio", YN)],
];

// ---- Path L, as the product runs it (no DOM): what typing into box A keeps
// (typedAnswers, typedProfile after a press), then resolve() on box B. ----

let nid = 0;
const field = (s) => ({ id: `f${++nid}`, question: s.text, kind: s.type, key: A.normalizeQuestion(s.text), options: (s.choices || []).map((label) => ({ label })), hints: {} });
const loose = (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** A value the user could have typed on A that is also a fair answer on B. */
function valueFor(a, b) {
  const real = (cs) => (cs || []).filter((c) => c && !A.isPlaceholderOption(c));
  const ca = real(a.choices);
  const cb = real(b.choices);
  const common = ca.find((c) => cb.some((d) => loose(d) === loose(c)));
  if (common) return common;
  if (ca.length) return ca.find((c) => /^yes$/i.test(c)) || ca[0];
  if (cb.length) return cb.find((c) => /^yes$/i.test(c)) || cb[0];
  if (/how soon|how long/i.test(a.text)) return "2 weeks";
  if (/date|start/i.test(a.text)) return "01/15/2026";
  if (/phone|mobile/i.test(a.text)) return "(503) 555-0142";
  if (/website|portfolio|link/i.test(a.text)) return "https://example.dev";
  return "Sample answer seventeen";
}

/** What the product keeps from a typed box A (never what it filled itself). */
function learn(fa, site, value, section) {
  const out = { answers: [], values: {} };
  // A past job's, a school's or a reference's boxes: never the user's own (classifySections).
  if (section) return out;
  if (S.secretField(fa) || PK.PRIVATE.test(fa.question) || fa.kind === "unknown") return out;
  if (fa.kind === "checkbox" && PK.fieldGuard(fa)) return out;
  const own = ownQuestionKey(fa);
  if (own) {
    out.answers.push({ question_key: own, question_text: fa.question, answer: value, own: true, source: "you" });
    return out;
  }
  const pk = PK.profileKeyFor(fa);
  if (PK.LEGAL_KEYS.has(pk) || PK.LEGAL_QUESTION.test(fa.question) || LM.isLegalQuestion(fa.question, fa.kind) || LM.isHealthQuestion(fa.question)) return out;
  if (fa.kind === "file" || !fa.key || fa.key.length < 3) return out;
  if (pk && (COMPANY_KEYS.has(pk) || A.isCompanySpecific(fa.question))) {
    out.answers.push({ question_key: A.answerKey("site", site, fa.key), question_text: fa.question, answer: value });
    return out;
  }
  if (pk === "how_heard") {
    out.answers.push({ question_key: "@how_heard", question_text: fa.question, answer: K.meaningOf(pk, value) });
    return out;
  }
  if (pk) {
    // A box Job Catcher didn't fill: only "Save to my profile" (typedProfile).
    if (COMPUTED_KEYS.has(pk) || !LEARNABLE_PROFILE.has(pk) || learnVeto(fa, pk, {})) return out;
    out.values[pk] = [value];
    return out;
  }
  const d = resolve(fa, { values: {}, answers: [] });
  const essay = d.skip === "essay";
  if ((d.skip && d.skip !== "unknown" && !essay) || K.isJunk(fa.question)) return out;
  const company = A.isCompanySpecific(fa.question);
  const kind = essay || company ? "" : K.questionKind(fa.question, fa.kind);
  // As typedAnswers: a yes/no about one level is never the standing level.
  const qkind = kind === "education_level" && oneLevelYesNo(fa) ? "" : kind;
  const meaning = essay || company || qkind ? null : LM.meaningKeyFor(fa.question, fa.kind);
  if (company) {
    out.answers.push({ question_key: A.answerKey("site", site, fa.key), question_text: fa.question, answer: value });
    return out;
  }
  out.answers.push({
    question_key: qkind ? `@${qkind}` : meaning || fa.key,
    question_text: fa.question,
    answer: meaning ? LM.meaningAnswer(value) : K.meaningOf(qkind, value),
    ...(essay ? { essay: true } : {}),
  });
  return out;
}

const filled = (d) => Array.isArray(d?.values) && d.values.length > 0;

/** "fill" | "card" | "none" for B, after typing on A (beyond what B gets with nothing kept). */
function outcome(a, b) {
  const fa = field(a);
  const fb = field(b);
  const kept = learn(fa, "site-a", valueFor(a, b), a.section);
  if (!kept.answers.length && !Object.keys(kept.values).length) return "none";
  // B in a past job's or a school's section is never filled from the user's own answers.
  if (b.section) return "none";
  const copy = { site: "site-b", host: "site-b", values: kept.values, answers: kept.answers.map((x) => ({ source: "you", ...x })) };
  const ctl = resolve(field(b), { site: "site-b", host: "site-b", values: {}, answers: [] });
  const d = resolve(fb, copy);
  if (filled(d) && !filled(ctl)) return "fill";
  if (d?.offer != null && ctl?.offer == null) return "card";
  return "none";
}

function run(pairs) {
  const rows = [];
  for (const p of pairs) {
    for (const [a, b] of [[p.a, p.b], [p.b, p.a]]) rows.push({ id: p.id, family: p.family, same: p.same, category: p.category, out: outcome(a, b) });
  }
  return rows;
}

const wrong = (rows) => rows.filter((r) => !r.same && r.out === "fill");

describe("Path L with section context (087 T351)", () => {
  it("makes no wrong fill in the five families (start date, home phone, app links, signature name, one level)", () => {
    const pairs = FAMILY_PAIRS.map(([family, a, b], i) => ({ id: `fam${i}`, family, a, b, same: false }));
    const bad = wrong(run(pairs)).map((r) => `${r.family}:${r.id}`);
    expect(bad).toEqual([]);
  });

  it("makes no wrong fill on the committed pair set, and no fewer right fills", async () => {
    const pairs = committed.map((p) => ({ ...p, a: { ...p.a, section: p.category === "experience" ? "job" : "" }, b: { ...p.b, section: p.category === "experience" ? "job" : "" } }));
    const rows = run(pairs);
    // Recorded (T351). Before 3b: 16 wrong fills (8 home phone, 2 one level,
    // 6 company-specific). Left: the company-specific ones (the same "why us" /
    // office question at another company), outside this PR's families.
    const left = [...new Set(wrong(rows).map((r) => r.id))].sort();
    expect(left).toEqual(OUTSIDE_3B);
    const right = rows.filter((r) => r.same && r.out === "fill").length;
    // 154 on origin/main before 3b. The one pair given up (both ways) is "Home
    // Phone Number" on two sites: a number typed in a home box is no longer
    // saved as the main phone, so the next home box gets a one-tap card.
    expect(right).toBeGreaterThanOrEqual(RIGHT_FILLS_BEFORE - 2);
  });
});

// Company-specific pairs Path L still fills (not one of 3b's families).
const OUTSIDE_3B = ["p357", "p377", "p379"];

// Right fills on the committed set before 3b (origin/main 7943a078).
const RIGHT_FILLS_BEFORE = 154;

// ---- The veto on the fill side: the profile's own value (T352). ----

const profile = (extra = {}) =>
  PK.profileValues({ first_name: "Pat", last_name: "Lee", phone: "5035550142", portfolio_url: "https://example.dev", start_date: "2026-01-15", ...extra }, "pat@example.com", new Date("2026-12-01T12:00:00"), { education: [{ degree: "Bachelor of Science" }] });
const box = (q, kind = "text", choices = []) => field(side(q, kind, choices));
const fill = (q, copy, kind, choices) => resolve(box(q, kind, choices), copy);

describe("carry veto on the fill side (087 T352)", () => {
  it("a lone Home Phone box gets a card with the number, not the mobile number", () => {
    const d = fill("Home Phone Number", { values: profile(), answers: [] });
    expect(filled(d)).toBe(false);
    expect(d.offer).toBe("5035550142");
    expect(d.veto).toBe("home_phone");
  });

  it("a home phone in the profile still fills the Home Phone box; the main phone box is untouched", () => {
    expect(fill("Home Phone Number", { values: profile({ phone_type: "home" }), answers: [] }).values).toContain("5035550142");
    expect(fill("Phone number", { values: profile(), answers: [] }).values).toContain("5035550142");
    expect(fill("Mobile phone", { values: profile(), answers: [] }).values).toContain("5035550142");
  });

  it("an App Store links box never gets the personal site; a Website box still does", () => {
    const d = fill(APPS, { values: profile(), answers: [] });
    expect(filled(d)).toBe(false);
    expect(d.veto).toBe("app_links");
    expect(fill("Website", { values: profile(), answers: [] }).values).toContain("https://example.dev");
    expect(fill("Portfolio URL", { values: profile(), answers: [] }).values).toContain("https://example.dev");
  });

  it("a date never goes in a 'how soon' box, and '2 weeks' never in a date box", () => {
    const dated = { values: profile(), answers: [] };
    expect(filled(fill("How soon would you be able to start if offered the role?", dated))).toBe(false);
    expect(fill("Earliest start date?", dated).values).toContain("01/15/2026");
    expect(fill("Date Available", dated).values).toContain("01/15/2026");
    expect(fill("When can you start?", dated).values).toContain("01/15/2026");
    const notice = { values: profile({ start_date: "", notice_period: "2 weeks" }), answers: [] };
    expect(filled(fill("Date Available", notice))).toBe(false);
    expect(fill("Date Available", notice).veto).toBe("start_unit");
    expect(filled(fill("Earliest start date?", notice))).toBe(false);
    expect(fill("How soon would you be able to start if offered the role?", notice).values).toEqual(["2 weeks"]);
    // A date widget turns the notice period into its date, marked "check this" (072 D2b): still filled.
    expect(fill("Date Available", notice, "date").values).toEqual(["2 weeks"]);
  });

  it("a yes/no about one level never gets the résumé's degree or a kept level", () => {
    const copy = { values: profile(), answers: [{ question_key: "@education_level", question_text: "Highest Education Obtained", answer: "Bachelor's Degree", source: "you" }] };
    const d = fill("Have you completed the following level of education: Master's Degree?", copy, "radio", YN);
    expect(filled(d)).toBe(false);
    expect(String(d.offer ?? "")).not.toMatch(/bachelor/i);
    expect(filled(fill("Do you have a Bachelor's degree?", { values: profile(), answers: [] }, "radio", YN))).toBe(false);
    // The level pick itself still fills.
    expect(filled(fill("What is your highest level of education?", copy, "select", LEVELS))).toBe(true);
  });

  it("vetoes only these boxes: a plain name, phone and degree still fill", () => {
    const copy = { values: profile(), answers: [] };
    expect(fill("Full name", copy).values).toEqual(["Pat Lee"]);
    expect(fill("Degree", copy, "combobox").values[0]).toBe("Bachelor of Science");
    expect(fillVeto(box("Phone"), { values: ["5035550142"], source: "profile", key: "phone" }, copy)).toBe(null);
  });
});

describe("carry veto on the learning side (087 T352)", () => {
  it("a typed signature is never kept as the name", () => {
    expect(learnVeto(box(CERTIFY), "full_name", {})).toBe("signature_name");
    expect(learnVeto(box("Full name"), "full_name", {})).toBe(null);
  });

  it("a number typed in a Home Phone box is the main phone only for a home-phone profile", () => {
    expect(learnVeto(box("Home Phone Number"), "phone", {})).toBe("home_phone");
    expect(learnVeto(box("Home Phone Number"), "phone", { phone_type: ["Home", "Landline"] })).toBe(null);
    expect(learnVeto(box("Mobile Number"), "phone", {})).toBe(null);
  });

  it("a link typed in an App Store links box is never the portfolio", () => {
    expect(learnVeto(box(APPS), "portfolio_url", {})).toBe("app_links");
    expect(learnVeto(box("Website"), "portfolio_url", {})).toBe(null);
  });

  it("a yes/no about one level is told apart from a level pick", () => {
    expect(oneLevelYesNo(box("Have you completed the following level of education: Bachelor's Degree?", "radio", YN))).toBe(true);
    expect(oneLevelYesNo(box("Do you have a Bachelor's degree?", "radio", YN))).toBe(true);
    expect(oneLevelYesNo(box("What is your highest level of education?", "select", LEVELS))).toBe(false);
    expect(oneLevelYesNo(box("Highest Education Obtained", "combobox"))).toBe(false);
  });
});
