// A degree list's choice (spec 050): the résumé's degree in the list's own
// words first ("Bachelor's Degree", "Bachelors"…); else, only when it's
// sure, the ONE choice of the same level ("BS" for "Bachelor of Science").
// Two choices of that level, or none: no pick — the user chooses. Pure.
import { matchOption } from "./answers.js";
import { degreeForms } from "./profileKeys.js";

// Each level's words, on text with dots and apostrophes taken out
// ("B.S." → "bs", "Master's" → "masters"). Certificates aren't a level here:
// "Graduate Certificate" and "Certificate" are too different to guess.
const LEVELS = [
  ["doctorate", (w) => w.some((x) => ["doctorate", "doctoral", "doctor", "phd", "edd", "dphil"].includes(x))],
  ["master", (w) => w.some((x) => ["master", "masters", "ms", "msc", "ma", "mba", "meng", "mfa"].includes(x))],
  ["bachelor", (w) => w.some((x) => ["bachelor", "bachelors", "bs", "bsc", "ba", "beng", "bfa"].includes(x))],
  // "as" is an English word too: an associate's only as the first word ("AS Degree").
  ["associate", (w) => w.some((x) => ["associate", "associates", "aa", "aas"].includes(x)) || w[0] === "as"],
  ["high_school", (w, s) => /\bhigh school\b/.test(s) || w.includes("ged") || w.includes("secondary")],
];

const words = (text) => {
  const s = String(text ?? "")
    .toLowerCase()
    .replace(/[.'’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return { s, w: s ? s.split(" ") : [] };
};

/** A degree's level ("bachelor", "master"…), or null when it names none or more than one. */
export function degreeLevel(text) {
  const { s, w } = words(text);
  if (!w.length) return null;
  const hits = LEVELS.filter(([, test]) => test(w, s)).map(([level]) => level);
  return hits.length === 1 ? hits[0] : null;
}

/**
 * Which of a list's options is this degree: its index, or -1.
 * @param {string} degree the résumé's ("B.S. Computer Science")
 * @param {{label: string}[]} options
 */
export function degreePick(degree, options) {
  if (!options?.length) return -1;
  const forms = degreeForms(degree);
  for (const strict of [true, false]) {
    for (const f of forms) {
      const i = matchOption(f, options, { strict });
      if (i >= 0) return i;
    }
  }
  const want = degreeLevel(degree);
  if (!want) return -1;
  const same = options.map((o, i) => (degreeLevel(o.label) === want ? i : -1)).filter((i) => i >= 0);
  return same.length === 1 ? same[0] : -1;
}
