// A degree list's choice (spec 050). Only a sure pick, never a near one:
//   1. a choice that IS the résumé's degree, or one of its usual wordings
//      ("Bachelor's Degree", "Bachelors"…), exactly;
//   2. else, by what the degree is — its level (bachelor, master…) and its
//      kind (Science, Arts, Business…): the ONE choice that is exactly that
//      ("BS" for "Bachelor of Science in Computer Science"), or, when the list
//      has a single choice of that level and it names no kind, that one
//      ("Bachelor's Degree" for "B.S.").
// Anything else — two that could be it, a kind that differs (Arts for a
// Science), a choice naming a major ("BS in Nursing") — is no pick: the user
// chooses. Pure.
import { matchOption } from "./answers.js";
import { degreeForms } from "./profileKeys.js";

// Abbreviations, on text with dots and apostrophes taken out ("B.S." → "bs").
const ABBR = {
  bs: ["bachelor", "science"],
  bsc: ["bachelor", "science"],
  ba: ["bachelor", "arts"],
  bba: ["bachelor", "business"],
  beng: ["bachelor", "engineering"],
  bfa: ["bachelor", "fine arts"],
  ms: ["master", "science"],
  msc: ["master", "science"],
  ma: ["master", "arts"],
  mba: ["master", "business"],
  meng: ["master", "engineering"],
  mfa: ["master", "fine arts"],
  as: ["associate", "science"],
  aa: ["associate", "arts"],
  aas: ["associate", "applied science"],
  phd: ["doctorate", null],
  edd: ["doctorate", "education"],
  dphil: ["doctorate", null],
  // Professional doctorates (089: "Medical Doctor" was taken for a Bachelor of Science).
  md: ["doctorate", "medicine"],
  jd: ["doctorate", "law"],
  dds: ["doctorate", "dentistry"],
  dmd: ["doctorate", "dentistry"],
  pharmd: ["doctorate", "pharmacy"],
  // A GED is its own kind: a diploma never picks it, nor it a diploma.
  ged: ["high_school", "ged"],
};
// English words too: an abbreviation only as the first word ("AS Degree", "MA").
const FIRST_ONLY = new Set(["as", "ma"]);

// The words a choice may have and still be only a level and a kind.
const DEGREE_WORDS = new Set([
  ...Object.keys(ABBR),
  "bachelor", "bachelors", "baccalaureate", "master", "masters", "associate", "associates",
  "doctorate", "doctoral", "doctor", "degree", "of", "s", "the", "or", "equivalent",
  "high", "school", "diploma", "secondary", "science", "sciences", "arts", "applied", "fine",
  "business", "administration", "engineering", "education", "philosophy", "medical", "juris",
  // 091 FR-802: "College - Associates", "University - Bachelors" (BambooHR).
  "college", "university",
]);

// The kind after "of" ("Bachelor of Science", "Master of Business Administration").
const KINDS = [
  [/^applied sciences?\b/, "applied science"],
  [/^fine arts\b/, "fine arts"],
  [/^sciences?\b/, "science"],
  [/^arts\b/, "arts"],
  [/^business\b/, "business"],
  [/^engineering\b/, "engineering"],
  [/^education\b/, "education"],
  [/^philosophy\b/, null], // Doctor of Philosophy: a PhD, no kind
];

function words(text) {
  const s = String(text ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[.'’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return { s, w: s ? s.split(" ") : [] };
}

/**
 * What a degree's text says it is: {level, kind, clean} — `level` null when
 * it names none or two; `kind` null when it names none; `clean` when every
 * word is a degree word (no major, no job title).
 */
export function parseDegree(text) {
  const { s, w } = words(text);
  const levels = new Set();
  let kind = null;
  // Every kind it names ("Bachelor's Degree (BA/BS)": arts and science, 074 A7 review).
  const kinds = new Set();
  const setKind = (k) => {
    if (k) kinds.add(k);
    if (k && !kind) kind = k;
  };
  w.forEach((x, i) => {
    const abbr = ABBR[x];
    // ("AS" / "MA" after another of the same level too: "(AA/AS)", "(MS/MA)".)
    if (abbr && (!FIRST_ONLY.has(x) || i === 0 || ABBR[w[i - 1]]?.[0] === abbr[0])) {
      levels.add(abbr[0]);
      setKind(abbr[1]);
    }
  });
  // The words, each only where it names a degree: "Master Electrician" isn't
  // one, "Master of Science", "Masters", "Master's Degree" are.
  const named = (i) => ["of", "degree", "s"].includes(w[i + 1]) || w.length === 1 || w.includes("degree");
  w.forEach((x, i) => {
    let level = null;
    if (x === "bachelors" || x === "baccalaureate" || (x === "bachelor" && named(i))) level = "bachelor";
    else if (x === "masters" || (x === "master" && named(i))) level = "master";
    else if (x === "associates" || (x === "associate" && named(i))) level = "associate";
    else if (x === "doctorate" || x === "doctoral" || (x === "doctor" && (w[i + 1] === "of" || w[i - 1] === "medical" || w[i - 1] === "juris"))) level = "doctorate";
    if (!level) return;
    levels.add(level);
    if (w[i + 1] === "of") {
      const rest = w.slice(i + 2).join(" ");
      const hit = KINDS.find(([re]) => re.test(rest));
      setKind(hit ? hit[1] : w[i + 2] || null);
    }
  });
  const highSchool = /\bhigh school\b/.test(s) || /^secondary\b/.test(s);
  if (highSchool) levels.add("high_school");
  // "High School Diploma/GED", "High School / GED": either one, so no kind of its own.
  const either = highSchool && kinds.has("ged");
  if (either) {
    kinds.delete("ged");
    kind = null;
  }
  return {
    level: levels.size === 1 ? [...levels][0] : null,
    kind,
    kinds,
    either,
    clean: w.length > 0 && w.every((x) => DEGREE_WORDS.has(x)),
  };
}

/** A degree's level ("bachelor", "master"…), or null when it names none or more than one. */
export function degreeLevel(text) {
  return parseDegree(text).level;
}

/**
 * Which of a list's options is this degree: its index, or -1 (the user picks).
 * @param {string} degree the résumé's ("B.S. Computer Science")
 * @param {{label: string}[]} options
 */
export function degreePick(degree, options) {
  if (!options?.length) return -1;
  // 1. Exactly the résumé's words; its usual wordings only when it IS a
  // degree ("Associate Engineer" is a job, never "Associate's Degree").
  const want = parseDegree(degree);
  // A GED is never a diploma's wordings (074 A7: "GED" took "High School Diploma").
  const ged = want.kind === "ged";
  const forms = (want.level ? degreeForms(degree) : [String(degree ?? "").trim()]).filter((f) => !ged || !/diploma|high school/i.test(f));
  for (const f of forms) {
    const i = matchOption(f, options, { strict: true });
    if (i >= 0) return i;
  }
  // 2. By level and kind, only when sure.
  if (!want.level) return -1;
  const same = options.map((o, i) => ({ i, d: parseDegree(o.label) })).filter((x) => x.d.level === want.level);
  // A choice naming several kinds of its level ("Bachelor's Degree (BA/BS)")
  // covers each of them — never one it doesn't name ("AA/AS" is no A.A.S.).
  const exact = same.filter((x) => x.d.clean && want.kind && x.d.kinds.has(want.kind));
  if (exact.length === 1) return exact[0].i;
  // The level's one choice naming no kind — or, for a degree naming none
  // either ("Bachelor's"), one naming several.
  // (A GED only where the choice names one too: "High School Diploma/GED".)
  const open = (d) => (ged ? d.either : d.kinds.size === 0 || (!want.kind && d.kinds.size > 1));
  if (!exact.length && same.length === 1 && same[0].d.clean && open(same[0].d)) return same[0].i;
  return -1;
}
