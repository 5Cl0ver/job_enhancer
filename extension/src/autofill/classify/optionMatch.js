// A kept answer, mapped to THIS page's choices (spec 060). PURE (no DOM):
// unit-tested in test/option-match-060.spec.js and, case by case, in
// test/option-match-strict-060.spec.js.
//
// The user answered a question once ("I am not a protected veteran", chosen
// from that site's list); another site asks it with other choices.
// `mapKeptAnswer` returns the ONE choice here that says the same — or null,
// and the box is the user's ("None of the choices matched your saved
// answer"). A wrong fill is never acceptable and a blank is cheap, so it is
// strict and CLOSED-WORLD: a choice is picked only by one of these, in order.
//
//   Self-identification lists (veteran, disability, gender, race / Hispanic):
//     every choice on the page must be one the mapper can read, whole label,
//     as a known meaning; one it can't read (a qualifier, another language,
//     "Other Pacific Islander") leaves the whole question to the user. Then
//     the one choice with the kept answer's IDENTICAL meaning. No meaning
//     ever implies another ("not a veteran" is not "not a protected
//     veteran"; "has or had a disability" is not "currently has one").
//   Any other list:
//     T1 the same label: case, spacing and punctuation apart — digits and
//        the signs < > ≤ ≥ + - # $ % kept ("> 5 years" is not "< 5 years"),
//        no bracket dropped but the one safe aside "(Not Hispanic or
//        Latino)". Labels only: never an option's hidden value.
//     T2 "prefer not to say": both the answer and the choice decline, whole
//        label, and the page has exactly one such choice.
//     T3 a bare Yes / No: the choice that is "Yes" / "No", bare or followed
//        only by words that restate it ("No, I do not") or the question's
//        own words ("No, I will not require sponsorship"); any other word
//        after it ("Yes, with sponsorship", "No longer…", "…in the future")
//        is another answer, and the list's other Yes / No must read as
//        plainly.
//   No starts-with, no shared-words, no "close enough".
import { isPlaceholderOption } from "./answers.js";

/** How many choices are kept with an answer, and how long each may be. */
export const MAX_OPTIONS = 40;
export const MAX_OPTION_CHARS = 120;

/** A list's choices as kept with an answer: real ones only, bounded. */
export function keptOptions(labels) {
  const out = [];
  for (const l of labels || []) {
    const t = String(l ?? "").replace(/\s+/g, " ").trim();
    if (!t || isPlaceholderOption(t) || out.includes(t.slice(0, MAX_OPTION_CHARS))) continue;
    out.push(t.slice(0, MAX_OPTION_CHARS));
    if (out.length >= MAX_OPTIONS) break;
  }
  return out;
}

// ---- Reading a label ----------------------------------------------------------

// The one bracketed aside that never changes which choice it is.
const SAFE_ASIDE = /\(\s*not hispanic or latino\s*\)/gi;
const fold = (s) =>
  String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’‘`]/g, "");

/** T1's form of a label: its letters, digits and comparison signs; everything else is spacing. */
function exactForm(s) {
  return fold(String(s ?? "").replace(SAFE_ASIDE, " "))
    .replace(/[^\p{L}\p{N}<>≤≥+\-#$%]+/gu, " ")
    .replace(/([<>≤≥#$])\s+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** A label's plain words (for the whole-label patterns): no punctuation at all. */
function words(s) {
  return fold(String(s ?? "").replace(SAFE_ASIDE, " "))
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// A whole label that declines to answer. ("I prefer not to relocate", "No
// answer", "Undeclared" as a major: not one.)
// "…to provide this information" (080 A3: Intel's veteran list said it,
// so the whole list was left unread and the saved answer never matched).
const INFO = "( (this|that|the|such|my) information)?";
const DECLINES = [
  new RegExp(`^(i )?(do not|dont) (wish|want|care) to (answer|say|disclose|self identify|identify|respond|specify|provide|state)${INFO}$`),
  new RegExp(`^(i )?(would )?(prefer|choose|wish|elect) not to (answer|say|disclose|self identify|identify|respond|specify|provide|state)${INFO}$`),
  new RegExp(`^(i )?decline to (answer|say|disclose|self identify|identify|respond|specify|provide|state)${INFO}$`),
  /^(i )?(would )?rather not (answer|say|disclose)$/,
  /^decline$/,
];
// Workday's own decline in its self-identification lists.
// A self-identification list's own decline, naming what it declines (074 A4:
// Ashby's and Lever's "I decline to self-identify for protected veteran
// status"): one choice the mapper couldn't read left the whole list empty.
const SENSITIVE_DECLINES = [
  /^not declared$/,
  /^(i )?(decline|(do not|dont) wish|(would )?prefer not|choose not|elect not) to (self identify|identify|answer|disclose|state)( for| regarding| my)* (a )?(protected )?(veteran|disability|gender|race|ethnicity)( status)?$/,
];

/** Does this whole label (or answer) decline to answer? */
export function isDecline(text, { sensitive = false } = {}) {
  const w = words(text);
  return DECLINES.some((re) => re.test(w)) || (sensitive && SENSITIVE_DECLINES.some((re) => re.test(w)));
}

// ---- T3: a bare Yes / No -----------------------------------------------------

// Words that only restate a Yes or a No ("No, I do not", "Yes, I am").
const RESTATES = new Set(["i", "am", "do", "does", "did", "have", "has", "will", "would", "can", "not", "nt", "dont", "doesnt", "didnt", "wont", "cant", "havent", "a", "the", "it", "so"]);

// Words that never follow a plain Yes or No, whatever the question says.
const NEVER_PLAIN = new Set(["but", "however", "except", "unless", "only"]);
const NEGATIONS = new Set(["not", "nt", "no", "never", "without", "cannot", "dont", "doesnt", "didnt", "wont", "cant", "havent", "hasnt", "isnt", "arent", "wouldnt"]);
// Word endings apart: "requires" is "require", "authorized" is "authorize".
const stem = (w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w).replace(/e$/, "");

/**
 * "yes" / "no" for a label that is a plain Yes or No, else null: bare, or
 * followed only by words that restate it ("No, I do not") — or, with the
 * `question` it answers, by the question's own words ("No, I will not
 * require sponsorship" under "Will you … require sponsorship?"). Any word
 * the question doesn't say ("in the future", "with sponsorship", "Saturdays")
 * makes it another answer; so does a "but", "only", "unless"; a "not" under
 * a Yes; and a No that restates the question without a "not".
 */
export function bareYesNo(text, question = "") {
  const [first, ...tail] = words(text).split(" ");
  if (first !== "yes" && first !== "no") return null;
  if (tail.some((t) => NEVER_PLAIN.has(t))) return null;
  const negations = tail.filter((t) => NEGATIONS.has(t)).length;
  const said = tail.filter((t) => !RESTATES.has(t) && !NEGATIONS.has(t));
  if (said.length) {
    const asked = new Set(words(question).split(" ").filter(Boolean).map(stem));
    if (!said.every((t) => asked.has(stem(t)))) return null;
    // "No, I require sponsorship", "No preference": no "not", so not a plain No.
    if (first === "no" && negations !== 1) return null;
  }
  if (first === "yes" && negations) return null;
  return first;
}

// ---- Self-identification lists: every choice read, whole label -------------------

const OTHERS = [
  ["other", /^other$/],
  ["unknown", /^(unknown|not specified|not applicable|n a|na)$/],
];

const VETERAN = [
  ["veteran_not_protected", /^i identify as a veteran just not a protected veteran$|^(i am a |a )?veteran but (i am )?not (a )?protected( veteran)?$/],
  [
    "protected",
    /^(yes )?(i am |i identify as )?(a )?protected veteran$|^i (identify as|belong to) one or more of the classifications of (a )?protected veterans?( listed (above|below))?$/,
  ],
  ["not_protected", /^(no )?(i am )?not (a )?protected veteran$|^non protected veteran$/],
  ["not_veteran", /^(no )?(i am )?not (a )?(u s )?(military )?veteran$|^non veteran$|^(i have )?never served( in the (u s )?(military|armed forces))?$/],
  ["veteran", /^(yes )?(i am )?(a )?(u s )?(military )?veteran$/],
  ["disabled_veteran", /^disabled veteran$/],
  ["recently_separated", /^recently separated veteran$/],
  ["campaign_badge", /^active duty wartime or campaign badge veteran$/],
  ["service_medal", /^armed forces service medal veteran$/],
  ...OTHERS,
];
// A bare Yes / No says what its question asks — only a plain status question.
const VETERAN_ASKS = [
  [/^are you a protected veteran$/, { yes: "protected", no: "not_protected" }],
  [/^are you a (u s )?(military )?veteran$/, { yes: "veteran", no: "not_veteran" }],
];

// Disability: Yes / No, and whether the list's Yes takes in the past too (the
// CC-305's "…or have had one in the past"). A No on such a list says "never";
// on a plain list it says "not now". The two are never taken for each other.
const DISABILITY = [
  ["yes+past", /^(yes )?i have a disability or (i )?(have )?(previously )?had (one|a disability)( in the past)?$/],
  ["no+past", /^(no )?i (do not|dont) have a disability and (i )?(have not|havent) had one( in the past)?$|^i have never had a disability$/],
  ["yes", /^(yes )?(i have a disability|i am disabled|im disabled|disabled)$/],
  ["no", /^(no )?(i (do not|dont) have a disability|i am not disabled|im not disabled|not disabled|non disabled|no disability)$/],
  ...OTHERS,
];
const DISABILITY_ASKS = [
  [/^do you have a disability$/, { yes: "yes", no: "no" }],
  [/^do you have or have you (ever )?had a disability$/, { yes: "yes+past", no: "no+past" }],
];

const GENDER = [
  ["male", /^(cis(gender)? )?(male|man|m)$/],
  ["female", /^(cis(gender)? )?(female|woman|f)$/],
  ["nonbinary", /^non ?binary$/],
  ...OTHERS,
];

// Race and Hispanic or Latino, one reading (a list may ask both at once).
const ETHNICITY = [
  // (Latino, Latina, Latinx, Latine, "Latino/a": one group, however a site writes it — 091.)
  ["not_hispanic", /^(i am )?(not|non) (hispanic|latin[oaxe]( a)?|hispanic (or )?latin[oaxe]( a)?)$/],
  ["hispanic", /^(i am )?(hispanic|latin[oaxe]( a)?|hispanic (or )?latin[oaxe]( a)?|latin[oaxe]( a)? or hispanic|hispanic latin[oaxe]( a)? or (of )?spanish origin)$/],
  ["white", /^white( or caucasian)?$|^caucasian$/],
  ["black", /^black( or)? african american$|^black$|^african american$/],
  ["asian", /^asian$/],
  ["american_indian", /^american indian( or| and)? alaskan? native$|^native american( or alaskan? native)?$/],
  ["pacific_islander", /^native hawaiian( or| and)?( other)? pacific islander$/],
  ["two_or_more", /^two or more races$|^multiracial$/],
  ...OTHERS,
];
const HISPANIC_ASKS = [[/^are you (of )?hispanic( or latino| latino)?( origin)?$/, { yes: "hispanic", no: "not_hispanic" }]];

const KINDS = {
  veteran: { table: VETERAN, asks: VETERAN_ASKS },
  disability: { table: DISABILITY, asks: DISABILITY_ASKS },
  gender: { table: GENDER, asks: [] },
  race: { table: ETHNICITY, asks: HISPANIC_ASKS },
  hispanic: { table: ETHNICITY, asks: HISPANIC_ASKS },
};

/** Kinds whose lists are read closed-world, by meaning only. */
export const MEANING_KINDS = Object.keys(KINDS);

/**
 * What one label of a self-identification list means, or "" (unreadable).
 * "decline" for a declining one. A bare Yes / No means what its question
 * asks, only for a plain status question.
 */
function meaningOf(kind, label, question) {
  const spec = KINDS[kind];
  if (isDecline(label, { sensitive: true })) return "decline";
  const w = words(label);
  if (!w) return "";
  if (w === "yes" || w === "no") {
    const q = words(question);
    return spec.asks.find(([re]) => re.test(q))?.[1][w] || "";
  }
  return spec.table.find(([, re]) => re.test(w))?.[0] || "";
}

// Disability only: a Yes / No with the list's own scope ("+past" when the
// list's Yes — or its No — takes in the past).
function scoped(kind, meaning, siblings) {
  if (kind !== "disability" || !/^(yes|no)(\+past)?$/.test(meaning)) return meaning;
  const past = meaning.endsWith("+past") || siblings.some((m) => m.endsWith("+past"));
  return `${meaning.replace("+past", "")}${past ? "+past" : ""}`;
}

/**
 * Can this answer be read as an answer of its kind ("I am not a protected
 * veteran": yes; "Army", a branch of service, or a Yes to a question that
 * isn't a plain status question: no)?
 */
export function readsAsKind(kind, answer, question = "") {
  if (!KINDS[kind]) return true;
  return !!meaningOf(kind, answer, question);
}

function mapByMeaning(kind, kept, labels, usable, pageQuestion) {
  const read = usable.map((i) => meaningOf(kind, labels[i], pageQuestion));
  // A kept decline needs no other choice read (085 E: "Decline to Self
  // Identify" and Rippling's "Choose not to disclose" beside "Middle Eastern
  // or North African", a choice the table doesn't know): the list's ONE
  // declining choice, never a guess between two.
  if (isDecline(kept.answer, { sensitive: true })) {
    const declining = usable.filter((_, k) => read[k] === "decline");
    return declining.length === 1 ? declining[0] : -1;
  }
  // One choice the mapper can't read: the whole question is the user's.
  if (read.some((m) => !m)) return -1;
  const mine = meaningOf(kind, kept.answer, kept.question || "");
  if (!mine) return -1;
  const keptSiblings = (kept.options || []).map((o) => meaningOf(kind, o, kept.question || "")).filter(Boolean);
  const want = scoped(kind, mine, keptSiblings);
  const hits = usable.filter((_, k) => scoped(kind, read[k], read) === want);
  if (hits.length) return hits.length === 1 ? hits[0] : -1;
  return notVeteranImplies(kind, want, read, usable);
}

// Someone who is not a veteran is not a protected veteran either (071 A) —
// one way only, never the reverse. A kept "I am not a veteran" answers a list
// that asks only about protected veterans: its ONE "not a protected veteran"
// choice, when the list has no not-a-veteran choice of its own and no choice
// that says the person is a veteran of any kind (on such a list "not a
// protected veteran" may mean "a veteran, just not protected": the user's).
const SAYS_VETERAN = new Set(["veteran", "veteran_not_protected", "disabled_veteran", "recently_separated", "campaign_badge", "service_medal"]);
function notVeteranImplies(kind, want, read, usable) {
  if (kind !== "veteran" || want !== "not_veteran") return -1;
  if (read.some((m) => m === "not_veteran" || SAYS_VETERAN.has(m))) return -1;
  const np = usable.filter((_, k) => read[k] === "not_protected");
  return np.length === 1 ? np[0] : -1;
}

// ---- The mapper ----------------------------------------------------------------

/**
 * The page's choice that says the kept answer, or null.
 * @param {{answer: string, options?: string[], question?: string}} kept
 *   the answer, the list it was chosen from (if kept) and its question
 * @param {{options: Array<{label: string}|string>, question?: string, kind?: string}} page
 *   `kind`: "veteran" | "disability" | "gender" | "race" | "hispanic" for a self-identification list, else ""
 * @returns {{index: number, label: string, tier: "meaning"|"exact"|"decline"|"yes_no"} | null}
 */
export function mapKeptAnswer(kept, page) {
  const answer = String(kept?.answer ?? "").trim();
  // Labels only: an option's hidden value never decides.
  const labels = (page?.options || []).map((o) => (typeof o === "string" ? o : String(o?.label ?? "")));
  if (!answer || !labels.length) return null;
  const usable = labels.map((l, i) => (l.trim() && !isPlaceholderOption(l) ? i : -1)).filter((i) => i >= 0);
  if (!usable.length) return null;
  const hit = (index, tier) => (index >= 0 ? { index, label: labels[index], tier } : null);
  const one = (hits) => (hits.length === 1 ? hits[0] : -1);

  const kind = page?.kind || "";
  if (KINDS[kind]) {
    const closed = mapByMeaning(kind, { ...kept, answer }, labels, usable, page?.question || "");
    // A gender or race list with a choice the mapper can't read (091: "Man",
    // "Non-binary/third gender (…)", "Woman", "I prefer to self-describe"):
    // still the one choice that IS the answer's group, whole label.
    return hit(closed >= 0 || page?.wide === false ? closed : sameGroupChoice(kind, answer, labels), "meaning");
  }

  // T1) The same label.
  const mine = exactForm(answer);
  if (mine) {
    const same = usable.filter((i) => exactForm(labels[i]) === mine);
    if (same.length) return hit(one(same), "exact");
  }
  // T2) Declining, both ways, and the page's only such choice.
  const declining = usable.filter((i) => isDecline(labels[i]));
  if (isDecline(answer)) return hit(one(declining), "decline");
  // T3) A bare Yes / No: the one choice that is it, bare or only restating
  // the question — where the list's other Yes / No reads as plainly too.
  const want = bareYesNo(answer);
  if (!want) return null;
  const said = usable.filter((i) => !declining.includes(i) && /^(yes|no)\b/.test(words(labels[i])));
  const read = said.map((i) => bareYesNo(labels[i], page?.question || ""));
  if (read.some((r) => !r)) return null;
  const other = want === "yes" ? "no" : "yes";
  if (read.filter((r) => r === other).length !== 1) return null;
  return hit(one(said.filter((_, k) => read[k] === want)), "yes_no");
}

/** A gender choice's words for an identity a plain "Male" / "Female" doesn't say. */
export const OTHER_IDENTITY = /\btrans(gender|sexual)?\b|\bnon[- ]?binary\b|\bgender ?(queer|fluid|non[- ]?conforming)\b|\bqueer\b|\bintersex\b|\bagender\b|\btwo[- ]spirit\b|\bthird gender\b/i;

/** Kinds where a choice either IS the group or isn't (no "protected", no "in the past"). */
const GROUP_KINDS = new Set(["gender", "race", "hispanic"]);

/**
 * The ONE choice that says the same group as `answer`, for gender and race /
 * ethnicity lists (091): "Male" is the list's "Man", "Hispanic or Latino" its
 * "Hispanic or Latinx". The list's other choices need not all be read (a long
 * "Non-binary/third gender (…)", "I prefer to self-describe", "Middle
 * Eastern or North African"): a choice either is the answer's group, whole
 * label, or it isn't. But a choice the mapper can't read that says the
 * group's own word ("Male (transgender)" beside "Male", "White (Hispanic or
 * Latino)", "East Asian" beside "Asian") may be the truer one: then -1, the
 * user's. Two that say it, or none: -1. Never a declining choice, never for
 * a declining answer.
 * @param {string} kind "gender" | "race" | "hispanic"
 * @param {string} answer
 * @param {Array<{label: string}|string>} options
 */
export function sameGroupChoice(kind, answer, options) {
  if (!GROUP_KINDS.has(kind) || isDecline(answer, { sensitive: true })) return -1;
  const mine = meaningOf(kind, answer, "");
  if (!mine || mine === "other" || mine === "unknown") return -1;
  const labels = (options || []).map((o) => (typeof o === "string" ? o : String(o?.label ?? "")));
  const read = labels.map((l) => (l.trim() && !isPlaceholderOption(l) ? meaningOf(kind, l, "") : "skip"));
  const hits = read.map((m, i) => (m === mine ? i : -1)).filter((i) => i >= 0);
  if (hits.length !== 1) return -1;
  const stems = new Set(`${words(answer)} ${words(labels[hits[0]])}`.split(" ").filter((w) => w.length >= 3 && !GROUP_STOP.has(w)).map((w) => w.slice(0, 5)));
  const rival = labels.some((l, i) => read[i] === "" && words(l).split(" ").some((w) => w.length >= 3 && stems.has(w.slice(0, 5))));
  return rival ? -1 : hits[0];
}
// ("origin", "race", "ethnicity", "descent": words of the question, not of one group — 091: "Some other race, ethnicity, or origin".)
const GROUP_STOP = new Set(["and", "the", "not", "non", "other", "origin", "origins", "race", "races", "ethnicity", "ethnic", "descent", "heritage", "identity"]);

/** For a list whose choices show only when opened: (choices) → index or -1. */
export function keptPick(kept, page = {}) {
  return (opts) => mapKeptAnswer(kept, { ...page, options: opts })?.index ?? -1;
}

/** Why a box is left when no choice matched, in plain words (the panel shows it). */
export function noMatchNote(answer) {
  const a = String(answer ?? "").replace(/\s+/g, " ").trim();
  return `None of the choices matched your saved answer “${a.length > 80 ? `${a.slice(0, 79)}…` : a}”.`;
}
