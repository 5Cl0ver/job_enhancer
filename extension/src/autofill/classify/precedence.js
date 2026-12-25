// Whose answer goes in a box, and when nothing goes in (spec 053). PURE (no
// DOM): unit-tested in test/precedence-053.spec.js, against real application
// pages (test/real/) there too, and in real Chromium in
// e2e/fill-answers-053.spec.js.
//
// The rule, in order:
//   1. The profile's facts (name, address, work authorization…).
//   2. This job's own facts (where it was found, its pay).
//   3. Learned answers (what the user typed before) — only where the profile
//      has nothing, and never over a profile fact.
//   4. Nothing: the box is left for the user, with a short reason.
// Money, legal / work eligibility, self-ID and signatures are never guessed:
// only a profile fact that clearly fits goes in, otherwise the user answers.
//
// Every way a box gets filled ends in `gate()` (resolve.js for the usual
// fill, session.js for taught boxes), so no path skips these checks.
import { isPlaceholderOption, yesNo } from "./answers.js";
import { countriesIn, otherCountry } from "./choiceSafety.js";
import { jobCountry, readJobPlace } from "./jobPlace.js";
import { cleanQuestion } from "./question.js";
import { askedCurrency, askedUnit, payAmount, payDecision } from "./pay.js";
import { ownDial, pickerDial } from "./dial.js";
import { HEARD_ABOUT, LEGAL_KEYS, LEGAL_QUESTION, isPhoneExtension, signatureNamed } from "./profileKeys.js";

// ---- Money ------------------------------------------------------------------

// A box that asks for an amount of pay ("Desired salary", "Your current
// Compensation", "What salary range are you seeking?", "Please enter the
// amount ($)"). A Yes/No list about pay ("Are you aware of the range…?")
// isn't one: it asks for no amount.
const MONEY =
  /\b(salary|salaries|compensation|wages?|pay ?rate|rate of pay|base pay|hourly rate|pay (expectations?|requirements?|range)|(desired|expected|minimum|current|target) (pay|rate)|ote)\b|\bamount\s*\(\s*\$\s*\)|\(\s*\$\s*\)\s*$/i;

/** Is this a box that asks for an amount of pay? */
export function isMoneyBox(field) {
  if (!MONEY.test(String(field?.question || ""))) return false;
  if (field.kind === "checkbox" || field.kind === "checkbox_list" || field.kind === "file") return false;
  const labels = (field.options || []).map((o) => String(o?.label ?? "")).filter((l) => l.trim() && !isPlaceholderOption(l));
  // A Yes / No question about pay: every choice says yes or no.
  if (labels.length && labels.every((l) => yesNo(l))) return false;
  return true;
}

const MONEY_NOTE = "About pay: only you can answer it.";

// ---- Work authorization with more than one Yes ------------------------------

// "Yes, without requiring employer sponsorship (U.S. Citizen/Permanent
// Resident)" vs "Yes, based on a visa or temporary status" (Workday).
// ("Yes, no restriction." beside "Yes, but I will need sponsorship in the future.", 091.)
const NO_SPONSOR = /\bno restrictions?\b|\bwithout (?:any )?restrictions?\b|\bunrestricted\b|\bwithout\b[^.;]{0,60}\bsponsor|\b(do|does|will|would)(?: not|n['’]t) (require|need)\b[^.;]{0,40}\bsponsor|\bno sponsorship\b|\bcitizen\b|\bpermanent resident\b|\bgreen card\b|\blawful permanent\b/i;
// Phrases that say NO sponsorship is needed: taken out before looking for a
// temporary status ("will not require sponsorship" is no visa).
const NO_SPONSOR_PHRASE = /\bwithout\b[^.;]{0,60}\bsponsor\w*|\b(do|does|will|would)(?: not|n['’]t) (require|need)\w*\b[^.;]{0,40}\bsponsor\w*|\bno sponsorship\b/gi;
const TEMP_STATUS = /\bvisa\b|\btemporary\b|\bwill (require|need)\b|\b(require|requires|need|needs) (employer )?sponsor/i;
// Visa names: case kept, so "opt in", "TN" the state ("Nashville, TN"), "stem" never count.
const VISA_NAMES = /\b(OPT|CPT|EAD|H-?1B|STEM OPT|TN visa|TN status)\b/;

/**
 * The one choice that says the profile's legal answer, or -1 (spec 053).
 * A plain list: its single yes or no. Two choices that both mean Yes to "Are
 * you authorized to work…?": the one that says without sponsorship (a
 * citizen, a permanent resident) — only when the profile says no sponsorship
 * is needed, and only when exactly one choice says so. Anything else: -1,
 * the user's to pick.
 * @param {string} key "authorized_to_work" | "requires_sponsorship" | "no_sponsorship_needed"
 * @param {Record<string, string[]>} values the profile's values
 * @param {Array<{label: string}>} options
 */
export function legalPick(key, values, options) {
  const want = yesNo((values?.[key] || [])[0]);
  if (!want) return -1;
  const all = (options || []).map((o, i) => ({ i, label: String(o?.label ?? "") })).filter((o) => o.label.trim() && !isPlaceholderOption(o.label));
  const same = all.filter((o) => yesNo(o.label) === want);
  if (same.length === 1) return same[0].i;
  if (same.length < 2) return -1;
  // Two Yes answers to "authorized to work?": the one without sponsorship.
  const noSponsorNeeded = yesNo((values?.requires_sponsorship || [])[0]) === "no";
  if (key !== "authorized_to_work" || want !== "yes" || !noSponsorNeeded) return -1;
  const free = same.filter((o) => {
    if (!NO_SPONSOR.test(o.label)) return false;
    const rest = o.label.replace(NO_SPONSOR_PHRASE, " ");
    return !TEMP_STATUS.test(rest) && !VISA_NAMES.test(rest);
  });
  return free.length === 1 ? free[0].i : -1;
}

// ---- Sponsorship follow-ups ---------------------------------------------------

// "What is your current immigration status?", "If applicable, when does your
// current U.S. immigration status max-out?", "What type of visa…?": asked of
// people on a visa. For someone authorized without sponsorship: Not Applicable
// — only when the list has no answer that says their status.
const FOLLOW_UP =
  /\bimmigration status\b|\b(type|kind|category) of (work )?visa\b|\bvisa (type|status|category|expir\w*|end date)\b|\bcurrent (visa|work permit)\b|\bstatus (max(es)?[- ]?out|expir\w*)\b|\bmax[- ]?out\b/i;
// A visa's name before "ends", "expires", "status": case kept ("Opt in to SMS
// status updates?" and "Nashville, TN" never count).
const VISA_FOLLOW_UP = /\b(OPT|CPT|STEM OPT|H-?1B|EAD|TN)\b[^?]{0,40}\b(expir\w*|end|ends|date|status)\b/;
// Every follow-up names a visa, immigration or work authorization (a visa's
// own name counts only as written: "OPT", never "opt").
const IMMIGRATION_WORD = /\bvisas?\b|\bimmigration\b|\bwork (authori[sz]ation|permit)\b/i;
const VISA_NAME = /\b(OPT|CPT|H-?1B|EAD)\b/;
const NOT_APPLICABLE = /^\s*(n\s*\/\s*a|not applicable|does not apply|none of the above,? not applicable)\b/i;
// A choice that IS someone's status (a citizen, a permanent resident…): then
// "Not Applicable" isn't the user's answer — they pick their status.
const STATUS_CHOICE = /\bcitizen\b|\bpermanent resident\b|\bgreen card\b|\blawful permanent\b|\bno sponsorship\b|\bwithout\b[^.;]{0,60}\bsponsor|\bnot (require|need)\b[^.;]{0,40}\bsponsor|\bauthori[sz]ed to work\b/i;

/** Is this a follow-up asked only of people who need sponsorship or hold a visa? */
export function isSponsorshipFollowUp(question) {
  const q = String(question || "");
  if (!IMMIGRATION_WORD.test(q) && !VISA_NAME.test(q)) return false;
  // Never the authorization or sponsorship question itself ("…require
  // sponsorship for employment visa status (e.g., H-1B visa status)?").
  return (FOLLOW_UP.test(q) || VISA_FOLLOW_UP.test(q)) && !LEGAL_QUESTION.test(q);
}

/**
 * The one "Not Applicable" choice, or -1. Never when another choice says a
 * status the user may hold ("U.S. Citizen", "Permanent Resident"): that list
 * asks for their status, and it's theirs to pick.
 */
export function notApplicablePick(options) {
  const labels = (options || []).map((o) => String(o?.label ?? ""));
  if (labels.some((l) => !NOT_APPLICABLE.test(l) && STATUS_CHOICE.test(l))) return -1;
  const hits = labels.map((l, i) => (NOT_APPLICABLE.test(l) ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

/** The profile says: authorized to work, no sponsorship needed. */
export function authorizedNoSponsor(values) {
  return yesNo((values?.authorized_to_work || [])[0]) === "yes" && yesNo((values?.requires_sponsorship || [])[0]) === "no";
}

const FOLLOW_UP_BOXES = new Set(["select", "radio", "buttons", "combobox"]);

/**
 * A sponsorship follow-up (spec 053): "Not Applicable" when the profile says
 * authorized with no sponsorship and the list has exactly one such choice;
 * a list drawn only when opened gets a chooser that picks it once shown.
 * Null: not a follow-up, or not this profile's to answer (left as usual).
 */
export function followUpAnswer(field, values) {
  if (!FOLLOW_UP_BOXES.has(field.kind) || !isSponsorshipFollowUp(field.question) || !authorizedNoSponsor(values)) return null;
  const options = (field.options || []).filter((o) => o?.label);
  if (!options.length) return { values: ["Not Applicable", "N/A"], source: "profile", key: "sponsorship_follow_up", pick: notApplicablePick };
  const i = notApplicablePick(options);
  return i >= 0 ? { values: [options[i].label], source: "profile", key: "sponsorship_follow_up" } : null;
}

// ---- Where the job was found ("How did you hear about us?") ------------------

const BOARDS = [
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)indeed\.com$/, "Indeed"],
  [/(^|\.)ziprecruiter\.com$/, "ZipRecruiter"],
  [/(^|\.)glassdoor\.com$/, "Glassdoor"],
  [/(^|\.)monster\.com$/, "Monster"],
  [/(^|\.)dice\.com$/, "Dice"],
  [/(^|\.)simplyhired\.com$/, "SimplyHired"],
  [/(^|\.)wellfound\.com$/, "Wellfound"],
  [/(^|\.)builtin\.com$/, "Built In"],
  [/(^|\.)handshake\.com$|(^|\.)joinhandshake\.com$/, "Handshake"],
];

/**
 * The job board a saved job was found on, from its link ("Indeed" for an
 * indeed.com listing), or "" when its link is the company's own page: then
 * nobody knows where it was found, and "How did you hear about us?" is the user's.
 */
export function foundOn(url) {
  let host = "";
  try {
    host = new URL(String(url || "")).hostname.toLowerCase();
  } catch {
    return "";
  }
  return BOARDS.find(([re]) => re.test(host))?.[1] || "";
}

/**
 * 091 FR-1005: are the 0.99.0 carry cards and fills on for this fill? Admin's
 * "carry_091" switch, sent in the autofill bundle; on unless it says off.
 * Off: the résumé-years, relocate and how-heard cards, the same-group self-ID
 * pick, the phone's country picked for the user and the answer-once-only
 * route all stand down. The guards that only withhold a fill stay on.
 */
export const carryOn = (copy) => copy?.carry091 !== false;

export const HEARD_NOTE = "Where you found this job isn't known here: yours to pick.";

// ---- Names and signatures ------------------------------------------------------

/** The legal name's keys: only ever the profile's own words. */
export const NAME_KEYS = new Set(["first_name", "last_name", "full_name", "middle_name"]);

const SIGNATURE = /\bsignature\b|\bsign (here|your name|below)\b|\b(type|enter) your (full )?(legal )?name\b[^?]{0,40}\b(sign|signature|agree)|\belectronic(ally)? sign/i;

/**
 * A box where the name is a signature ("Signature", "Type your name to
 * sign"), by its words or by its own name or id (085 E W3: JazzHR's "Name"
 * named resumator-eeoc_disability_signature-value).
 */
export function isSignatureBox(field) {
  return field?.kind === "text" && (SIGNATURE.test(String(field.question || "")) || signatureNamed(field));
}

export const SIGNATURE_NOTE = "A signature: only you sign.";

// ---- A phone box with a country-code picker (085 E W5) ---------------------------

/** The profile's own calling code ("1"), from its phone-country answers, or "". */
export function homeDial(values) {
  const list = (values?.phone_country || []).map((v) => String(v ?? ""));
  for (const v of list) {
    const m = /\+\s*(\d{1,3})\b/.exec(v);
    if (m) return m[1];
  }
  return list.some((v) => /^\s*(united states|usa?)\b/i.test(v)) ? "1" : "";
}

/** The number without the profile's own code in front ("+1 503 555 0142" → "503 555 0142"). */
function nationalOf(value, code) {
  const s = String(value ?? "").trim();
  const m = new RegExp(`^\\+\\s?${code}(?=[\\s.(-])[\\s.-]*`).exec(s);
  if (m) return s.slice(m[0].length);
  const digits = s.replace(/\D/g, "");
  if (s.startsWith("+") && code === "1" && digits.length === 11 && digits.startsWith("1")) return digits.slice(1);
  return s;
}

/** Why a phone box with another code shown is left. */
/** The code a phone box's own picker shows now (classify/dial.js), or null (none, or no page). */
function livePickerDial(field) {
  try {
    return pickerDial(field?.el);
  } catch {
    return null;
  }
}

/** The code a phone box holds in front of its own value now (classify/dial.js), or null. */
function liveOwnDial(field) {
  try {
    return field?.el?.closest?.(".iti") ? null : ownDial(field?.el);
  } catch {
    return null;
  }
}

export const pickCodeNote = (home) =>
  home ? `This phone box shows another country's code. Pick +${home} in its list first, then fill again.` : "Pick your phone's country code in its list first, then fill again.";

// ---- The gate ---------------------------------------------------------------------

export const NOT_YES_NO = "Its choices aren't a plain Yes or No: yours to pick.";
export const OTHER_COUNTRY = "It asks about a country other than your profile's.";
const CHOICE_KINDS = new Set(["radio", "select", "combobox", "buttons"]);

/**
 * The last look before an answer goes in, for every fill path (spec 052, 053).
 * `d`: the decision (resolve.js's or a taught box's). Returns `d`, a changed
 * decision, or a skip with a note.
 * - Money: only the profile's yearly pay, only where it surely fits this job
 *   (pay.js). A remembered or taught amount is offered, never filled.
 * - Work authorization / sponsorship: only the one choice that says the
 *   profile's answer (legalPick); a list drawn when opened gets a chooser.
 * - Names: only the profile's own words; a remembered or taught name never.
 * - A signature: the user's.
 * @param {object} field
 * @param {{values?: Record<string, string[]>, pay?: object|null}} copy
 * @param {object} d
 */
export function gate(field, copy, d) {
  if (!d || d.skip) return d;
  const values = copy.values || {};
  const offer = typeof d.values?.[0] === "string" ? { offer: d.values[0] } : {};
  // A link never goes into a list of choices (a taught box too).
  const typed = field.kind === "combobox" && field.el?.tagName === "INPUT";
  if (/_url$/.test(d.key || "") && ((CHOICE_KINDS.has(field.kind) && !typed) || field.kind === "checkbox")) return { skip: "unknown", key: d.key };
  // A signature: never typed for the user (an agreement in all but name).
  if (isSignatureBox(field)) return { skip: "consent", key: d.key, note: SIGNATURE_NOTE };
  // A phone box with intl-tel-input's code picker (085 E W5): the national
  // number only while the picker shows the profile's own code; another code
  // ("+46") or one it can't read is the user's to pick first.
  // A separate code picker beside it (085-E round 2, bunq's Recruitee
  // "Country code: Netherlands +31"), read as it is NOW: the same rule.
  const dial = d.key === "phone" ? (typeof field.hints?.itiDial === "string" ? field.hints.itiDial : livePickerDial(field)) : null;
  if (typeof dial === "string") {
    const home = homeDial(values);
    if (!home || dial !== home) return { skip: "unknown", key: "phone", note: pickCodeNote(home) };
    // A box that holds its code in front of the number ("+1", react-phone-
    // number-input's international box, 085-E round 3): the whole number,
    // "+1 503 555 0142", so the box never reads the national digits as
    // another country's ("+54…").
    const intl = !field.hints?.itiDial && liveOwnDial(field) != null;
    return { ...d, values: (d.values || []).map((v) => (intl ? `+${home} ${nationalOf(v, home)}` : nationalOf(v, home))) };
  }
  // A phone extension (spec 054): only the profile's own, and the profile
  // keeps none, so a remembered or taught one ("1234") never goes in.
  if (isPhoneExtension(field) && d.source !== "profile") return { skip: "unknown", quiet: !field.hints?.required };
  // "How did you hear about us?" (spec 054, 057): only resolve.js's answer —
  // where this job was found (a fact about this job), else the profile's own
  // answer as "check this". A saved or taught answer is another job's: never
  // filled or offered.
  if ((d.key === "how_heard" || HEARD_ABOUT.test(String(field.question || ""))) && !(d.heard && d.source === "profile")) {
    return { skip: "unknown", key: "how_heard", note: HEARD_NOTE };
  }
  // Money.
  if (d.key === "desired_salary" || d.key === "salary_period" || isMoneyBox(field)) {
    // The profile's pay, whatever was remembered for this box: a learned
    // amount never wins over it (precedence 1 over 3).
    const mine = (values.desired_salary || [])[0];
    if (d.key === "desired_salary" && (d.source === "profile" || mine)) {
      const want = d.source === "profile" ? d.values[0] : mine;
      const p = payDecision(want, copy.pay, field.question);
      // (Offered: the user's own answer here, else the profile's.)
      return p.fill ? { values: [String(want)], source: "profile", key: d.key } : { skip: "pay_range", key: d.key, note: p.note, ...(payOfferFits(field, copy, d) ? { offer: String(d.values[0]) } : {}) };
    }
    if (d.source === "profile" && d.key === "salary_period") {
      const p = payDecision((values.desired_salary || [])[0], copy.pay, "");
      return p.fill ? d : { skip: "pay_range", key: d.key, note: p.note };
    }
    return { skip: "pay_range", ...(d.key ? { key: d.key } : {}), note: MONEY_NOTE, ...(payOfferFits(field, copy, d) ? offer : {}) };
  }
  // "If you answered no to the above question, are you open to relocating?"
  // (091): its answer hangs on another box's, so the profile's is offered on
  // a card, never written.
  if (d.key === "willing_to_relocate" && DEPENDS_ON_ANOTHER.test(cleanQuestion(field.question))) return { skip: "unknown", key: d.key, note: DEPENDS_NOTE, ...offer };
  // Work authorization and sponsorship.
  if (LEGAL_KEYS.has(d.key)) {
    if (otherCountry(field.question, (values.country || [])[0])) return { skip: "unknown", key: d.key, note: OTHER_COUNTRY };
    if (!countrySure(field, values, d)) return { skip: "unknown", key: d.key, note: OTHER_COUNTRY };
    // 091: a question that names no country, on a job the page puts in
    // another one (Stockholm, Munich, Athens): the profile's answer is about
    // its own country, so it is never written. Where the page only hints at
    // another country (its address, its language, two places named): offered
    // on a card, the user's to tap. A page that says nothing: as before.
    const elsewhere = jobElsewhere(field, values, copy);
    if (elsewhere === "other") return { skip: "unknown", key: d.key, note: JOB_ELSEWHERE };
    if (elsewhere === "maybe") return { skip: "unknown", key: d.key, note: JOB_MAYBE_ELSEWHERE, ...offer };
    // The page's own rule for this answer ("If you are on OPT or will need
    // H-1B sponsorship in the future, select No.", in the question, a note,
    // brackets or the box's help line): for someone who needs sponsorship,
    // No; for someone who doesn't, the profile's answer; not known: the user's.
    let legal = profileLegal(values, d);
    if (AUTH_KEYS.has(d.key) && noIfSponsorship(field)) {
      const needs = yesNo((values.requires_sponsorship || [])[0]);
      if (needs === "yes") {
        d = { ...d, values: ["No"] };
        legal = { ...values, [d.key]: ["No"] };
      } else if (needs !== "no") return { skip: "unknown", key: d.key, note: RULE_NOTE };
    }
    if (CHOICE_KINDS.has(field.kind)) {
      const options = field.options || [];
      // A list drawn only when opened: picked by meaning once it shows.
      if (!options.length) return field.kind === "combobox" ? { ...d, pick: (opts) => legalPick(d.key, legal, opts) } : d;
      const i = legalPick(d.key, legal, options);
      if (i < 0) return { skip: "unknown", key: d.key, note: NOT_YES_NO, ...offer };
      return { ...d, values: [options[i].label] };
    }
  }
  // The legal name: the profile's own words only.
  if (NAME_KEYS.has(d.key) && d.source !== "profile") {
    const mine = values[d.key] || [];
    return mine.length ? { values: mine, source: "profile", key: d.key } : { skip: "no_data", key: d.key };
  }
  return d;
}

/**
 * May a remembered amount be offered for this pay box (089)? Only in the
 * same unit and currency as the question it answered (never an hourly
 * amount for a yearly box), and only an amount that reads as that unit.
 */
function payOfferFits(field, copy, d) {
  const amount = payAmount(d.values?.[0]);
  if (amount == null) return true; // words ("Negotiable"): nothing to convert
  const q = String(field.question || "");
  const asked = askedUnit(q);
  const was = d.learnKey ? (copy.answers || []).find((a) => a?.question_key === d.learnKey)?.question_text : null;
  if (was) {
    const cur = (c) => (c === "USD" ? "" : c);
    if (askedUnit(was) !== asked || cur(askedCurrency(was)) !== cur(askedCurrency(q))) return false;
  }
  // A box that doesn't say per what reads as the job's own pay period when
  // the job is paid by the hour (spec 053: "34" typed here for an hourly job).
  const unit = asked || (copy.pay?.period === "hourly" ? "hourly" : "");
  return unit === "hourly" ? amount < 1000 : unit === "" ? amount >= 1000 : true;
}

const AUTH_KEYS = new Set(["authorized_to_work", "work_unrestricted"]);
const RULE_NOTE = "The page says to answer No if you need sponsorship; your profile doesn't say whether you do.";
// "Select No if you will need sponsorship", "If you are on OPT … answer No".
const NO_IF_SPONSOR =
  /\b(answer|select|choose|respond|mark|pick|check|click|say)\s+["“'‘]?no\b["”'’]?[^.?!]{0,80}\bif\b[^.?!]{0,120}\b(sponsor\w*|h-?1b|visas?|OPT|CPT|EAD|work permit)\b|\bif\b[^.?!]{0,140}\b(sponsor\w*|h-?1b|visas?|OPT|CPT|EAD)\b[^.?!]{0,80}\b(answer|select|choose|respond|mark|pick|check|click|say)\s+["“'‘]?no\b/i;

/** Does the box's own text (its note, brackets, help line too) tell those needing sponsorship to answer No? */
export function noIfSponsorship(field) {
  return NO_IF_SPONSOR.test([field?.question, field?.hints?.help].filter(Boolean).join(" "));
}

/**
 * Is the profile's legal answer surely about the country asked (spec 057
 * review)? Several countries named ("a citizen of the United States or
 * Canada?"): only a Yes for one of them that is the profile's — a No says
 * nothing about the others. None named: only for a profile in the United
 * States (its facts are about the profile's country; "the country where this
 * job is" may be another one). One named and no country on the profile: only
 * the United States.
 */
function countrySure(field, values, d) {
  const asked = countriesIn(cleanQuestion(field.question));
  const mine = countriesIn((values.country || [])[0] || "")[0] || "";
  if (asked.length > 1) return !!mine && asked.includes(mine) && yesNo(String(d.values?.[0] ?? "")) === "yes" && !String(d.key).startsWith("not_");
  if (!asked.length) return !mine || mine === "united states";
  // One country named and none on the profile: the profile's facts are the
  // United States' (as above), never another country's ("Are you a Singapore
  // citizen?" was filled Yes for a U.S. citizen, 090's local run).
  if (!mine) return asked[0] === "united states";
  return true;
}

const DEPENDS_ON_ANOTHER = /^\W*if (?:you|not|no|so|yes)\b|\bif (?:you )?(?:answered|selected|said|chose|responded)\b|\b(?:the|your) (?:above|previous|last|prior) (?:question|answer)\b/i;
export const DEPENDS_NOTE = "Its answer depends on another question: yours to check.";
export const JOB_ELSEWHERE = "This job looks to be in another country than your profile's: yours to answer.";
export const JOB_MAYBE_ELSEWHERE = "This job may be in another country than your profile's: check before you use it.";
const placeSeen = new WeakMap();
const OWN_PLACE = /\byour current (?:location|country)\b|\b(?:country|location|place) (?:where|in which) you (?:currently |now )?(?:live|reside|are based|are located)\b|\byour (?:country of residence|home country)\b|\bwhere you (?:currently |now )?(?:live|reside)\b/i;

/** What the box's page says about where its job is (read at most every 3 s per page). */
function placeOf(field, copy) {
  if (copy && "jobPlace" in copy) return copy.jobPlace;
  const doc = field?.el?.ownerDocument;
  if (!doc?.querySelectorAll) return null;
  const had = placeSeen.get(doc);
  if (had && Date.now() - had.at < 3000) return had.place;
  const place = readJobPlace(doc);
  placeSeen.set(doc, { at: Date.now(), place });
  return place;
}

/**
 * A legal question that names no country, on a page whose job is not in the
 * profile's (091): "other" (the page names another country or its town),
 * "maybe" (only a weak sign of one, or both named), or "" (as before).
 */
function jobElsewhere(field, values, copy) {
  const q = cleanQuestion(field.question);
  if (countriesIn(q).length) return "";
  // About where the person lives now ("…a visa to remain in your current
  // location?"): the profile's own country, wherever the job is.
  if (OWN_PLACE.test(q)) return "";
  const mine = countriesIn((values.country || [])[0] || "")[0] || "united states";
  const where = jobCountry(placeOf(field, copy), mine);
  if (where === "other") return "other";
  return where === "maybe_other" ? "maybe" : "";
}

/** The legal answer as the decision has it (a remembered one the profile
 * lacks still counts), keyed for legalPick. */
function profileLegal(values, d) {
  return (values[d.key] || []).length ? values : { ...values, [d.key]: [String(d.values?.[0] ?? "")] };
}
