// A past job's Location from the user's own answers (071 A). The résumé
// reading gives a job its place only when the résumé says "City, ST"; three
// Workday Location boxes were left "required" while the user's kept answers
// already said where each job was — under questions like "Where were you
// based as Dock Lead at Marrow Bay Freight (Mar 2021 – Jun 2023)?" or
// Workday's own "Work Experience 1 · Location". PURE (no DOM): unit-tested in
// test/fills-stick-071.spec.js. Used by every work-entry filler (Workday's
// rows, any other site's past-job blocks): it only adds a location to a job
// that has none, and only when the answer clearly belongs to that job.
import { isUsersOwn } from "./answers.js";
import { companyCore, sameCompany } from "./formerEmployer.js";

const words = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// A question about where a past job WAS (review of #203): asked in the past
// ("Where were you based as … at …?", "Where did you work as …?", "Where was
// your role at … located?") or "the location of your job / role at …". Never
// a preference, how the user heard of a company, or where they're applying
// ("What is your target work location?", "Where did you hear about Acme?",
// "Which Acme location are you applying to?"), whatever employer it names.
const PAST_WHERE = /\bwhere (were|was|did|had)\b|\b(were|was) (you|it|the (job|role|position)) (based|located)\b|\blocation of (your|the|that) (job|role|position|work)\b/i;
const NOT_PAST_JOB = /\b(hear|heard|learn(ed|t)?|find|found|refer\w*|appl(y|ying|ied)|prefer\w*|desired?|target|want\w*|willing|interested|relocat\w*|commut\w*|future|would|will|next|hope|plan\w*|like to)\b/i;
// Workday's row boxes as kept: "Work Experience 2 · Location".
const ROW_PART = /^\s*work experience\s+(\d{1,2})\s*[·:|\-–]?\s*(location|company|job title)\s*$/i;

/** A kept answer that reads like a place: short, one line, never a Yes / No. */
function placeLike(answer) {
  const a = String(answer ?? "").trim();
  return a.length >= 2 && a.length <= 100 && !/[\r\n]/.test(a) && !/^(yes|no|n\/?a|none|-)$/i.test(a) && /\p{L}/u.test(a);
}

/** Does the text name this company or title as whole words? `after`: right after one of these words ("at Acme"). */
const names = (text, name, after = null) => {
  const n = words(companyCore(name) || name);
  if (n.length < 2) return false;
  const t = ` ${words(text)} `;
  return after ? after.some((w) => t.includes(` ${w} ${n} `)) : t.includes(` ${n} `);
};

/**
 * The jobs' places from Q&A answers that name the job: each answer to a
 * "where" question that names exactly one of the jobs (by its employer, and
 * by its title too when two jobs share the employer). A job with two
 * different such answers is left out.
 */
function fromQuestions(work, answers) {
  const found = new Map(); // job index → Map(place, compared loosely → as kept)
  for (const a of answers) {
    const q = String(a?.question_text || "");
    // The user's own answer only: never one Claude or an AI gave.
    if (!q || !isUsersOwn(a) || ROW_PART.test(q) || !PAST_WHERE.test(q) || NOT_PAST_JOB.test(q) || !placeLike(a.answer)) continue;
    // The employer as the job's place ("… at Acme", "… for Acme"), or named with the job's title too.
    const sure = (w) => w?.company && (names(q, w.company, ["at", "for", "with"]) || (w.title && names(q, w.company) && names(q, w.title)));
    const byEmployer = work.map((w, i) => (sure(w) ? i : -1)).filter((i) => i >= 0);
    // Two jobs at one employer: the question must name the title as well.
    const hits = byEmployer.length > 1 ? byEmployer.filter((i) => work[i].title && names(q, work[i].title)) : byEmployer;
    if (hits.length !== 1) continue;
    const i = hits[0];
    if (!found.has(i)) found.set(i, new Map());
    found.get(i).set(words(a.answer), String(a.answer).trim());
  }
  return new Map([...found].filter(([, places]) => places.size === 1).map(([i, places]) => [i, [...places.values()][0]]));
}

/**
 * The jobs' places from Workday rows the user kept: row N's Location belongs
 * to job N only when every kept row's Company is the job at that place (the
 * same employers in the same order, so the same rows) and row N's Company was
 * kept — a Location with no Company beside it is nobody's for sure.
 */
function fromRows(work, answers) {
  // Each site's rows on their own (review of #203): a Company kept on one
  // site and a Location on another are never one row. Two sites that say
  // different places for one job: nobody's for sure.
  const bySite = new Map();
  for (const a of answers) {
    if (!isUsersOwn(a) || !ROW_PART.test(String(a?.question_text || ""))) continue;
    const key = String(a.question_key || "");
    const site = key.includes("|") ? key.slice(0, key.indexOf("|")) : "";
    if (!bySite.has(site)) bySite.set(site, []);
    bySite.get(site).push(a);
  }
  const out = new Map();
  const clash = new Set();
  for (const group of bySite.values()) {
    for (const [i, place] of rowsOf(work, group)) {
      if (out.has(i) && words(out.get(i)) !== words(place)) clash.add(i);
      out.set(i, place);
    }
  }
  for (const i of clash) out.delete(i);
  return out;
}

/** One site's kept rows → job index → place. */
function rowsOf(work, answers) {
  const rows = new Map(); // row number → {company, "job title", location}
  for (const a of answers) {
    const m = ROW_PART.exec(String(a?.question_text || ""));
    if (!m) continue;
    const n = Number(m[1]);
    if (!rows.has(n)) rows.set(n, {});
    rows.get(n)[m[2].toLowerCase()] = String(a.answer ?? "").trim();
  }
  const out = new Map();
  const companies = [...rows].filter(([, r]) => r.company);
  if (!companies.length) return out;
  if (!companies.every(([n, r]) => work[n - 1]?.company && sameCompany(r.company, work[n - 1].company))) return out;
  for (const [n, r] of rows) {
    const w = work[n - 1];
    if (!w || !r.company || !placeLike(r.location)) continue;
    if (r["job title"] && w.title && words(r["job title"]) !== words(w.title)) continue;
    out.set(n - 1, r.location);
  }
  return out;
}

/**
 * The history with a place for each past job that had none, from the user's
 * own kept answers (`{question_text, answer}`); a job whose place isn't
 * clear stays without one (left for the user, as before). Never changes a
 * job's own location. The same object back when nothing is added.
 * @param {{work?: object[]} | null} history
 * @param {Array<{question_text?: string, answer?: string}>} answers
 */
export function withKeptLocations(history, answers) {
  const work = history?.work;
  if (!Array.isArray(work) || !work.length || !answers?.length || work.every((w) => String(w?.location || "").trim())) return history;
  const byQuestion = fromQuestions(work, answers);
  const byRow = fromRows(work, answers);
  let added = false;
  const out = work.map((w, i) => {
    if (!w || String(w.location || "").trim()) return w;
    const a = byQuestion.get(i);
    const b = byRow.get(i);
    // Two answers that disagree: whose is right? The user's.
    const place = a && b && words(a) !== words(b) ? null : a || b;
    if (!place) return w;
    added = true;
    return { ...w, location: place };
  });
  return added ? { ...history, work: out } : history;
}
