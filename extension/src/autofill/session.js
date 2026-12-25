// One frame's fill: scan → decide → write → read back, then the AI pass for
// what's left; plus Fix, Undo and Show for the review in the side panel.
// Nothing is ever submitted, nothing the user typed is overwritten, and
// self-identification, agreements and essays are never touched.
import { answerKey, isCompanySpecific, isPlaceBound, isPlaceholderOption, normalizeQuestion, ownKey, ownSensitiveKey, yesNo } from "./classify/answers.js";
import { keptOptions, noMatchNote, readsAsKind } from "./classify/optionMatch.js";
import { LEGAL_KEYS, LEGAL_QUESTION, PRIVATE, addressParts, fieldGuard, isPhoneExtension, otherPhoneBoxes, profileKeyFor } from "./classify/profileKeys.js";
import { withKeptLocations } from "./classify/jobPlaces.js";
import { savedValueFor } from "./savedFit.js";
import { neverKeep, secretField, secretValueIn } from "./classify/secrets.js";
import { PACKET_MAX, aiAskable, askRow, realOptions } from "./classify/aiPacket.js";
import { combine } from "./classify/combine.js";
import { LAYER as ONCE_LAYER, cardOf, decideBox, onceVerdicts, originOf, rowFor as onceRow } from "./answerOnce.js";
import { inEntry } from "./boxContext.js";

// 091 FR-109: an essay about this one company, job or application.
export const ONE_APPLICATION = /\bcover letter\b|\bmotivation(?:al)? letter\b|\bwhy (?:do you want|are you interested|would you like|us\b|this\b|our\b|did you apply)|\binterest(?:ed)? in (?:this|the|our|working)\b|\b(?:about|join(?:ing)?|at|for|with) (?:us|our (?:company|team|mission))\b|\bthis (?:role|position|job|company|opportunity|team)\b/i;
import { readBack } from "./readBack.js";
import { FILL_KEYS as MAP_FILL_KEYS, buildMapPacket } from "./mapPacket.js";
import { fingerprintOf, matchTaught } from "./fingerprint.js";
import { factFor, isCompoundQuestion, isHealthQuestion, isLegalQuestion, meaningAnswer, meaningKeyFor } from "./classify/learnMeaning.js";
import { PERSONAL, classifySections, createJobBlocks, eduPart, eduValues, jobPart, jobValues } from "./classify/jobHistory.js";
import { followUpAnswer, followUpChoice, followUpNote, followUpPlaces, followUpValues, jobLabel, sameChoice as sameFollowUp, workKey } from "./classify/workFollowUps.js";
import { siteKey } from "./hosts.js";
import { rulesHere } from "./rulesSchema.js";
import { voteFor } from "./votes.js";
import { collectFields, fieldId, hasFormHere, isSignupPage, itiDialCode, looksLikeApplication, passwordShown } from "./scan.js";
import { readTypedDate, workdayDateOf, workdayFormDates } from "./sections/workday.js";
import { degreePick } from "./classify/degree.js";
import { learnVeto, oneLevelYesNo } from "./classify/carryVeto.js";
import { COMPANY_KEYS, COMPUTED_KEYS, FORMAT_KEYS, IDENTITY, IDENTITY_KEYS, isCoverLetterText, isCoverLetterUpload, isResumeUpload, isSharedUpload, ownSensitiveKind, phoneInExtension, resolve, sensitivePick, uploadKind } from "./resolve.js";
import { stepName } from "./applyPage.js";
import { readReview, reviewChecks } from "./review.js";
import { carryOn, gate, homeDial, isMoneyBox } from "./classify/precedence.js";
import { isoOfCountry, pickItiCountry } from "./itiPicker.js";
import { isJunk, meaningOf, questionKind } from "./classify/kinds.js";
import { weakLabel } from "./classify/weakLabel.js";

// A question the profile answers that is also kept by meaning (spec 044): how heard.
const KIND_PROFILE = new Set(["how_heard"]);
// Yes/No screening questions held back only for their words: answerable and kept.
const STANDING_CHOICE = new Set(["background_check", "drug_test", "license"]);

/** Case, spaces and punctuation don't count when deciding the user changed a box. */
const loose = (v) => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Does what a box shows agree with an answer? Typed boxes exactly (case and
 * punctuation aside: "Platform Engineer" is NOT "Platform Engineer (Cloud)");
 * a list's shown choice as the list words it ("Washington (WA)"); a level
 * box by its own chooser.
 */
function agrees(field, now, value) {
  if (field.pick) return field.pick([{ label: String(now) }]) === 0;
  if (field.kind === "text" || field.kind === "textarea" || field.kind === "editable" || field.kind === "spin") {
    const d = (x) => String(x ?? "").replace(/\D/g, "");
    if (field.kind === "spin") return Number.parseInt(now, 10) === Number.parseInt(value, 10);
    return loose(now) === loose(value) || (d(now).length >= 7 && d(now) === d(value)) || samePhone(now, value, homeCode);
  }
  return same(now, value);
}

/** The profile's own country calling code ("1" for the US), set by each fill from the profile (spec 056). */
let homeCode = "";

/** The calling code a profile's phone-country answers name ("United States of America (+1)" → "1"), or "". */
export function dialCode(values) {
  const list = (Array.isArray(values) ? values : [values]).map((v) => String(v ?? ""));
  for (const v of list) {
    const m = /\+\s*(\d{1,3})\b/.exec(v);
    if (m) return m[1];
  }
  return list.some((v) => /^\s*(united states|usa?)\b/i.test(v)) ? "1" : "";
}

/**
 * The same phone number with the profile's own country code written out
 * (spec 056): "+1 503 555-0142" and "1-503-555-0142" are "(503) 555-0142"
 * for a US profile. Any other code ("+44 503 555 0142") is another number;
 * so is a short number with a code added. `code`: the profile's calling code.
 */
export function samePhone(a, b, code = "") {
  if (!code) return false;
  const digits = (s) => {
    const t = String(s ?? "").trim();
    const d = t.replace(/\D/g, "");
    return { d: /^00/.test(t) ? d.slice(2) : d, marked: /^(\+|00)/.test(t) };
  };
  const [x, y] = [digits(a), digits(b)];
  const [long, short] = x.d.length >= y.d.length ? [x, y] : [y, x];
  if (long.d !== code + short.d) return false;
  // A US number is ten digits after its 1; elsewhere at least eight.
  if (code === "1" ? short.d.length !== 10 : short.d.length < 8) return false;
  return long.marked || code === "1";
}

// A box an old draft filled where the profile has nothing for it (spec 056).
const NO_EXTENSION_NOTE = "Your profile has no phone extension. Check it's yours, or clear it.";
const HEARD_CHECK_NOTE = "From an earlier application? Where you found this job isn't known here: check it.";
function draftNote(field, d) {
  if (isPhoneExtension(field)) return NO_EXTENSION_NOTE;
  if (d.key === "how_heard") return HEARD_CHECK_NOTE;
  return "";
}
// The user's own name and address: a site's re-written copy of them (its
// résumé reading lower-cased the street, dropped "Unit") is put right (spec 052).
const RETYPE_KEYS = new Set(["first_name", "last_name", "middle_name", "preferred_name", "preferred_last_name", "address_line1", "address_line2", "city"]);
const ADDRESS_KEYS = new Set(["address_line1", "address_line2"]);
const UNIT_WORDS = /\b(unit|apt|apartment|suite|ste|bldg|building|floor|fl|room|rm|lot|space)\b/gi;

/**
 * Is what a box holds the profile's value re-written by the site — the same
 * words in another case or punctuation, or (an address) without its unit
 * word or the unit itself — and not the value exactly? Then the profile's
 * own words go in. Anything else there is not a re-write.
 */
export function reformatOf(key, now, want) {
  const n = String(now ?? "").trim();
  const w = String(want ?? "").trim();
  if (!n || !w || n === w) return false;
  if (loose(n) === loose(w)) return true;
  if (!ADDRESS_KEYS.has(key)) return false;
  const bare = (s) => loose(String(s).replace(UNIT_WORDS, " "));
  // "4" for "Unit 4"; "123 main st" for "123 Main St, Unit 4" — only a unit
  // cut off the end, never "Suite 30" for "Suite 300" or a street's last word.
  const { street, unit } = addressParts(w, "");
  return bare(n) === bare(w) || (!!unit && loose(n) === loose(street));
}

// Workday's legal name boxes ("name--legalName--firstName"): where a go-by
// name is surely the site's misreading of the résumé (spec 052 review).
const LEGAL_ID = /legal[\s_-]*name/i;

/** A box the page itself names as the legal name's. */
export function legalNameBox(field) {
  return LEGAL_ID.test([field.hints?.id, field.hints?.name].filter(Boolean).join(" "));
}

/** Is this the profile's preferred (go-by) name, and not its legal first name? */
export function goByName(now, copy) {
  const v = copy.values || {};
  if (v.fallback?.has?.("preferred_name")) return false;
  const go = loose(v.preferred_name?.[0]);
  return !!go && go !== loose(v.first_name?.[0]) && loose(now) === go;
}

/**
 * The legal first name in the preferred name's box (spec 054): Workday copies
 * the legal name there when "I have a preferred name" is ticked. With a
 * preferred name in the profile, that is never the user's choice: the
 * preferred name goes in. Only the profile's own preferred name (never the
 * legal name standing in for one).
 */
export function legalInPreferredBox(now, copy) {
  const v = copy.values || {};
  if (v.fallback?.has?.("preferred_name")) return false;
  const go = loose(v.preferred_name?.[0]);
  const legal = loose(v.first_name?.[0]);
  return !!go && !!legal && go !== legal && loose(now) === legal;
}

/** The profile's own answer for a key (never a stand-in), for a typed box; else null. */
function profileSays(field, key, copy) {
  if (field.kind !== "text" && field.kind !== "textarea") return null;
  if (COMPUTED_KEYS.has(key) || copy.values?.fallback?.has?.(key)) return null;
  const values = copy.values?.[key] || [];
  return values.length ? values : null;
}

import { TYPED_KINDS, trustedKind, asWriter, writtenValue, resetTrusted, trustedReach, trustedStopped, writeTrusted, canRestore, emptyLocked, fileListed, listedFileSizes, sameFileSize, fire, hasValue, holdsText, isOn, peekOptions, readField, restore, same, sameChoice, siteInvalid, snapshot, typeLikePerson, writeField } from "./widgets.js";
import { leftOutcome, meaningId, panelSource, sourceOf, systemOf, widgetOf } from "./fillRecord.js";
import { driverFor } from "./drivers/index.js";
import { childReady, parentFirst, placeLevel } from "./fitChoice.js";
import { firstRung, hintsForFill } from "./knowHow.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Boxes a page can quietly empty after taking a choice (Workday's search
// prompt, a typeahead): read again after leaving them (spec 036).
const RECHECK = new Set(["combobox", "chips"]);
// Choices a page may tick by its own code a moment after the click (091).
const LATE_KINDS = new Set(["radio", "buttons", "checkbox", "checkbox_list"]);
// Boxes whose emptiness after a fill means it didn't stick (never a tick box:
// unticked is an answer; never a file: Workday re-draws its box empty).
const MUST_HOLD = new Set(["combobox", "chips", "select", "text", "textarea", "editable"]);

// Filled means filled (spec 060): how long the page gets to settle after a
// fill before every box Job Catcher wrote is read again.
export const SETTLE_MS = 450;
/** The after-fill re-check's own limit (090 FR-303): never 25 s of "Checking what stuck…". */
export const RETYPE_BUDGET_MS = 5000;
/** Chrome's own keys type at most this much there (a long answer is listed to check instead). */
export const RETYPE_TRUSTED_MAX = 40;
const CHANGED_NOTE = "The site changed this after it was filled";
const INVALID_NOTE = "The site says this isn't valid";
// Left on purpose with nothing to say: never listed.
const QUIET_REASONS = new Set(["fine", "noise"]);

// How long a file try the page didn't confirm stays locked (spec 037): long
// enough for its list to catch up, short enough for a redo after a sign-in.
const UNVERIFIED_MS = 3 * 60_000;

const STYLE_ID = "jec-fill-style";
const STYLE = `
[data-jec-fill] { outline: 2px solid var(--jec-fill) !important; outline-offset: 2px !important; border-radius: 4px; }
[data-jec-fill="profile"] { --jec-fill: oklch(0.6 0.15 155 / .85); }
[data-jec-fill="learned"] { --jec-fill: oklch(0.6 0.17 250 / .85); }
[data-jec-fill="ai"], [data-jec-fill="history"] { --jec-fill: oklch(0.6 0.2 300 / .9); }
[data-jec-fill="need"]    { --jec-fill: oklch(0.72 0.16 65 / .9); outline-style: dashed !important; }
[data-jec-flash] { outline: 3px solid oklch(0.72 0.16 65) !important; outline-offset: 3px !important; transition: outline-color .2s; }
`;

function ensureStyle(node) {
  const root = node.getRootNode?.() || node.ownerDocument;
  const host = root.nodeType === 9 ? root.documentElement : root; // document or shadow root
  if (host.querySelector?.(`#${STYLE_ID}`)) return;
  const style = node.ownerDocument.createElement("style");
  style.id = STYLE_ID;
  style.textContent = STYLE;
  (root.nodeType === 9 ? root.head || root.documentElement : root).appendChild(style);
}

function mark(field, source) {
  const el = field.mark || field.el;
  if (!el?.setAttribute) return;
  ensureStyle(el);
  el.setAttribute("data-jec-fill", source);
}

function unmark(field) {
  (field.mark || field.el)?.removeAttribute?.("data-jec-fill");
}

// Profile answers a typed value can teach (email is the account's own).
export const LEARNABLE_PROFILE = new Set([
  "first_name", "last_name", "middle_name", "preferred_name", "phone", "address_line1", "address_line2", "city", "state",
  "postal_code", "country", "linkedin_url", "github_url", "portfolio_url",
  "authorized_to_work", "requires_sponsorship", "willing_to_relocate", "desired_salary", "notice_period", "over_18",
  "citizen", "based_in_country",
]);
const BOOL_PROFILE = new Set(["authorized_to_work", "requires_sponsorship", "willing_to_relocate", "over_18", "citizen", "based_in_country"]);
// Keys filled once per page (repeated education blocks: only the first).
// Where the user lives (0.55.1): the profile wins over what a site read from
// an old résumé, and a typeahead's suggestion is picked.
const PLACE_KEYS = new Set(["location", "location_country", "city"]);
// Required lists whose choices are read by opening them, per fill (0.55.1).
const MAX_PEEKS = 4;
const ONCE_KEYS = new Set(["school", "degree", "field_of_study", "graduation_year", "current_company", "current_title", "resume_file", "cover_letter_file", "cover_letter", "resume_text"]);
// Questions about a business, a recipient or someone's work line, not the user.
const NOT_MINE = /company|employer|business|office|work (phone|address)|recipient|shipping|billing|gift|delivery/i;
// The user's own job, though it names a company (085 E: "Current company"
// could never be learned): the whole label is "Current / Most recent company".
const OWN_JOB = /^\W*(your )?(current|most recent|present|latest)( or (most recent|previous|last|past))? (company|employer|organi[sz]ation)( name)?\W*$/i;
/** A question about a business, a recipient or a delivery, not the user's own details. */
const notMineQuestion = (q) => NOT_MINE.test(String(q || "")) && !OWN_JOB.test(String(q || ""));

/**
 * A typed value as the profile stores it, or null when it can't be one
 * (a pay range, an hourly rate, a phone extension…), so a save never fails.
 */
export function profileValue(key, value) {
  if (BOOL_PROFILE.has(key)) {
    const b = yesNo(value);
    return b ? b === "yes" : null;
  }
  if (key === "desired_salary") {
    if (/[-–]|\bto\b|\/\s*h|hour|hr\b|month|week/i.test(value)) return null; // a range or not yearly
    const m = /^\$?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?$/i.exec(value.trim());
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1);
    return n >= 1000 && n <= 5_000_000 ? Math.round(n) : null;
  }
  if (key === "phone") return value.replace(/\D/g, "").length >= 7 ? value : null;
  if (/_url$/.test(key)) {
    const url = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    try {
      // A site's name, never digits read as an address: to a browser
      // "01/2023" is https://0.0.0.1/2023, so a date typed into the LinkedIn
      // card was kept as the LinkedIn link (079 B5). LinkedIn's is LinkedIn's.
      const host = new URL(url).hostname.toLowerCase();
      if (!/\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(host)) return null;
      if (key === "linkedin_url" && !/(^|\.)linkedin\.[a-z.]+$|^lnkd\.in$/.test(host)) return null;
      return url;
    } catch {
      return null;
    }
  }
  return value;
}

/**
 * What a user may never point at and teach: self-identification and private
 * details (ID, bank…), agreements, choices the scanner couldn't read. A lone
 * checkbox that isn't an agreement is a yes/no answer like any other (spec
 * 034). Everything else is the user's call ("Notification email").
 */
export function pointRefusal(field) {
  const guard = fieldGuard(field);
  if (guard === "sensitive" || guard === "consent" || guard === "secret") return guard;
  if (field.kind === "unknown_choice") return "consent";
  return "";
}

/**
 * A box in an employment / education / references section (spec 018, US5):
 * a past job's part comes from the résumé's work history (that block's job),
 * a school's from its education (that block's school — spec 020); the user's
 * own details never go there.
 */
function sectionDecision(field, section, part, entry, copy) {
  if (part) {
    // The same guards as everywhere: a declaration, agreement or self-ID box
    // inside a job block is never ticked or typed in (a job's description
    // box may read as an essay question: that one is fine).
    const guard = fieldGuard(field);
    if (guard && !(guard === "essay" && part === "description")) return { skip: guard };
    // "I currently work here" ticked by the page for a job that ended: untick
    // it (a correction: a press only); left unticked otherwise, quietly.
    if (part === "current" && entry && !entry.current) return isOn(field.el) ? { values: ["No"], source: "profile", key: "job_current" } : { skip: "fine" };
    const values = section === "education" ? eduValues(part, entry, field) : jobValues(part, entry, field);
    if (values.length) return { values, source: "profile", key: `${section === "education" ? "edu" : "job"}_${part}` };
    // The current job's end on a site with no "Present" (iCIMS, spec 054):
    // a required one is the user's, with why; an optional one stays empty.
    if (section !== "education" && part === "end" && entry?.current) return field.hints?.required ? { skip: "not_on_resume", key: "job_end", note: CURRENT_END_NOTE } : { skip: "fine", key: "job_end" };
    // A past job that isn't current: its "I work here" box stays unticked,
    // quietly. Anything else the résumé doesn't say (a school's start year,
    // spec 041) is the user's, and says so.
    return { skip: part === "current" ? "fine" : "not_on_resume" };
  }
  const d = resolve(field, copy);
  if (d.key && (PERSONAL.has(d.key) || NOT_PAST.has(d.key))) return { skip: section === "reference" ? "other_person" : "job_history", key: d.key };
  return d;
}

/** A degree list's one sure choice (degree.js), else left for the user with why (074 A7). */
function degreeDecision(field, d) {
  const degree = String(d.values?.[0] || "");
  const pick = (opts) => degreePick(degree, opts);
  const opts = (field.options || []).filter((o) => o?.label && !isPlaceholderOption(o.label));
  if (!opts.length) return field.kind === "combobox" && !d.pick ? { ...d, pick } : d;
  const i = pick(opts);
  if (i >= 0) return { ...d, values: [opts[i].label] };
  return { skip: "no_option", key: d.key, note: `None of these says your degree, ${degree.length > 60 ? `${degree.slice(0, 59)}…` : degree}. Pick it.` };
}

const CURRENT_END_NOTE = "Your current job: this site has no \"Present\", so its end date is yours to fill.";

// About the job applied for, never a past one: a past job's Salary box is
// not the salary the user wants now (Dayforce, spec 041).
const NOT_PAST = new Set(["desired_salary", "notice_period", "current_company", "current_title", "willing_to_relocate", "today_date", "start_date", "start_date_month", "start_date_day", "start_date_year", "salary_period", "how_heard", "over_18"]);

/** What a taught box gets: its profile answer or its typed text — never past a guard. */
export function taughtDecision(field, t, copy) {
  const guard = pointRefusal(field);
  if (guard) return { skip: guard };
  // A box taught as the phone that is the extension (spec 036): never the number.
  if (isPhoneExtension(field) && (t.profile_key === "phone" || phoneInExtension(field, t.answer, copy))) return { skip: "no_data" };
  if (t.profile_key) {
    const values = copy.values[t.profile_key] || [];
    return values.length ? { values, source: "profile", key: t.profile_key } : { skip: "no_data", key: t.profile_key };
  }
  return t.answer ? { values: [t.answer], source: "learned" } : { skip: "unknown" };
}

/**
 * A shared rule's decision for a box (072 D1), or null. A rule fills only
 * where Job Catcher's own reading has nothing (`base` skipped as unknown, no
 * profile key), or — marked `override` — instead of a profile reading; never
 * over the user's own answer or past a guard (taughtDecision + gate, like a
 * taught box). Filled from a rule, the source says "rule".
 */
export function ruleDecision(field, rule, copy, base) {
  if (!rule) return null;
  const open = base?.skip === "unknown" && !base.key;
  const over = rule.override === true && !!base && !base.skip && base.source === "profile";
  if (!open && !over) return null;
  const d = gate(field, copy, taughtDecision(field, rule, copy));
  return d.skip ? d : { ...d, source: "rule" };
}

/**
 * The shared rule for `field` on this page (072 D1), as a decision, or null
 * (the panel's focus card) — worked out as a fill does: the user's own
 * answers for this site first (resolve sees the site), boxes taught here are
 * never a rule's.
 */
export function ruleDecisionFor(field, fields, copy, url) {
  const entries = rulesHere(copy?.rules, url);
  if (!entries.length) return null;
  const site = siteKey(url);
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    host = "";
  }
  const taught = matchTaught((copy.taught || []).filter((t) => t.site === site || t.site === host), fields);
  if (taught.has(field.id)) return null;
  const rule = matchTaught(entries, fields.filter((f) => !taught.has(f.id))).get(field.id);
  if (!rule) return null;
  const here = { ...copy, site, host };
  return ruleDecision(field, rule, here, resolve(field, here));
}

/** Is `el` inside `box`, across shadow-root boundaries? */
function within(box, el) {
  for (let n = el; n; n = n.parentNode || n.host) if (n === box) return true;
  return false;
}

// Boxes whose every real change is a trusted input or change event: what
// they hold is learned only when the user made it so (spec 053).
// Boxes a typed profile fact teaches as that fact's (spec 057 J3).
const TYPED_FACT = new Set(["text", "textarea", "editable"]);
const TRUSTED_KINDS = new Set(["text", "textarea", "select", "radio", "checkbox_list", "date", "month"]);
// Boxes with choices: an answer kept from one carries the list it was chosen
// from (spec 060), so another site's wording of the same choice is found.
const LIST_KINDS = new Set(["select", "radio", "buttons", "combobox"]);

/**
 * A personal question whose answer is only ever the user's own (spec 060):
 * the key their own choice is kept under, or null. Self-identification
 * (veteran, disability, gender, race, Hispanic or Latino) by what it asks,
 * for any wording ("@sensitive_veteran"); work authorization, sponsorship,
 * any other legal fact, a conviction, health, an accommodation by the very
 * question ("@own:…") — "Do you currently require sponsorship?" is never
 * "Will you now or in the future…?".
 * Only a box with choices: never typed text, a tick or a "select all" list.
 */
export function ownQuestionKey(field) {
  const guard = fieldGuard(field);
  if (guard === "sensitive") {
    const kind = PRIVATE.test(field.question) ? "" : ownSensitiveKind(field);
    return kind ? ownSensitiveKey(kind) : null;
  }
  if (guard || !LIST_KINDS.has(field.kind) || !field.key || field.key.length < 3) return null;
  const profileKey = profileKeyFor(field);
  const personal = LEGAL_KEYS.has(profileKey) || LEGAL_QUESTION.test(field.question) || isLegalQuestion(field.question, field.kind) || isHealthQuestion(field.question);
  return personal ? ownKey(field.key) : null;
}

/**
 * A personal question (spec 060 B): its words never go to an AI for a
 * suggestion — self-identification, an agreement, a code or password, a
 * legal fact, health, pay, a private number. (A hint from the user's own
 * kept answers is fine: that never leaves their Job Catcher.)
 */
export function personalQuestion(field) {
  if (fieldGuard(field) || secretField(field) || ownQuestionKey(field)) return true;
  const key = profileKeyFor(field);
  const q = String(field.question || "");
  return LEGAL_KEYS.has(key) || COMPANY_KEYS.has(key) || isMoneyBox(field) || PRIVATE.test(q) || LEGAL_QUESTION.test(q) || isLegalQuestion(q, field.kind) || isHealthQuestion(q) || isCompanySpecific(q);
}

// Nothing to put in these: an optional one is left empty quietly (spec 041).
const QUIET_OPTIONAL = new Set(["job_history", "not_on_resume", "other_person"]);
// Boxes the profile has no place for (or rarely uses): an optional one left
// empty is never "Not in your profile yet". Any other profile box is listed,
// with Add to profile (spec 034).
const QUIET_NO_DATA = new Set(["middle_name", "name_prefix", "name_suffix", "address_line2", "address_line3", "preferred_last_name"]);
// Never the user's to fill when the profile has nothing (someone's work line,
// spec 044; a second phone or email, 071 A): left empty quietly.
const NEVER_LISTED = new Set(["work_phone", "other_phone", "other_email"]);
// How long the page gets to show or empty boxes after a fill (spec 041).
const PASS_MS = 350;
// A State list opened right after its Country was chosen that showed nothing: another try this much later (087 T501).
const CHILD_RETRY_MS = 800;
// A choice just made may show its follow-up question a little later than
// that (Workday asks its server first, 053: "Identify your current status"
// after the relocation answer): looked for a while longer, at most this long.
export const REVEAL_WAITS = { ms: 900, stepMs: 150 };
const REVEALS = new Set(["select", "combobox", "radio", "buttons", "checkbox", "checkbox_list"]);

/**
 * A box to type the email in (`key`: "email" or "email_confirm", spec 041):
 * never a tick box ("Please confirm your email address is correct"), never
 * anything a guard keeps for the user.
 */
const emailLike = (f, key) => f.kind === "text" && profileKeyFor(f) === key && !fieldGuard(f);
/** An email address, nothing else. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A sign-in name box ("Login", "Username"): on iCIMS it takes the email (074 A3). */
const loginBox = (f) => f.kind === "text" && !fieldGuard(f) && (/^username$/i.test(f.hints?.autocomplete || "") || /^\s*(log\s*-?in|user\s*name|user\s*id|login (id|name))\s*\*?\s*$/i.test(f.question || ""));
/** Two addresses are the same address, whatever their case. */
// Job Catcher's résumé upload on this site, kept through the site's reload (079 C1).
const UPLOADED_AT = "je-resume-uploaded-at";
const UPLOADED_MS = 3 * 60_000;
const sameEmail = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

const LEFT_FOR_YOU = new Set(["secret", "sensitive", "marketing","pay_range", "consent", "job_history", "not_on_resume", "essay", "unknown", "no_data", "no_option", "no_option_match", "rejected", "didnt_stick", "other_person", "too_long", "not_added", "choose_files", "choose_job", "check_entry", "required", "add_entries", "unknown_widget"]);
// A typed answer's exact match ("Type it", spec 050): case and spaces aside only.
const CHOICE_KINDS_EXACT = new Set(["select", "radio", "buttons", "combobox", "checkbox_list"]);
const exactKey = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const AI_KINDS = new Set(["text", "select", "radio", "buttons", "combobox", "checkbox_list", "date"]);
// A box the answer matcher (084) is still asking the server about: the fill comes back for it.
const LATER = Symbol("later");
// A box whose question is too weak to learn by (087 T503): a section title,
// a bare choice, a prompt, or its own choices run together. Never learned.
const weakQuestion = (field) => weakLabel(field?.question, field?.kind === "checkbox" ? [] : (field?.options || []).map((o) => o?.label));

// A lone yes/no checkbox is answered Yes (ticked) or No (left unticked).
const optionLabels = (f) => (f.kind === "checkbox" ? ["Yes", "No"] : (f.options || []).map((o) => o.label).filter(Boolean).slice(0, 60));
// On a Create Account page only these are filled (spec 034): never a password.
const SIGNUP_KEYS = new Set(["email", "email_confirm"]);
// The whole question (spec 044): the panel wraps it; only a page's wall of text is cut.
/** A required box still empty after a fill (069 C), in the panel's words. */
export const REQUIRED_EMPTY = "Required, still empty";
// (091 climb 2: an upload box with no label of its own was listed by its code name, "file-input": it is a "File upload".)
const CODE_NAME = /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$|^(?:file|upload|input)$/i;
export const shortLabel = (q, kind = "") => (kind === "file" && CODE_NAME.test(String(q || "").trim()) ? "File upload" : (q.length > 400 ? q.slice(0, 399) + "…" : q) || "Unlabelled field");

/** Today's reading of a box, as shadow mode names it (084, data-model 1.1): `taught`, its profile key or meaning, `site` / `learned` for a kept answer, or null when it left the box. */
function legacyReading(d, taught) {
  if (taught) return "taught";
  if (!d || d.skip) return null;
  if (d.key) return String(d.key);
  return String(d.learnKey || "").startsWith("site|") ? "site" : "learned";
}

/** How the answer matcher (084) left a box, for what the page teaches (profile/save.js): its decision, or the reason that left a named box. */
const MATCH_SKIPS = { never_fill: "never", new_question: "unknown", unsure_match: "ask" };
function matchDecision(d) {
  if (d.matchLayer === "legacy") return "legacy";
  if (d.skip) return MATCH_SKIPS[d.skip] || d.skip;
  return d.check ? "check" : "fill";
}

/** A plain list showing its first choice only because nothing was picked
 * (no choice marked as chosen in the page itself, spec 044). */
function browserDefault(field) {
  const el = field.el;
  if (field.kind !== "select" || el?.tagName !== "SELECT" || el.multiple) return false;
  return el.selectedIndex === 0 && ![...el.options].some((o) => o.defaultSelected) && hasValue(field);
}

/** Still on the page: in it, and not inside a step the site hid (spec 029). */
function onPage(field) {
  const box = field.mark || field.el;
  if (!field.el?.isConnected || !box?.isConnected) return false;
  return typeof box.checkVisibility === "function" ? box.checkVisibility() : true;
}

/**
 * What an answer the user gives a box keeps (FR-014, spec 044; PURE, scored
 * by `npm run score`): a custom question's answer for every site, under its
 * kind ("@how_heard": the user's meaning, "LinkedIn", never one site's
 * "Internet - LinkedIn") or its meaning ("@m:lift_weight#50", spec 057 J3)
 * when it has one; one about this company ("Have you worked for us
 * before?") for this company only. Never an agreement, a self-ID answer, a
 * private number, page junk or a legal fact (the profile's); a profile box
 * is the profile's (Add to profile), except the questions the profile
 * answers by kind (how heard).
 * @returns {Array<{question_key: string, question_text: string, answer: string}>}
 */
export function keptAnswers(field, actual, site) {
  const profileKey = profileKeyFor(field);
  const kind = KIND_PROFILE.has(profileKey) ? profileKey : profileKey ? "" : questionKind(field.question, field.kind);
  if (profileKey && !kind) return [];
  if (secretField(field)) return []; // a code, a password…: never kept (spec 055)
  // A Social Security number, whatever the box is called (spec 092); nine
  // digits in any box that does not clearly ask for a phone, a ZIP or pay
  // (spec 093: all of the box's words are read, not only its label).
  if (secretValueIn(field, actual)) return [];
  // The app is told the question and nothing else about the box: what it
  // would refuse by the question alone is never learned here either, so an
  // answer never looks kept and then is not (spec 093, second round).
  if (neverKeep(actual, field.question)) return [];
  if (!field.key || field.kind === "file" || (PRIVATE.test(field.question) && !kind)) return [];
  if (pointRefusal(field) && !STANDING_CHOICE.has(kind)) return [];
  if (weakQuestion(field) || isJunk(actual)) return [];
  // Authorization, sponsorship, citizenship, age…: the profile's, never a loose answer (spec 057 J3).
  if (LEGAL_QUESTION.test(field.question) || isLegalQuestion(field.question, field.kind)) return [];
  // Health, a disability, an accommodation, a limit: the user's each time (spec 057 J3 review).
  if (isHealthQuestion(field.question)) return [];
  const company = isCompanySpecific(field.question);
  // By what it means, when the meaning library reads it (spec 057 J3).
  const meaning = kind || company ? null : meaningKeyFor(field.question, field.kind);
  const answer = { question_text: field.question.slice(0, 500), answer: (meaning ? meaningAnswer(actual) : meaningOf(kind, actual)).slice(0, 2000) };
  const answers = [];
  // This company's question: this site only. A tick box: this site (it's
  // ticked here next time) and, unless about this company, every site
  // (only offered there). Anything else: every site.
  if (site && (company || field.kind === "checkbox")) answers.push({ question_key: answerKey("site", site, field.key), ...answer });
  if (!company) answers.push({ question_key: kind ? `@${kind}` : meaning || field.key, ...answer });
  return answers;
}

/**
 * @param {{doc?: Document, send: (msg: object) => Promise<any>, onChange?: () => void,
 *          getShadow?: Function, visible?: Function, skipField?: (f) => boolean,
 *          scope?: () => Element|null, onFileTried?: (key: string, state: string|null) => void}} deps
 *   scope: when it returns an element (an open pop-up), only fields inside it count.
 *   onFileTried: a file box tried (spec 037), kept by the background for the tab.
 */
// What the user's tap put in from an AI help (086 B drafts, 087 US8 / US9): kept on the fill's record.
export const AI_ORIGINS = new Set(["ai_draft", "ai_draft_edited", "ai_answer", "ai_answer_edited", "ai_history"]);

export function createSession(deps) {
  const doc = deps.doc || document;
  const send = deps.send;
  const skipField = deps.skipField || (() => false);
  /** id → {field, entry, snap} for everything we filled */
  const filled = new Map();
  /** What Job Catcher last put in each question's box, by its question
   * (spec 036): a step the site re-draws (Workday's Back) has new boxes, and
   * Job Catcher's own fill must never be taken for the user's answer. */
  const wroteByKey = new Map();
  const byKey = (field) => (field.key ? `${field.kind}|${field.key}` : "");
  // Lists that took a wrong choice and wouldn't go back (090 FR-403): never
  // written again on this page (a redraw, Keep filling) — only the user's own tap.
  const wrongBlocked = new Set();
  const blockKey = (field) => byKey(field) || `id|${field.id}`;
  /** What each list with choices held when first seen, and when: byKey → {value, at} (spec 060). */
  const firstSeen = new Map();
  /** id → {field, item} for what's left for the user */
  const needYou = new Map();
  // Which past job or school block each box of the last fill sat in (087 US9):
  // said on a left box's row, so the panel can offer the résumé help.
  let lastPlaces = new Map();
  /** id → field from the latest scan */
  let fields = new Map();
  /** How past-job and school blocks are found (085 E): by their container's name too, with the work_experience switch on. */
  let sectionWays = { byClass: false };
  /** id → {field, item}: the AI's unsure answers, offered with "Use" */
  const suggestions = new Map();
  /** id → {field, item}: boxes that already held the right answer (Chrome's
   * own autofill, the page): "Already filled", never silently skipped (spec 034). */
  const already = new Map();
  /** id → {field, values, item}: boxes the page filled differently from the profile ("check this", spec 044). */
  const differs = new Map();
  /** A review page's rows that differ from the profile (spec 056): read-only "check this", for this address. */
  let reviewed = { url: "", items: [] };
  /** question key → answer the panel saved from this page (a Needs-you answer, a fix), for Remember. */
  const savedHere = new Map();
  /** Fields the user undid: an automatic run (keep filling) leaves them alone. */
  const declined = new Set();
  /** id → the source of an answer the page didn't take (for the fill record, spec 060). */
  const triedWith = new Map();
  // Choices Job Catcher clicked that read as refused (091, Workable's radios:
  // ticked by the page's own code a moment later, after the read): what was
  // tried, so a box that holds it after all is listed as filled, with its
  // Undo — never a tick on the page that no list names.
  const lateTry = new Map();
  /** id → field: boxes Job Catcher filled that the user then emptied (the fill record's "changed by you"). */
  const emptiedByUser = new Map();
  /** The résumé on this page: attached / unverified / no_box / no_file / failed (spec 026, 037). */
  let resumeState = null;
  /** The cover letter on this page, the same way (spec 037); null when neither a letter nor its box. */
  let coverState = null;
  /** Each file box tried on each step of this run (spec 037), by fileKey:
   * {s: "attached" | "unverified", at}. A site that empties its box after
   * taking the file (Workday) never gets two: "attached" holds while the
   * list shows the file (gone = safe to put in again), "unverified" for a
   * few minutes. */
  const tried = new Map();
  let runId = ""; // the Apply with Claude run this tab is filling, if any
  /** Which fill made a record (spec 041): a box saved off the page counts only while its fill's step is still there. */
  let fillNo = 0;
  // The fill in which a Country list was last chosen (087 T501): its State /
  // County lists wait for their choices before they're worked.
  let parentFill = -1;
  // Boxes a shared rule matched where Job Catcher's own reading named another answer (072 D1): counted, never filled.
  const ruleConflicts = new Set();
  // A profile fact the user typed into a box Job Catcher couldn't read (072 D4): id → {field, meaning}.
  const typedFacts = new Map();
  /** Every box a fill has seen (069 C): a required one still empty after it is said. */
  const inAFill = new Set();
  // When Job Catcher last wrote each box (079 C5: a "This box" card goes only
  // when a press of Job Catcher's wrote its box, never the user's typing).
  const wroteAt = new Map();
  let writeSeq = 0;
  // Boxes on the page while the last fill ran that it couldn't use, and the
  // boxes that fill saw (its step), 079 C2.
  let dormant = [];
  let dormantStep = [];
  /** uploadResume has run: the résumé's boxes are its own (fillKnown never tries them again). */
  let uploadRan = false;
  // What the boxes meaning the user's email held just before a résumé went
  // up on this press (074 A3): the site's own reading of it changes them.
  let emailsAtUpload = null;
  /** Where the résumé went up, and its name: a site may swap its box for the
   * file's name (Workday), but later steps at the same address aren't it. */
  let attachedOn = "";
  let attachedName = "";
  /** Fields already put to the AI: never asked twice (each step, each run). */
  const aiAsked = new Set();
  // id → a near wording's answer the rules only offered (071 C): the AI may agree with it.
  const tentative = new Map();
  // Boxes that go to answer once only, never to an AI pass (091: a profile field kept empty).
  const onceOnly = new Set();
  // Rung 3 (071 B): Chrome's own keys and clicks, only while a fill press
  // the user made runs (`allowTrusted`), never on a step filled by itself.
  let trustedOn = false;
  /** This press's answer from the background: "granted" | "ask" | "off" (a promise, asked once). */
  let trustedAsk = null;
  /** The box the user was in when the press began: never typed into. */
  let pressFocus = null;
  /** id → {field, values, source}: boxes only rung 3 could fill, waiting for the user's "Allow typing". */
  const wantsTrusted = new Map();
  /** The box in focus when the last fill press ended (Allow typing's retry, 0.78.1). */
  let fillLeftFocus = null;
  /** Shared know-how for this page's system (085-D, knowHow.js): set by each fill, [] when none. */
  let knowHere = [];
  /** id → {field, legacy}: what today's path read for each box of the last fill (084 shadow mode, profile/shadow.js): a profile key or meaning, never a value. */
  const legacySeen = new Map();
  /** id → {field, fieldKey, layer, decision, transform, chosen}: the boxes the answer matcher (084) decided, for what the page then teaches (profile/save.js). Never a value. */
  const matched = new Map();

  /** Boxes the user typed or chose in on this page: never changed by a fill (spec 020). */
  const userEdited = deps.userEdited || (() => false);

  /** Every box from the latest scan, the section fillers' own included (for "is there a form"). */
  let everything = [];
  const scan = () => {
    everything = collectFields(doc, { getShadow: deps.getShadow, visible: deps.visible, universal: !!deps.universal?.() });
    const all = everything.filter((f) => !skipField(f));
    // An open pop-up with a form of its own is filled alone; one whose fields
    // aren't really showing (a hidden drawer, a date picker) doesn't count.
    const inside = deps.scope?.() || null;
    const scoped = inside ? all.filter((f) => within(inside, f.el)) : all;
    const list = scoped.length ? scoped : all;
    // The same pop-up rule for "is there a form" (section fillers' boxes included).
    const near = inside ? everything.filter((f) => within(inside, f.el)) : [];
    if (near.length) everything = near;
    fields = new Map(list.map((f) => [f.id, f]));
    if (!inside) syncStep(all);
    // What each list with choices held when it was first seen (spec 060): a
    // page's own default or a restored draft is never the user's choice.
    for (const f of list) {
      const k = LIST_KINDS.has(f.kind) ? byKey(f) : "";
      if (k && !firstSeen.has(k)) firstSeen.set(k, { value: readField(f), at: Date.now() });
    }
    return list;
  };

  /** The questions of the step on show: a one-address application (Workday)
   * moving to its next step starts a new record (spec 029). A pop-up over the
   * step, a step still loading, or rows added to it are the same step. */
  let stepKeys = new Set();
  function syncStep(list) {
    const now = new Set(list.map((f) => f.key).filter(Boolean));
    if (now.size < 2) return;
    if (stepKeys.size >= 2) {
      let same = 0;
      for (const k of stepKeys) if (now.has(k)) same++;
      if (same / stepKeys.size < 0.34) {
        filled.clear();
        needYou.clear();
        suggestions.clear();
        already.clear();
        differs.clear();
      }
    }
    stepKeys = now;
  }

  /** The page moved to another step (spec 053: the site's own step marker
   * or address changed): the last step's records go, all of them, so the
   * panel never lists a box from the step before ("Address Line 1" on My
   * Experience). */
  function newStep() {
    filled.clear();
    needYou.clear();
    suggestions.clear();
    already.clear();
    differs.clear();
    triedWith.clear();
    lateTry.clear();
    emptiedByUser.clear();
    reviewed = { url: "", items: [] };
    stepKeys = new Set();
  }

  /** The same box drawn again: a new element with the old one's page id, on show. */
  function drawnAgain(field, taken) {
    const old = field.el;
    if (!old?.id || field.key) return null;
    const el = doc.getElementById(old.id);
    if (!el || el === old || el.tagName !== old.tagName || taken.has(el)) return null;
    return onPage({ el, mark: el }) ? el : null;
  }

  /**
   * The records whose box is on the page now. A box the site re-drew in place
   * (a new element for the same question, same step) is found again by its
   * question and kept; one hidden for now (a pop-up over it) is kept but not
   * listed; one gone with its step isn't listed.
   */
  function current(map) {
    const gone = (x) => !onPage(x.field) && !x.field.el?.isConnected;
    if ([...filled.values(), ...needYou.values(), ...suggestions.values(), ...already.values(), ...differs.values()].some(gone)) scan();
    const taken = new Set([...map.values()].filter((x) => onPage(x.field)).map((x) => x.field.el));
    const out = [];
    for (const x of map.values()) {
      if (onPage(x.field)) {
        out.push(x);
        continue;
      }
      if (!gone(x)) continue;
      // Under the same heading only: a saved section's City is never the
      // empty City of the school below it (Dayforce, spec 041).
      const again = [...fields.values()].find(
        (f) => f.key && f.key === x.field.key && f.kind === x.field.kind && (f.hints?.section || "") === (x.field.hints?.section || "") && !taken.has(f.el) && onPage(f),
      );
      // A box without a question key (a Workday Websites URL a section filler
      // wrote) drawn again in place keeps its page id (spec 056: LinkedIn was
      // "Not on the page now" while it sat in Websites).
      const twin = again ? null : drawnAgain(x.field, taken);
      if (!again && !twin) continue;
      if (twin) {
        taken.add(twin);
        x.field = { ...x.field, el: twin, mark: twin };
      } else {
        taken.add(again.el);
        x.field = again;
      }
      out.push(x);
    }
    return out;
  }

  const appCheck = {
    isIdentity: (f) => IDENTITY.has(profileKeyFor(f) || "") || (f.kind === "file" && isResumeUpload(f)),
    isMapped: (f) => !!profileKeyFor(f) || (f.kind === "file" && isResumeUpload(f)),
  };
  const isApplication = () => looksLikeApplication(scan(), appCheck);

  /** A form worth filling here (the side panel offers Autofill when one is). */
  const hasForm = () => presence().form;

  /** One scan: is there a form, is it an application, how many fields. */
  /** @param {object[]} [taught] boxes taught on this site: a frame holding one has a form. */
  function presence(taught = []) {
    scan();
    const list = everything; // a page that's all résumé sections is still a form
    const app = looksLikeApplication(list, appCheck);
    const form = app || hasFormHere(list, { isApplication: () => app }) || (taught.length > 0 && matchTaught(taught, list).size > 0);
    // A Create Account page (spec 034): email only; a password box anywhere
    // (a sign-in page) — "Read the page again" says what it saw.
    const signup = isSignupPage(list);
    // A "Review your application" page (spec 056): no boxes, but the
    // application in progress — a press checks it against the profile.
    if (!list.length && readReview(doc)) return { form: true, app: true, review: true, fields: 0 };
    return { form, app, fields: list.length, ...(signup ? { signup: true } : {}), ...(passwordShown(doc) ? { password: true } : {}) };
  }

  function entryFor(field, source, actual, snap) {
    return {
      id: field.id,
      label: shortLabel(field.question, field.kind),
      kind: field.kind,
      source,
      value: field.kind === "file" ? actual : String(actual ?? ""),
      options: optionLabels(field),
      can_undo: canRestore(field, snap),
      // Workday won't let it go back to "Select One" (080 A2): said so, no Undo.
      ...(emptyLocked(field, snap) ? { locked: true } : {}),
    };
  }

  /**
   * Did a dropdown's or search prompt's choice stick? Leave the box (as a
   * person moving on would), give the page a moment, read it again (spec 036:
   * Workday's prompt showed the typed text, then emptied it on blur).
   */
  async function stuck(field, res) {
    if (!RECHECK.has(field.kind) || res.already) return true;
    await asWriter(field, async () => {
      fire(field.el, "FocusEvent", "blur", { bubbles: false });
      fire(field.el, "FocusEvent", "focusout");
      await sleep(300);
    });
    const now = readField(field);
    return !!now.trim() && agrees(field, now, res.actual);
  }

  /**
   * The rung above "set" for a box the page didn't keep (071 A), or null:
   * "typed" for a typed box, "repicked" for a list that took a click but
   * didn't keep it. Never for a box with no answer, no choice that fits, a
   * choice only the user makes, a file, or a place box picked from its
   * suggestions (typing it again would skip the pick).
   */
  function nextRung(field, res) {
    if (res.reason && res.reason !== "rejected") return null;
    if (TYPED_KINDS.has(field.kind) && !field.place) return "typed";
    if (field.kind === "combobox") return "repicked";
    return null;
  }

  /**
   * Is rung 3 worth one try here (071 B)? Only in a press the user made, for
   * a typed box, a date part or a list the page didn't keep (a list that
   * showed no choice at all: one that opens only for a person's click) —
   * never a place box, a file or a secret, never a box the user is in or
   * changed, never one in another site's frame.
   */
  function climbsToTrusted(field, res) {
    if (!trustedOn || !trustedKind(field) || field.place || secretField(field)) return false;
    if (field.kind === "combobox" ? !(!res.reason || res.reason === "rejected" || (res.reason === "no_option" && res.none)) : res.reason && res.reason !== "rejected") return false;
    const el = field.el;
    if (!el?.isConnected || userEdited(el) || el === pressFocus || !trustedReach(el)) return false;
    return true;
  }

  /** This press's rung-3 answer from the background, asked once. */
  function trustedState() {
    if (trustedStopped()) return Promise.resolve("stopped");
    trustedAsk ||= Promise.resolve(deps.trusted?.state?.()).then(
      (st) => st || "off",
      () => "off",
    );
    return trustedAsk;
  }

  /** Rung 3 for one box: kept → the result; not allowed yet → noted for the panel's "Allow typing". */
  async function trustedRung(field, values, source) {
    const st = await trustedState();
    if (st === "ask") {
      wantsTrusted.set(field.id, { field, values, source });
      return null;
    }
    if (st !== "granted") return null;
    deps.onTrusted?.();
    const had = deepActive();
    const t = await writeTrusted(field, values);
    const ok = t.ok && !t.left_open && (await stuck(field, t));
    // Focus back where it was (typing moved it).
    await asWriter(null, async () => {
      const at = deepActive();
      if (had?.isConnected && at !== had) had.focus?.({ preventScroll: true });
      else if (!had && at && (at === field.el || field.el?.contains?.(at))) at.blur?.();
    });
    if (ok) wantsTrusted.delete(field.id);
    return ok ? t : null;
  }

  /** A fill press the user made starts (on) or ends (off): rung 3 only in between.
   * `retry`: Allow typing's retry, pressed in the panel after a fill. */
  function allowTrusted(on, { retry = false } = {}) {
    trustedOn = !!on;
    trustedAsk = null;
    resetTrusted();
    // The box in focus when the press began is the user's — unless it's only
    // the last box Job Catcher itself wrote (focus stays there after a fill)
    // and the user never touched it. For Allow typing's retry, a box still
    // focused where the fill itself left it (a list it tried to open keeps
    // it, 0.78.1) is fair unless the user pressed or typed in it; any other
    // focused box (tabbed into, clicked) is theirs.
    const at = on ? deepActive() : null;
    // (Since 1, not 0: from 0 every box counts as touched.)
    const users = retry
      ? !!at && (at !== fillLeftFocus || deps.userTouchedSince?.(at, 1) || deps.userStartedOn?.(at))
      : writtenValue(at) === undefined || deps.userTouchedSince?.(at, 0);
    pressFocus = at && users ? at : null;
    // Where this press leaves the focus: the next retry's "the fill's own".
    if (!on) fillLeftFocus = deepActive();
    if (on) for (const [id, x] of wantsTrusted) if (!x.field.el?.isConnected) wantsTrusted.delete(id);
  }

  /** Boxes waiting for "Allow typing" that still need it (on the page, empty of ours, not the user's). */
  function trustedWaiting() {
    return [...wantsTrusted.values()].filter((x) => x.field.el?.isConnected && !filled.has(x.field.id) && !userEdited(x.field.el) && !declined.has(x.field.id));
  }

  /**
   * "Allow typing" pressed (071 B): just the boxes that needed rung 3, filled
   * again with it, then the same check. Returns how many now hold.
   */
  async function retryTrusted({ only = null } = {}) {
    const list = trustedWaiting().filter((x) => !only || only.has(String(x.field.id)));
    for (const x of list) wantsTrusted.delete(x.field.id);
    let n = 0;
    for (const x of list) {
      const res = await fillOne(x.field, x.values, x.source);
      if (!res.ok) continue;
      n++;
      // An AI answer typed now is still the AI's, to check (071 C).
      const e = x.mark && filled.get(x.field.id)?.entry;
      if (e) Object.assign(e, x.mark);
    }
    return n;
  }

  /**
   * Shared know-how (085-D): on this page's system a box like this holds only
   * when typed, so it is typed first, with the same check. Held → the result;
   * not held → put back as it was and null (the usual ladder from rung 1).
   * Never rung 3: that one waits for the user's "Allow typing".
   */
  async function typedFirst(field, values, snap, before) {
    const hint = firstRung(knowHere, { widget: widgetOf(field.kind), driver: driverFor(field)?.id || null, typedKind: TYPED_KINDS.has(field.kind), place: !!field.place });
    if (hint !== "typed") return null;
    const t = await typeLikePerson(field, values);
    if (t.ok && (await stuck(field, t))) return t;
    if (readField(field) !== before) await restore(field, snap).catch(() => {});
    return { tried: true };
  }

  async function fillOne(field, values, source, { user = false } = {}) {
    // The last look before anything is written (spec 055): a code the site
    // sent, a password, a PIN, a card or an SSN — never, from any path.
    if (secretField(field)) return { ok: false, reason: "secret" };
    // ...nor a value that IS one, into any box, from any path (spec 093: a
    // number typed in the panel's "What goes here?" was written to the page).
    if ((Array.isArray(values) ? values : [values]).some((v) => typeof v === "string" && secretValueIn(field, v))) return { ok: false, reason: "secret" };
    // A list that took a wrong choice here and wouldn't go back (090 FR-403).
    if (!user && wrongBlocked.has(blockKey(field))) return { ok: false, reason: "not_restored" };
    const snap = snapshot(field);
    const before = readField(field);
    // Whose the box was when this write began: a box already the user's (a
    // panel write over their earlier pick) is still put back to what they
    // had; only a change they make DURING the write is left alone (089 review).
    const wasUsers = !!userEdited(field.el);
    const startedAt = Date.now();
    // A State / County list right after its Country was chosen (087 T501):
    // its choices first (a page fills it only once the country is set).
    const level = placeLevel(field);
    if (level === "child" && parentFill === fillNo) await childReady(field);
    const first = await typedFirst(field, values, snap, before);
    let res = first?.ok ? first : await writeField(field, values);
    // Opened and still empty: the page is still bringing its choices — once more, a little later.
    if (!res.ok && level === "child" && parentFill === fillNo && res.reason === "no_option" && res.none) {
      await sleep(CHILD_RETRY_MS);
      if (await childReady(field)) res = await writeField(field, values);
    }
    if (res.ok && !res.already && level === "parent") parentFill = fillNo;
    if (!first?.ok && res.ok && !(await stuck(field, res))) res = { ok: false, reason: "rejected", actual: readField(field) };
    let method = first?.ok ? "typed" : "set";
    // The write ladder (071 A, widgets.js): written but not kept, it's tried
    // ONE rung up — a typed box typed like a person, a list opened and its
    // choice clicked again — with the same check after. (Typed already, by
    // shared know-how: not again.)
    const rung = !res.ok ? nextRung(field, res) : null;
    if (rung && !(rung === "typed" && first?.tried)) {
      const again = rung === "typed" ? await typeLikePerson(field, values) : await writeField(field, values);
      if (again.ok && (await stuck(field, again))) [res, method] = [again, rung];
    }
    // Rung 3 (071 B): still not kept — Chrome's own keys and clicks, once.
    let triedTrusted = false;
    if (!res.ok && climbsToTrusted(field, res)) {
      triedTrusted = true;
      const t = await trustedRung(field, values, source);
      if (t) [res, method] = [t, "trusted"];
    }
    if (!res.ok) {
      // Job Catcher had an answer here and the page didn't take it (the fill record says so).
      triedWith.set(field.id, source);
      // A choice the page may still take a moment later (091): looked at again in report().
      if (LATE_KINDS.has(field.kind) && values?.length) lateTry.set(field.id, { values, source, snap });
      // A file the page may have taken (spec 037): never undone.
      if (res.reason === "unverified") return res;
      // A wrong choice the list wouldn't give back (090 FR-403): blocked for this page, said plainly.
      if (res.reason === "wrong_pick" && res.not_restored) {
        wrongBlocked.add(blockKey(field));
        return { ...res, ok: false, reason: "not_restored" };
      }
      // Written but not taken (or half taken): put the field back, so nothing
      // is left changed without a record and an Undo. Never over what the
      // user put there meanwhile (089: their own pick and their typed
      // "Who referred you?" were taken back to what the box held before).
      const theirsNow = (!wasUsers && userEdited(field.el)) || !!deps.userTouchedSince?.(field.el, startedAt);
      if (readField(field) !== before && !theirsNow) await restore(field, snap).catch(() => {});
      // A list Chrome's own clicks reached (071 B) that won't go back to what
      // it showed: never said to be put back — "check this" on the page.
      if (triedTrusted && readField(field) !== before) return { ...res, ok: false, reason: "not_restored" };
      return res;
    }
    const k = byKey(field);
    if (k) wroteByKey.set(k, String(res.actual ?? ""));
    const entry = entryFor(field, source, res.actual, snap);
    // Typed into a place box whose suggestions showed none to pick (0.55.1): "check this".
    if (res.unsure) entry.unsure = true;
    // Taken, but the site wrote it another way (spec 060): never "Filled" —
    // "check this", with why. (A phone with the profile's own country code
    // written out is the same number.)
    const siteChanged = !!res.changed && !samePhone(res.actual, values?.[0], homeCode);
    if (siteChanged) Object.assign(entry, { unsure: true, verify: "changed", check_note: CHANGED_NOTE });
    // Typed first by a hint (085-D): the record says so, and the app never counts it for that hint.
    filled.set(field.id, { field, snap, values, fill: fillNo, entry, method, fresh: true, ...(siteChanged ? { siteChanged: true } : {}), ...(first ? { hinted: true } : {}) });
    wroteAt.set(field.id, ++writeSeq);
    needYou.delete(field.id);
    already.delete(field.id);
    differs.delete(field.id);
    mark(field, source);
    return res;
  }

  /**
   * One box of a "retype your résumé" section, filled by a section filler
   * (sections/): the page's wrong value is corrected (Undo puts it back), the
   * user's own edits are never touched, a box already right is left as it is.
   * @param {object} field {id, el, kind, question, pick?}
   * @param {string[]} values
   */
  async function putSection(field, values, { correct = true } = {}) {
    if (!values?.length) return { skipped: "no_data" };
    if (declined.has(field.id) || userEdited(field.el)) return { skipped: "user" };
    const ours = filled.get(field.id);
    const now = readField(field);
    if (field.kind === "chips" && now.trim() && !correct) return { skipped: "has_value" };
    if (field.kind !== "chips") {
      if (ours && !agrees(field, now, ours.entry.value)) return { skipped: "user" }; // changed since: theirs
      if (now.trim() && values.some((v) => agrees(field, now, v))) return { ok: true, already: true };
      if (now.trim() && !ours && !correct) return { skipped: "has_value" };
    }
    const prior = !ours && now.trim() !== "";
    const res = await fillOne(field, values, "profile");
    if (res.ok && prior) filled.get(field.id).entry.corrected = true;
    // Skills the site doesn't offer (spec 037): listed, never dropped silently.
    if (res.notAdded?.length || res.untried?.length) notAdded(field, res.notAdded || [], res.untried || []);
    else if (!res.ok) leave(field, res.reason || "rejected");
    return res;
  }

  /**
   * "Workday didn't have these: Cobol, M365" (spec 050): a plain note beside
   * the skills that went in, not an error — with the ones the time ran out
   * for said apart (they may be there). `field.site`: the site's name.
   */
  function notAdded(field, names, untried = []) {
    const cut = (s) => (s.length > 200 ? `${s.slice(0, 199)}…` : s);
    const parts = [];
    if (names.length) parts.push(`${field.site || "The site"} didn't have these: ${names.join(", ")}`);
    if (untried.length) parts.push(`No time left to look for: ${untried.join(", ")}`);
    needYou.set(field.id, {
      field,
      fill: fillNo,
      item: { id: field.id, label: cut(parts.join(". ")), reason: "not_added", kind: field.kind, options: [], names, ...(untried.length ? { untried } : {}) },
    });
  }

  /**
   * A box the page itself says is required and still empty (Workday's inline
   * "required" error, spec 050): listed for the user. One already listed
   * keeps its reason and choices, and is marked required.
   */
  function flagRequired(field) {
    const listed = needYou.get(field.id);
    if (listed) {
      listed.item.required = true;
      return;
    }
    if (filled.has(field.id) || hasValue(field)) return;
    field.hints = { ...(field.hints || {}), required: true };
    leave(field, "required");
  }

  /**
   * A Workday date the résumé gives only the year of (074 A2): listed with
   * that year ready ("MM/2023"), so the user adds just the month. Nothing is
   * written: a month is never made up.
   */
  function dateYearOnly(field, year) {
    if (filled.has(field.id) || declined.has(field.id) || userEdited(field.el)) return;
    field.hints = { ...(field.hints || {}), required: true };
    leave(field, "required", undefined, undefined, `Your résumé gives only the year, ${year}. Add the month.`);
    const x = needYou.get(field.id);
    if (x) x.item.prefill = `MM/${year}`;
  }

  /** `key`: the profile answer a "Not in your profile yet" box wants (Add to profile, spec 034).
   * `note`: why it's left, in a few words ("This job pays $28–$38 an hour…", spec 052).
   * `hint`: the user's own earlier answer the quick card shows ({how: "kept" | "near", answer, question}, spec 060 B).
   * `earlier`: an earlier answer only said beside it, never offered to use (080 B3: another job's "How did you hear"). */
  /** `{section, block}` of a box in a job or school block of the last fill, else {}. */
  function placeOf(id) {
    const p = lastPlaces.get(id);
    return p && (p.section === "job" || p.section === "education") ? { section: p.section, block: p.block || 0 } : {};
  }

  /** An essay box whose text belongs to one application: a cover letter, "why us", "why this role". */
  function oneApplicationEssay(field) {
    return isCoverLetterText(field) || ONE_APPLICATION.test(String(field.question || ""));
  }

  function leave(field, reason, saved, key, note, hint, earlier) {
    // A reason this list doesn't know is still listed (spec 060): the panel
    // says "left for you" in plain words, never nothing. Only what is left
    // on purpose with nothing to say stays out (and a file box that is
    // neither the résumé's nor the letter's, unless the page requires it).
    if (!reason || QUIET_REASONS.has(reason)) return;
    // A box in a marketing sign-up form of its own (a footer newsletter, 073): left quietly.
    if (reason === "marketing" && field.hints?.signup) return;
    if (reason === "other_file" && !field.hints?.required) return;
    const tried = triedWith.get(field.id);
    triedWith.delete(field.id);
    needYou.set(field.id, {
      field,
      fill: fillNo,
      ...(tried ? { src: tried } : {}),
      item: {
        id: field.id,
        label: shortLabel(field.question, field.kind),
        reason,
        kind: field.kind,
        options: optionLabels(field),
        // Required ones are listed first in the panel (spec 044).
        ...(field.hints?.required ? { required: true } : {}),
        ...(saved ? { saved } : {}),
        // A box's own limit, for "Write it for me" (086 B) and "Use AI" (087 US8).
        ...(field.hints?.maxLength > 0 ? { max: field.hints.maxLength } : {}),
        // In a past job's or a school's block (087 US9): which one, for the résumé help.
        ...placeOf(field.id),
        ...(key && reason === "no_data" ? { key } : {}),
        ...(note ? { note: String(note).slice(0, 200) } : {}),
        // A self-identification box (spec 060): answered on the page, never from the panel's list.
        ...(reason === "no_option_match" && fieldGuard(field) === "sensitive" ? { only_you: true } : {}),
        // Quick cards (spec 060 B). `personal`: never sent for an AI suggestion (said
        // either way: a page reader too old to say is never asked about). `own_ok`:
        // a personal question with choices — the user's own tap on a card answers it
        // (that very choice) and is kept as theirs. `hint`: their earlier answer (`same`: a near
        // wording that says the same words — the only kind "Use all" may take).
        personal: personalQuestion(field),
        ...(LIST_KINDS.has(field.kind) && ownQuestionKey(field) ? { own_ok: true } : {}),
        ...(earlier && !secretField(field) ? { earlier: String(earlier).slice(0, 120) } : {}),
        ...(hint?.answer && !secretField(field) ? { hint: { how: hint.how === "kept" ? "kept" : "near", answer: String(hint.answer).slice(0, 300), ...(hint.question ? { question: String(hint.question).slice(0, 200) } : {}), ...(hint.how !== "kept" && hint.same ? { same: true } : {}) } } : {}),
      },
    });
    if (reason !== "sensitive") mark(field, "need");
  }

  /** A box that already held the right answer: listed, never filled again. */
  function alreadyFilled(field, value) {
    if (filled.has(field.id)) return;
    differs.delete(field.id);
    already.set(field.id, { field, item: { id: field.id, label: shortLabel(field.question, field.kind), kind: field.kind, value: String(value ?? "").slice(0, 200) } });
  }

  /**
   * A box the page filled with something else than the profile says (an old
   * email, a past city, spec 044): never counted as already right, never
   * written over silently — "check this", with the profile's value one press
   * away (useWanted).
   */
  function differsFrom(field, now, values, note) {
    if (filled.has(field.id)) return;
    already.delete(field.id);
    differs.set(field.id, {
      field,
      values,
      item: {
        id: field.id,
        label: shortLabel(field.question, field.kind),
        kind: field.kind,
        value: String(now ?? "").slice(0, 200),
        want: String(values[0] ?? "").slice(0, 200),
        // Nothing in the profile for it (spec 056): why it's listed, no "Use mine".
        ...(note ? { note } : {}),
        // Where the user lives (0.55.1): "Use my profile's place".
        ...(PLACE_KEYS.has(profileKeyFor(field)) ? { place: true } : {}),
      },
    });
  }

  /** "Use my profile's" on a "check this" box: the profile's value goes in (Undo puts the page's back). */
  async function useWanted(id) {
    const x = differs.get(id);
    if (!x || !x.values.length || !onPage(x.field) || userEdited(x.field.el)) return { ok: false };
    // A place box that suggests as you type gets its suggestion picked (0.55.1).
    x.field.place = PLACE_KEYS.has(profileKeyFor(x.field));
    // The user's own "Use mine": a list blocked after a wrong pick is theirs to try (090 FR-404).
    const res = await fillOne(x.field, x.values, "profile", { user: true });
    if (res.ok) {
      filled.get(x.field.id).entry.corrected = true;
      differs.delete(id);
      viaPanel(x.field.id, "left_unsure", "page_differs");
      // The email: every box meaning it that held the same other address
      // (iCIMS' Login beside its Email, 074 A3) gets the user's too.
      if (emailLike(x.field, "email") && EMAIL_SHAPE.test(String(x.values[0] || "").trim())) {
        for (const f of emailBoxes()) {
          if (f.id === x.field.id || userEdited(f.el) || !sameEmail(readField(f), x.item.value)) continue;
          const r = await fillOne(f, [String(x.values[0]).trim()], "profile");
          if (r.ok) {
            filled.get(f.id).entry.corrected = true;
            differs.delete(f.id);
          }
        }
      }
    }
    return res;
  }

  /**
   * Fill everything known, instantly. Fields that already hold something are
   * left as they are (the user's or the page's own value). `decider` (084,
   * profile/resolveClient.js): the answer matcher's decisions for the boxes
   * no taught box, shared rule or résumé section covers, used only when the
   * user's matcher mode is `on`. Without it, today's path.
   * @param {import("./resolve.js").Copy} copy
   * @returns {Promise<{leftovers: object[]}>}
   */
  async function fillKnown(copy, { auto = false, onProgress, skipFiles = false, decider = null } = {}) {
    fillNo++;
    sectionWays = { byClass: copy?.work?.mode === "on" };
    // Some fills go without hints (HOLD_OUT): only those keep testing a hint.
    knowHere = hintsForFill(copy.knowHow, systemOf(doc.location?.href || ""), (deps.random || Math.random)());
    legacySeen.clear();
    const leftovers = [];
    // A review page (spec 056): its rows are compared, never changed.
    const review = readReview(doc);
    reviewed = review ? { url: doc.location?.href || "", items: reviewChecks(review, copy.values) } : { url: "", items: [] };
    const focusAtStart = deepActive();
    if (!auto) declined.clear(); // a press means: fill again, undone ones too
    // A suggestion whose field left the page (a new step) is gone.
    for (const [id, x] of suggestions) if (!x.field.el.isConnected) suggestions.delete(id);
    // Education and the current job go into the FIRST block that asks.
    const once = new Set();
    const list = scan();
    // Boxes the user pointed at and taught on this site come first (spec 017).
    const site = siteKey(doc.location?.href || "");
    // (Boxes taught before 0.34 on Paycom/ADP are keyed by the host alone.)
    const host = doc.location?.hostname || "";
    // An Address Line 2 box here takes the unit; without one it stays on the street line (spec 052).
    const line2Box = list.some((f) => f.kind === "text" && profileKeyFor(f) === "address_line2");
    // Several phone boxes (071 A): the number goes into the main one only
    // (never a past job's or a reference's box: those aren't the user's).
    const mine = classifySections(list, sectionWays);
    const homePhone = /^home$/i.test(copy.values?.phone_type?.[0] || "");
    const otherPhones = otherPhoneBoxes(list.filter((f) => !mine.has(f.id)), { home: homePhone });
    // A past job with no location: the user's own kept answer for it (071 A).
    const history = withKeptLocations(copy.history, copy.answers);
    copy = { ...copy, site, host, line2Box, otherPhones, history }; // this site's own answers first (spec 018)
    // A phone shown with the profile's own country code is the profile's number (spec 056).
    homeCode = dialCode(copy.values?.phone_country);
    // (091 climb 2) The main phone box's own country picker (intl-tel-input)
    // shows another country's code: on a press, the profile's country is
    // picked in it first, as a person would, so the number can go in. Only
    // an empty box the user hasn't touched; a picker that can't be set keeps
    // its "Pick +1 in its list first" note.
    const homeDigits = homeDial(copy.values);
    if (!auto && homeDigits && carryOn(copy)) {
      for (const f of list) {
        if (typeof f.hints?.itiDial !== "string" || f.hints.itiDial === homeDigits) continue;
        if (profileKeyFor(f) !== "phone" || otherPhones.has(f.id) || mine.has(f.id) || hasValue(f) || userEdited(f.el)) continue;
        const picked = await pickItiCountry(f.el, homeDigits, isoOfCountry(copy.values?.country?.[0])).catch(() => false);
        if (picked) f.hints.itiDial = itiDialCode(f.el) ?? f.hints.itiDial;
      }
    }
    // A Create Account page (spec 034): the email (and "confirm email") only.
    // Passwords are never even seen (scan.js leaves them out); the agreement
    // is listed for the user; anything else (a security question) is theirs.
    const signup = isSignupPage(everything);
    // A page that marks its required boxes (spec 041): an optional box Job
    // Catcher has nothing for is left empty quietly, never "for you".
    const marksRequired = list.some((f) => f.hints?.required);
    let taught = new Map();
    // Boxes the shared rule map knows on this site (072 D1), after the taught ones.
    let ruled = new Map();
    let places = new Map();
    // A past job's follow-up boxes (085 C, work_experience on): which job's block each is in.
    let follow = null;
    // Where each box sits: taught boxes, and which past job or school each
    // "retype your résumé" box belongs to (spec 018, 020) — worked out over
    // the whole page in order, so a box that shows up later finds its block.
    const place = (all) => {
      taught = matchTaught((copy.taught || []).filter((t) => t.site === site || t.site === host), all);
      ruled = matchTaught(rulesHere(copy.rules, doc.location?.href || ""), all.filter((f) => !taught.has(f.id)));
      const sections = classifySections(all, sectionWays);
      const blockOf = createJobBlocks();
      const schoolOf = createJobBlocks();
      places = new Map(
        all.map((field) => {
          const section = sections.get(field.id) || "";
          const part = section === "job" ? jobPart(field) : section === "education" ? eduPart(field) : "";
          const block = part ? (section === "job" ? blockOf : schoolOf)(part, field) : 0;
          return [field.id, { section, part, block }];
        }),
      );
      follow = copy.work?.mode === "on" ? followUpPlaces(all, places) : null;
      lastPlaces = places;
    };
    // "Confirm email" says what the page's own Email box holds (spec 041).
    const confirmCopy = (field) => {
      if (!emailLike(field, "email_confirm")) return copy;
      const typed = pageEmail();
      return typed ? { ...copy, values: { ...copy.values, email_confirm: [typed] } } : copy;
    };

    /** One follow-up box of a past job's block (085 C): its job's kept answer, or a card. */
    async function followUpBox(field, fu) {
      // No résumé's jobs on this fill (the panel's one tap still to come): nothing asked yet.
      if (!copy.history?.work?.length) return;
      const job = fu.block == null ? null : copy.history.work[fu.block];
      // The block's company box holding another employer (the user's own
      // edit): whose block this is can't be told, so it's asked, never kept.
      const there = fu.company ? readField(fu.company).trim() : "";
      const key = there && job && !agrees(fu.company, there, job.company) ? "" : workKey(job);
      const kept = key ? followUpValues(fu.kind, copy.work?.follow_ups?.[key]?.[fu.kind])[0] || "" : "";
      // A box with choices: only its option saying exactly the kept answer
      // ("N/A" never into "No"), else a card. Never a near one.
      const value = kept ? followUpChoice(field, kept) : "";
      if (value) {
        const pick = field.kind === "combobox" && !field.pick;
        if (pick) field.pick = (opts) => opts.findIndex((o) => sameFollowUp(o.label, kept));
        const res = await putSection(field, [value], { correct: false });
        if (pick) delete field.pick;
        if (res?.ok || res?.skipped) return;
      }
      leave(field, "work_follow_up", undefined, undefined, followUpNote(fu.kind, key ? job : null));
      // Its answer is kept for this job only (`key` "": the block's job can't
      // be told, so it's kept nowhere); never offered to the AI (`personal`).
      const left = needYou.get(field.id);
      if (left) Object.assign(left.item, { personal: true, work: { key, kind: fu.kind, label: key ? jobLabel(job) : "" } });
    }

    async function fillBox(field) {
      const { section, part, block } = places.get(field.id) || { section: "", part: "", block: 0 };
      if (declined.has(field.id)) return;
      // A box no driver can work (085 B1): never decided, asked of the AI or
      // written — listed for the user (a secret's or a self-ID's own reason
      // first), unless it already holds something.
      if (field.kind === "unknown") {
        if (!hasValue(field)) leave(field, ["secret", "sensitive", "consent"].find((g) => g === fieldGuard(field)) || "unknown_widget");
        return;
      }
      // Filled by Job Catcher before: left — except a past job's or school's
      // part on a press, still as we left it, which follows the résumé now
      // chosen (another résumé picked since the last press).
      const mine = filled.get(field.id);
      if (mine && (auto || !part || !agrees(field, readField(field), mine.entry.value))) return;
      // A box the page filled itself: left alone — except a past job's or a
      // school's part, which is corrected from the résumé when it's wrong
      // (an applicant system's own résumé reading cuts titles; spec 020).
      // (A list showing its first choice only because nothing was picked —
      // iCIMS' "Hr." — holds nothing yet, spec 044.)
      const prefilled = field.kind !== "file" && hasValue(field) && !(browserDefault(field) && !userEdited(field.el));
      // A box the user emptied stays empty, after a re-draw, a step change or
      // a reload too (spec 036: the Phone Extension refilled on a revisit).
      if (!prefilled && field.kind !== "file" && userEdited(field.el)) return;
      // "Reason for leaving", "Supervisor", "May we contact?" in a past job's
      // block (085 C, work_experience on): that job's own kept answer, else a
      // card naming the job. Never a custom answer. A box the page filled stays.
      const fu = follow?.get(field.id);
      if (fu) return prefilled ? undefined : followUpBox(field, fu);
      const fieldCopy = confirmCopy(field);
      // (Only on a press: on a step filled by itself, a filled box stays as it is.)
      if (prefilled && (auto || !part || taught.has(field.id) || userEdited(field.el))) {
        // Already holding what Job Catcher would put there (Chrome's own
        // autofill put the email in): "Already filled", not silence (spec 034)
        // — only when it agrees with the profile; anything else there is
        // "check this", never counted as right (spec 044).
        if (!mine && !part && !taught.has(field.id) && !userEdited(field.el)) {
          const d = resolve(field, fieldCopy);
          const now = readField(field);
          // What the profile says for this box, when the decision came from a
          // remembered answer (a site's old "100,000" saved as this company's
          // salary, spec 052): a box that disagrees with the profile is "check
          // this", never counted as done.
          const mineNow = !d.skip && d.source === "learned" && d.key ? profileSays(field, d.key, fieldCopy) : null;
          if (!d.skip && (!signup || SIGNUP_KEYS.has(d.key))) {
            // The user's own name or address as the site re-wrote it from the
            // résumé ("123 main st", "4" for "Unit 4", spec 052): the
            // profile's own words go in, on a press only (Undo puts it back).
            // (A step filled by itself changes no filled box: "check this".)
            // A box the page names as the legal first name (Workday's
            // legalName) holding the go-by name (its reading of the résumé):
            // the legal name goes in. Anywhere else a go-by name may be the
            // user's own choice: "check this", the legal name one tap away.
            const exact =
              d.source === "profile" && field.kind === "text" && RETYPE_KEYS.has(d.key)
                ? d.values.find((v) => reformatOf(d.key, now, v)) ||
                  (d.key === "first_name" && legalNameBox(field) && goByName(now, fieldCopy) ? d.values[0] : null) ||
                  (d.key === "preferred_name" && legalInPreferredBox(now, fieldCopy) ? d.values[0] : null)
                : null;
            if (exact && auto) differsFrom(field, now, [exact]);
            else if (exact) {
              const res = await fillOne(field, [exact], d.source);
              if (res.ok) filled.get(field.id).entry.corrected = true;
            } else if (mineNow && !mineNow.some((v) => agrees(field, now, v))) differsFrom(field, now, mineNow);
            else if (d.values.some((v) => agrees(field, now, v))) alreadyFilled(field, now);
            // (A place the page holds that isn't the profile's — the site's
            // reading of an old résumé, or what the user typed before — is
            // "check this" too, with the profile's place one tap away: never
            // written over by a press, 0.55.1 review.)
            else if (!section && d.source === "profile" && d.key && !d.sensitive && field.kind !== "checkbox") differsFrom(field, now, d.values);
          } else if (!signup && now.trim()) {
            // An old draft's answer where the profile has none (spec 056): a
            // phone extension the profile doesn't keep ("1234"), where this
            // job was found when that isn't known ("LinkedIn Jobs" from
            // another job): "check this", never "already filled", never
            // written over.
            const note = draftNote(field, d);
            if (note) differsFrom(field, now, [], note);
          }
        }
        return;
      }
      if (field.kind === "file" && (field.el.files?.length || skipFiles)) return;
      // The résumé is already up on this page (the site re-drew its box
      // empty): never a second copy (spec 029). The résumé's boxes are
      // uploadResume's alone: never tried again here (spec 037).
      if (field.kind === "file" && (uploadRan || resumeShown()) && isResumeUpload(field)) return;
      // A box that shows the résumé's name is the résumé's: never a cover
      // letter (or anything else) in it (spec 031).
      if (field.kind === "file" && attachedName && [(field.mark || field.el)?.textContent, field.hints?.area].join(" ").includes(attachedName)) return;
      const entry = section === "education" ? copy.history?.education?.[block] : copy.history?.work?.[block];
      // A taught box passes the same last look as any other (spec 053):
      // never a taught amount of pay, a taught name, or a legal answer by a
      // loose match.
      // The answer matcher (084 contracts section 2): a box a shared rule
      // fills today is still the rule's (step 1); any other box no taught box
      // or résumé section covers gets the matcher's decision, and today's
      // reading only as its last layer (D52).
      const ruledToday = () => {
        const r = ruled.get(field.id);
        return !!r && !!ruleDecision(field, r, fieldCopy, resolve(field, fieldCopy));
      };
      const viaMatcher = !!decider && !taught.has(field.id) && !section && field.kind !== "file" && !ruledToday();
      let d = taught.has(field.id)
        ? gate(field, fieldCopy, taughtDecision(field, taught.get(field.id), fieldCopy))
        : section
          ? sectionDecision(field, section, part, entry, fieldCopy)
          : viaMatcher
            ? decider.decide(field, fieldCopy, () => resolve(field, fieldCopy))
            : resolve(field, fieldCopy);
      if (d?.pending) return LATER;
      // What the fill record says about the matcher's part (data-model 1.2): the field and the layer, never a value.
      if (viaMatcher) {
        Object.assign(field, { matchKey: d.fieldKey || null, matchLayer: d.matchLayer || null });
        // A box the user picked a field for ("Which is this?") stays that field's.
        if (!matched.get(field.id)?.chosen) matched.set(field.id, { field, fieldKey: d.matchField || null, layer: d.matchLayer || null, decision: matchDecision(d), transform: d.transform || null });
      } else delete field.matchLayer;
      // The shared rule map (072 D1): only where the reading above has nothing.
      const rule = !taught.has(field.id) && !section && !viaMatcher ? ruled.get(field.id) : null;
      if (rule) {
        const r = ruleDecision(field, rule, fieldCopy, d);
        if (r) {
          d = r;
          field.ruleKey = rule.profile_key; // the fill record's meaning
        } else if (d.key && d.key !== rule.profile_key) ruleConflicts.add(field.id);
      }
      // A meaning enough people agreed on (072 D4): only where neither the
      // reading nor a rule had anything, matched by the question's hash.
      const votes = !rule && !taught.has(field.id) && !section && d.skip === "unknown" && !d.key ? fieldCopy.rules?.votes : null;
      if (votes?.length && fieldCopy.rules?.enabled === true) {
        const v = await voteFor(field, votes, systemOf(doc.location?.href || "")).catch(() => null);
        const r = v ? ruleDecision(field, { profile_key: v.meaning }, fieldCopy, d) : null;
        if (r) {
          d = r;
          field.ruleKey = v.meaning;
          field.ruleVia = "vote";
        }
      }
      // A degree in a list (074 A7: "A.A.S." took iCIMS' "Associate of
      // Science (AS)" by its first word): only the choice that IS it, by
      // level and kind; none sure — the user's, with why.
      if (!d.skip && (d.key === "degree" || d.key === "edu_degree") && LIST_KINDS.has(field.kind)) d = degreeDecision(field, d);
      // Today's reading of the box, for shadow mode's comparison (084): a key, never a value or the words of a kept answer's question.
      if (!viaMatcher && !section && field.kind !== "file") legacySeen.set(field.id, { field, legacy: legacyReading(d, taught.has(field.id)) });
      if (signup && !(d.key && SIGNUP_KEYS.has(d.key))) {
        if (d.skip === "consent") leave(field, "consent");
        return;
      }
      if (prefilled) {
        // The page's own end date on the current job (iCIMS' reading of the
        // résumé, spec 054): the user's, with why — never kept as right.
        if (d.skip && d.key === "job_end") {
          leave(field, "not_on_resume", undefined, d.key, CURRENT_END_NOTE);
          // Listed although the box holds something: what it holds is the page's guess.
          const left = needYou.get(field.id);
          if (left) left.item.page_value = true;
          return;
        }
        if (d.skip) return; // nothing better to put there: the page's stays
        const now = readField(field);
        if (d.values.some((v) => agrees(field, now, v))) return;
        const res = await fillOne(field, d.values, d.source);
        if (res.ok) filled.get(field.id).entry.corrected = true;
        return;
      }
      if (d.skip) {
        // A box for the cover letter, and no letter for this job (spec 037).
        if (d.key === "cover_letter_file" && d.skip === "no_data") coverState ||= "no_file";
        // A yes/no checkbox nobody requires: unticked already says no (spec 034).
        // A list on its first choice, or a box nobody's (a work phone), with
        // nothing to put there: as it was (spec 044).
        if (d.quiet || browserDefault(field) || (NEVER_LISTED.has(d.key) && !field.hints?.required)) return;
        // (091, a fresh live page) A box read as a profile field the profile
        // keeps empty ("…work from our office 3 days per week?" as the
        // on-site preference) was left a bare "New question" though the user
        // had answered it on another site: it goes to answer once too (a
        // card or the user's own sure answer), never to the AI passes. Never
        // a self-identification box, and never one left with its own note.
        const emptyField = d.skip === "no_answer" && !d.note && !d.sensitive && !!(d.field_key || d.fieldKey) && !/^selfid\./.test(String(d.field_key || d.fieldKey));
        if (emptyField && carryOn(copy) && AI_KINDS.has(field.kind) && !isPhoneExtension(field)) {
          leftovers.push(field);
          onceOnly.add(field.id);
          tentative.delete(field.id);
        } else onceOnly.delete(field.id);
        if ((d.skip === "unknown" || d.skip === "new_question") && AI_KINDS.has(field.kind) && !isPhoneExtension(field)) {
          leftovers.push(field);
          // A near wording's answer (offered, never filled by the rules): the
          // AI's reading may confirm it (071 C). Never sent to the AI.
          if (d.hint?.how === "near" && d.hint.answer) tentative.set(field.id, String(d.hint.answer));
          else tentative.delete(field.id);
        }
        // An optional box with nothing to put in it (Middle Name, a third
        // address line, a past job's supervisor or a school's GPA): left empty.
        // A phone extension nobody requires (Workday's optional "Phone
        // Extension", 053): the profile has none, so it stays empty quietly.
        if (isPhoneExtension(field) && !field.hints?.required) return;
        if (marksRequired && !field.hints?.required && (QUIET_OPTIONAL.has(d.skip) || (d.skip === "no_data" && QUIET_NO_DATA.has(d.key)) || (section && d.skip === "unknown"))) return;
        // An essay answer saved before, or an answer to a near rewording, is
        // offered ("Use saved answer"), never filled.
        // 091 FR-109: never on a cover letter or a question about this one
        // company or job: text written for another employer is not offered
        // here (that row has "Write a draft").
        const saved = d.skip === "essay" ? (oneApplicationEssay(field) ? undefined : (copy.answers || []).find((a) => a.question_key === answerKey("essay", "", field.key))?.answer) : d.offer;
        leave(field, d.skip, saved, d.key, d.note, d.hint, d.earlier);
        // The matcher's own reasons name the catalog field, and "Which is this?" its two choices (084 contracts 4).
        const left = viaMatcher && d.matchLayer !== "legacy" ? needYou.get(field.id) : null;
        if (left && (d.field_key || d.key)) left.item.key = d.field_key || d.key;
        if (left && d.choices?.length) left.item.choices = d.choices;
        return;
      }
      if (ONCE_KEYS.has(d.key)) {
        if (once.has(d.key)) return;
        once.add(d.key);
      }
      // A file: once per box per step, like the résumé (spec 037).
      if (field.kind === "file" && d.values[0] instanceof File) {
        const r = await attachFile(field, d.values[0], d.key === "cover_letter_file" ? "cover_letter" : "resume", d.source);
        if (d.key === "cover_letter_file") coverState = r.state;
        if (r.state === "failed") leave(field, "rejected");
        return;
      }
      // A sensitive answer the user turned on (spec 044): the writer may pick
      // it — for this write only, never left on the kept field (a later Fix
      // or put-back can't pick a self-ID choice by it).
      field.sensitiveOk = !!d.sensitive;
      // A list whose choices show only when opened (Workday's "Select One"):
      // the user's sensitive choices are picked by meaning there (spec 052).
      const ownPick = d.sensitive && d.choices && field.kind === "combobox" && !field.pick;
      if (ownPick) field.pick = (opts) => sensitivePick(d.choices, opts, d.sensitiveKind, field.question, d.wide !== false);
      // A work-authorization answer or a sponsorship follow-up in such a list:
      // the one choice that says it, by meaning, once shown (spec 053).
      else if (d.pick && field.kind === "combobox" && !field.pick) field.pick = d.pick;
      // A list you search by typing (091): read by meaning only once the search found nothing.
      if (d.lastPick && field.kind === "combobox") field.lastPick = d.lastPick;
      // A place box may be a typeahead (Lever's location): its suggestion is picked.
      field.place = PLACE_KEYS.has(d.key);
      // A City list's choice must be the user's town in their state (053).
      field.placeAs = d.key === "city" && (d.source === "profile" || d.source === "rule") ? fieldCopy.values?.location || null : null;
      let res;
      try {
        res = await fillOne(field, d.values, d.source);
      } finally {
        field.sensitiveOk = false;
        if (ownPick) delete field.pick;
        delete field.lastPick;
      }
      // An old remembered answer the profile overrode: offered to forget (0.55.1).
      if (res.ok && d.stale && filled.has(field.id)) filled.get(field.id).entry.stale = d.stale;
      // "Your answer on <site>" (090 FR-101): where the matcher's answer was given.
      if (res.ok && d.origin && filled.has(field.id)) filled.get(field.id).entry.origin = d.origin;
      // An answer that may not fit this job (the profile's usual "How did you
      // hear", a company's family, spec 057): filled, and "check this" with why.
      if (res.ok && d.check && filled.has(field.id)) Object.assign(filled.get(field.id).entry, { unsure: true, check_note: d.check });
      // A date the writer worked out (a picker's date from the notice period, 072 D2b): "check this", with where it came from.
      else if (res.ok && res.note && filled.has(field.id)) Object.assign(filled.get(field.id).entry, { unsure: true, check_note: res.note });
      if (d.key === "cover_letter") coverState = res.ok ? "attached" : "failed";
      // The kept answer this box was filled from (spec 060): counted as used,
      // and seen again when the user leaves it as it is.
      if (res.ok && d.learnKey && filled.has(field.id)) filled.get(field.id).learnKey = d.learnKey;
      // A kept answer and no choice that means it (a list drawn only when opened too): said so.
      if (!res.ok && d.kept && res.reason === "no_option") leave(field, "no_option_match", undefined, d.key, noMatchNote(d.kept), { how: "kept", answer: d.kept, question: d.keptQuestion });
      else if (!res.ok) leave(field, d.sensitive ? "sensitive" : res.reason || "rejected", undefined, undefined, d.sensitive ? undefined : res.note);
    }

    // The answer matcher (084): its local match at once, the rest asked of
    // the server in one message; boxes waiting on the server are filled when
    // it answers (a box the user typed in meanwhile is theirs: fillBox's own
    // checks), the focus left where the user put it.
    const matcherStart = (boxes) =>
      decider?.start(boxes.filter((f) => !taught.has(f.id) && !places.get(f.id)?.section && f.kind !== "file" && f.kind !== "unknown" && !declined.has(f.id) && !filled.has(f.id) && !hasValue(f)));
    async function fillLater(boxes) {
      if (!boxes.length) return;
      await decider.wait();
      const active = deepActive();
      for (const f of boxes) if (f.el.isConnected) await fillBox(f);
      if (active && active !== deepActive() && userEdited(active)) active.focus?.();
    }

    place(list);
    matcherStart(list);
    const seen = new Set();
    const later = [];
    let i = 0;
    // A Country list before the State list its form draws above it (087 T501).
    for (const field of parentFirst(list)) {
      onProgress?.(++i, list.length);
      seen.add(field.id);
      if ((await fillBox(field)) === LATER) later.push(field);
    }
    await fillLater(later);
    // Boxes the page shows or switches on while it's filled (Dayforce's
    // State list once the Country is chosen, spec 041; a Workday question that
    // shows the next one, spec 044): another look while new ones appear, six
    // at most, in the page's order — only while it's still this step (the
    // next one, drawn in place, gets its own fill).
    const sameStep = () => list.filter((f) => f.el.isConnected).length >= list.length * 0.8;
    // Did this fill just choose something that may show a follow-up question?
    const choseIn = (boxes) => boxes.some((f) => REVEALS.has(f.kind) && filled.get(f.id)?.fill === fillNo);
    let chose = choseIn(list);
    for (let pass = 0; pass < 6; pass++) {
      await sleep(PASS_MS);
      if (!sameStep()) break;
      let all = scan();
      let fresh = all.filter((f) => !seen.has(f.id));
      // Nothing new yet after a choice: a little longer (bounded) before giving up.
      const end = chose ? Date.now() + REVEAL_WAITS.ms : 0;
      while (!fresh.length && Date.now() < end) {
        await sleep(REVEAL_WAITS.stepMs);
        if (!sameStep()) break;
        all = scan();
        fresh = all.filter((f) => !seen.has(f.id));
      }
      if (!fresh.length || !sameStep()) break;
      place(all);
      matcherStart(fresh);
      const waiting = [];
      for (const field of parentFirst(fresh)) {
        seen.add(field.id);
        if ((await fillBox(field)) === LATER) waiting.push(field);
      }
      await fillLater(waiting);
      chose = choseIn(fresh);
    }
    if (sameStep() && !signup) await formDates();
    if (sameStep()) await putBack();
    if (sameStep()) await readNeedChoices();
    // Confirm Email says what the Email box says now, whoever filled it (the
    // site's reading of the résumé may have, mid-fill): on a press only
    // (spec 041). The Email box itself is never written over.
    // The site's reading of the résumé Job Catcher just put up wrote its
    // email into the user's boxes (Email, iCIMS' Login, 074 A3): put back.
    // (Read before emailsBack forgets it: the boxes as they were at this press's upload.)
    const atUpload = emailsAtUpload;
    if (sameStep()) await emailsBack(copy);
    // The résumé's address the site put in after Job Catcher's upload, this
    // press or just before the site's reload (079 C1): the profile's goes in.
    if (sameStep() && !signup) await resumeEmailsOut(copy, atUpload);
    if (!auto) await sameConfirmEmail();
    // The focus is never left in a box Job Catcher wrote (it moves into each
    // box it writes): the user's next keys go where they choose (spec 041 review).
    const active = deepActive();
    if (active && active !== focusAtStart && !userEdited(active) && [...filled.values()].some((x) => x.field.el === active)) active.blur?.();
    if (skipFiles) coverState = null; // the step filled by itself left the files alone
    else if (!coverState && (copy.coverLetterFile || copy.coverLetterText) && !list.some(letterBox)) coverState = "no_box";
    // The step this fill was for: the page now, unless it moved on to its
    // next step mid-fill (that one gets its own fill).
    const step = sameStep()
      ? stepFingerprint()
      : list
          .map((f) => f.key)
          .filter(Boolean)
          .join("|");
    // The boxes this fill saw (069 C): only those are said "Required, still empty" (never a next step's before its fill).
    for (const f of list) inAFill.add(f.id);
    // The boxes on the page the fill couldn't use (switched off, hidden): one
    // the page switches on later is this step's follow-up (079 C2).
    const used = new Set(list.map((f) => f.el));
    dormant = [...doc.querySelectorAll("input, select, textarea")].filter((el) => !used.has(el));
    dormantStep = list.slice();
    // A review page's rows count as seen: it was read, not blind.
    return { leftovers: leftovers.filter((f) => !aiAsked.has(f.id)), seen: list.length + (review?.rows.length || 0), step };
  }

  /**
   * Workday's date boxes outside the résumé sections (spec 056, Self
   * Identify's "Date"): the date of the form itself ("Date", "Date signed",
   * "Today's date") gets today's date; any other date (a birth date) is
   * listed for the user as one question by its own name — never "Month"
   * alone, never passed over. A date with anything in it already is left.
   */
  async function formDates() {
    for (const dt of workdayFormDates(doc)) {
      const parts = [
        ["month", dt.month],
        ["day", dt.day],
        ["year", dt.year],
      ].filter(([, el]) => el);
      const ids = parts.map(([, el]) => fieldId(el));
      if (parts.some(([, el]) => String(el.value || "").trim()) || ids.some((id) => filled.has(id) || declined.has(id))) continue;
      if (parts.some(([, el]) => userEdited(el)) || !onPage({ el: dt.wrapper, mark: dt.wrapper })) continue;
      const box = (el, question, kind) => ({ id: fieldId(el), el, mark: dt.wrapper, kind, question, hints: dt.required ? { required: true } : {}, options: [] });
      const whole = box(parts[0][1], dt.label, "text");
      const formDate = profileKeyFor(whole) === "today_date" && !fieldGuard(whole);
      for (const id of ids) needYou.delete(id);
      if (!formDate) {
        leave(whole, "unknown");
        continue;
      }
      const now = new Date();
      const value = { month: String(now.getMonth() + 1).padStart(2, "0"), day: String(now.getDate()).padStart(2, "0"), year: String(now.getFullYear()) };
      for (const [name, el] of parts) {
        const res = await fillOne(box(el, `${dt.label} · ${name}`, "spin"), [value[name]], "profile");
        if (!res.ok) leave(whole, res.reason || "rejected");
      }
    }
  }

  /**
   * A required list left for the user whose choices show only when it's
   * opened (Workday's "Phone Device Type", 0.55.1): opened, read and closed
   * once, during this fill only — never a pick — so the app can show its
   * choices as buttons. A few at most.
   */
  async function readNeedChoices() {
    let peeks = 0;
    for (const x of current(needYou)) {
      if (peeks >= MAX_PEEKS) break;
      const f = x.field;
      if (f.kind !== "combobox" || x.item.options?.length || !f.hints?.required) continue;
      if (!f.el?.isConnected || hasValue(f) || userEdited(f.el)) continue;
      peeks++;
      const labels = await peekOptions(f).catch(() => []);
      if (labels.length) x.item.options = labels.slice(0, 60);
    }
  }

  /** The element with the focus, inside shadow roots too. */
  function deepActive() {
    let a = doc.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return a && a !== doc.body ? a : null;
  }

  /** The page's own Email box (never a past job's or a reference's). */
  function emailBox() {
    const all = [...fields.values()];
    const sections = classifySections(all, sectionWays);
    return all.find((f) => emailLike(f, "email") && !sections.has(f.id) && onPage(f)) || null;
  }

  /** What the page's own Email box holds ("" empty, null when there's none). */
  function pageEmail() {
    const box = emailBox();
    return box ? readField(box).trim() : null;
  }

  /**
   * A box Job Catcher filled that the page emptied a moment later (Dayforce
   * empties the City when the State changes, spec 041): put back once, after
   * the page has settled. One the user emptied is theirs.
   */
  async function putBack() {
    await sleep(PASS_MS);
    for (const x of current(filled)) {
      if (!MUST_HOLD.has(x.field.kind) || hasValue(x.field) || !String(x.entry.value ?? "").trim() || userEdited(x.field.el)) continue;
      await fillOne(x.field, x.values || [x.entry.value], x.entry.source);
    }
  }

  /**
   * "Confirm email" holds exactly what the page's Email box holds now
   * (spec 041: Dayforce said "Email does not match"): a box on the same form,
   * never one the user typed in or undid. The Email box is never changed.
   * @returns {Promise<number>} how many boxes it wrote (or tried to)
   */
  async function sameConfirmEmail() {
    const box = emailBox();
    const email = box ? readField(box).trim() : "";
    let n = 0;
    if (!email) return n;
    const form = box.el.closest?.("form") || null;
    for (const f of fields.values()) {
      if (!emailLike(f, "email_confirm") || !onPage(f) || userEdited(f.el) || declined.has(f.id)) continue;
      if ((f.el.closest?.("form") || null) !== form) continue;
      if (sameEmail(readField(f), email)) continue;
      n++;
      await fillOne(f, [email], filled.get(f.id)?.entry.source || "profile");
    }
    return n;
  }

  /**
   * The boxes that mean the user's own email address (074 A3): the page's
   * Email box, and a sign-in name box (iCIMS' "Login", autocomplete
   * "username") — never a password (scan.js never sees one), never a past
   * job's or a reference's box.
   */
  function emailBoxes() {
    const all = scan();
    const sections = classifySections(all, sectionWays);
    return all.filter((f) => f.kind === "text" && !sections.has(f.id) && !secretField(f) && onPage(f) && (emailLike(f, "email") || loginBox(f)));
  }

  /**
   * After Job Catcher's résumé upload on this press (074 A3): a box meaning
   * the user's email that the site's résumé reading changed to another
   * address gets back what it held ("the account's address") — or, empty
   * before, the profile's email. Each one checked like any fill; the user's
   * own typing is never touched, a box nobody changed neither.
   */
  async function emailsBack(copy) {
    const at = emailsAtUpload;
    emailsAtUpload = null;
    const mine = String(copy.values?.email?.[0] || "").trim();
    if (!at || !mine) return;
    for (const f of emailBoxes()) {
      if (!at.has(f.id) || userEdited(f.el) || declined.has(f.id)) continue;
      const before = at.get(f.id);
      const now = readField(f).trim();
      if (!EMAIL_SHAPE.test(now) || now === before) continue;
      const want = EMAIL_SHAPE.test(before) ? before : mine;
      if (sameEmail(now, want)) continue;
      const res = await fillOne(f, [want], "profile");
      if (res.ok) filled.get(f.id).entry.corrected = true;
    }
  }

  /**
   * The résumé's own address in a box meaning the user's email (079 C1: the
   * site read the résumé and reloaded — iCIMS' Email and Login — or wrote it
   * after this fill's upload): the profile's email goes in, on a press and on
   * a step filled by itself (Undo puts the page's back). The résumé's is
   * known by the chosen résumé's text. Any other address there (an old one,
   * the site's own saved login) stays "check this" or as it is; a Login box
   * is changed only when it held the very address the Email box did.
   */
  async function resumeEmailsOut(copy, atUpload) {
    // Only after Job Catcher's own upload: a site account that uses the
    // résumé's address (filled from a past visit) is never swapped — "check this".
    if (!atUpload && !uploadedLately()) return;
    const mine = String(copy.values?.email?.[0] || "").trim();
    const theirs = new Set((String(copy.resumeText || "").match(/[^\s@<>()[\]"',;:|]+@[^\s@<>()[\]"',;:|]+\.[a-z]{2,}/gi) || []).map((e) => e.toLowerCase()));
    if (!EMAIL_SHAPE.test(mine) || !theirs.size) return;
    const isMine = (v) => (copy.values?.email || []).some((e) => sameEmail(e, v));
    const boxes = emailBoxes();
    const swapped = new Set();
    for (const login of [false, true]) {
      for (const f of boxes) {
        if (loginBox(f) !== login || (!login && !emailLike(f, "email"))) continue;
        if (userEdited(f.el) || declined.has(f.id)) continue;
        const now = readField(f).trim().toLowerCase();
        if (!theirs.has(now) || isMine(now) || (login && !swapped.has(now))) continue;
        // This press's upload: only a box the site changed since.
        if (atUpload && String(atUpload.get(f.id) ?? "").trim().toLowerCase() === now) continue;
        const res = await fillOne(f, [mine], "profile");
        if (!res.ok) continue;
        filled.get(f.id).entry.corrected = true;
        differs.delete(f.id);
        swapped.add(now);
      }
    }
  }

  /** Did Job Catcher put the résumé up on this site a moment ago (before the site's reload)? */
  function uploadedLately() {
    try {
      const at = Number((doc.defaultView || globalThis).sessionStorage?.getItem(UPLOADED_AT));
      return Number.isFinite(at) && at > 0 && Date.now() - at < UPLOADED_MS;
    } catch {
      return false;
    }
  }

  /** A box the cover letter could go in: its own upload or text box, or one shared with the résumé. */
  const letterBox = (f) => (f.kind === "file" ? isCoverLetterUpload(f) || isSharedUpload(f) : isCoverLetterText(f));

  /** Which box on which step, for "tried once" (spec 037): Workday keeps one
   * address for every step, so its step's name counts too. */
  function fileKey(field, what) {
    const at = String(doc.location?.href || "").split("#")[0];
    return [runId, at, stepName(doc), uploadKind(field), field.key || "", what].join("|");
  }

  /**
   * Attach one file to a box, once per box per step (spec 037): never again
   * while its list shows the file Job Catcher put there (a second press, a
   * fresh Job Catcher), nor for a few minutes after a try the page didn't
   * confirm ("unverified"). Nor when the box's list already shows this very
   * file: its exact name AND its size (a saved draft's, spec 055: two copies
   * of one résumé went up on Workday). The same name with another size, or
   * no size shown, may be another job's résumé (tailored ones share names):
   * nothing sent, never "attached", the user asked to check it (`check`).
   * An old file under another name (spec 029) never stops ours.
   * @returns {Promise<{state: "attached"|"unverified"|"failed", wrote: boolean, check?: boolean}>}
   */
  async function attachFile(field, file, what, source = "profile") {
    const k = fileKey(field, what);
    const keep = (state) => {
      const rec = { s: state, at: Date.now() };
      tried.set(k, rec);
      deps.onFileTried?.(k, rec);
    };
    const rec = tried.get(k);
    // Ours (a record of it): its list may show it shortened or with other words.
    if (rec && fileListed(field, file.name, { loose: true })) {
      if (rec.s !== "attached") keep("attached");
      return { state: "attached", wrote: false };
    }
    if (rec?.s === "unverified" && Date.now() - rec.at < UNVERIFIED_MS) return { state: "unverified", wrote: false };
    // A file of this name already listed in this upload section: never a second copy.
    const shown = listedFileSizes(field, file.name);
    if (shown.length) {
      if (shown.some((sizes) => sameFileSize(sizes, file.size))) {
        keep("attached");
        return { state: "attached", wrote: false };
      }
      leave(field, "check_entry", null, null, `A file named ${file.name} is already there — check it's the right one. Delete it and press Fill to send this job's ${what === "cover_letter" ? "cover letter" : "résumé"}.`);
      return { state: "failed", wrote: false, check: true };
    }
    const res = await fillOne(field, [file], source);
    if (res.ok) {
      keep("attached");
      return { state: "attached", wrote: !res.already };
    }
    if (res.reason === "unverified") {
      keep("unverified");
      return { state: "unverified", wrote: true };
    }
    return { state: "failed", wrote: false };
  }

  /** Did the résumé go up on this page, and does the page still show it? */
  function resumeShown() {
    const here = doc.location?.href || "";
    return attachedOn === here && !!attachedName && (doc.body?.textContent || "").includes(attachedName);
  }

  /**
   * Upload the résumé before anything else: many applicant systems read it
   * and rewrite the form (spec 016, research R7). True when a file was sent
   * to the page now. A box for the résumé and the cover letter gets the
   * letter too, after it (spec 037).
   */
  async function uploadResume(copy, { auto = false } = {}) {
    if (!auto) declined.clear(); // a press means: fill again, undone ones too
    uploadRan = true;
    coverState = null;
    const boxes = scan().filter((f) => f.kind === "file" && isResumeUpload(f));
    const before = new Map(emailBoxes().map((f) => [f.id, readField(f).trim()]));
    const sent = await putResume(boxes, copy);
    emailsAtUpload = sent ? before : null;
    // Kept on this site for a moment, through the reload a site does once it
    // has read the résumé (iCIMS' ?resumeSubmitted=1, 079 C1).
    if (sent) {
      try {
        (doc.defaultView || globalThis).sessionStorage?.setItem(UPLOADED_AT, String(Date.now()));
      } catch {
        /* no storage here: the same press still knows */
      }
    }
    // The letter in the box it shares with the résumé (found again: Workday
    // may have re-drawn it), once, and only after the résumé went in.
    const shared = scan().find((f) => isSharedUpload(f) && !declined.has(f.id));
    if (!shared || !copy.coverLetterFile || !["attached", "unverified"].includes(resumeState)) return sent;
    // A plain box that takes one file only: the résumé stays in it.
    if (!shared.el.multiple && !shared.zone) {
      coverState = "no_box";
      return sent;
    }
    const r = await attachFile(shared, copy.coverLetterFile, "cover_letter");
    coverState = r.state;
    return sent || r.wrote;
  }

  async function putResume(boxes, copy) {
    const here = doc.location?.href || "";
    // What happened to the résumé on this page, for Apply with Claude (spec 026).
    const state = (s) => ((resumeState = s), false);
    // Already up on this page and still shown: never again, even when the
    // site re-draws its upload box empty afterwards (Workday, spec 029).
    if (resumeShown()) return state("attached");
    if (!boxes.length) return state("no_box");
    // A box holding a file (a plain one keeps it). One Job Catcher filled
    // whose list no longer shows it is tried again (attachFile, spec 037).
    if (boxes.some((f) => f.el.files?.length)) return state("attached");
    // A job is suggested here and no files were chosen (spec 040): left
    // for the user's pick, and listed as theirs.
    if (copy.holdFiles) {
      for (const field of boxes) if (!declined.has(field.id)) leave(field, "choose_files", null, "resume_file");
      return false;
    }
    if (!copy.resumeFile) return state("no_file");
    for (const field of boxes) {
      if (declined.has(field.id)) continue;
      const d = resolve(field, copy);
      if (d.skip) continue;
      // One try (spec 037): a box that may have taken it is never tried
      // again, and never another box after it.
      const r = await attachFile(field, copy.resumeFile, "resume", d.source);
      state(r.state);
      // A same-name file already there: the user checks it; never another box.
      if (r.check) return false;
      if (r.state === "failed") continue;
      attachedOn = here;
      attachedName = copy.resumeFile.name || "";
      return r.wrote; // one résumé per page, never into a second box
    }
    return false;
  }

  /**
   * Fill a box the user pointed at (spec 017) — even one the scanner left
   * out — with a profile answer or typed text. Agreements, self-ID and
   * private questions are never filled this way either.
   */
  async function fillPicked(field, values, source) {
    const guard = pointRefusal(field);
    if (guard) return { ok: false, reason: guard };
    fields.set(field.id, field);
    declined.delete(field.id);
    const had = filled.has(field.id);
    delete field.pick; // the user's own pick, never an earlier fill's chooser (089)
    const res = await fillOne(field, values, source);
    if (res.ok && !had) viaPanel(field.id, "left_no_answer", "answered_in_panel");
    return res;
  }

  /**
   * One sealed AI pass for what the rules left (071 C): the questions that
   * may go (`aiAskable`: never a personal question, a profile box, a tick,
   * a file or an essay) go to the background once, as rows with their own
   * choices only — never the hint the rules offered, never a value. What
   * comes back is combined with the rules (`combine`: the rules win; an AI
   * answer is always marked to check) and written by the same ladder as any
   * value. A box the user is in or answered meanwhile is never touched, and
   * an AI answer the user leaves as it is is never learned as theirs.
   * `about`: {ats, resume_id, posting_text} for the packet — no résumé, no
   * request. `onAsking(n)`: said before the request. `busy`: the boxes being
   * written now from the panel (never two writes at once; the ones written
   * here are held the same way). A question counts as asked only when the
   * app really answered (never after "no résumé", a timeout, a cap, offline
   * or an error: the next press asks again). Returns {asked, filled, reason}.
   */
  // ── Answer once (spec 086 A) ────────────────────────────────────────────
  // The boxes the rules left go to the app once (background answerOnce.js)
  // BEFORE the sealed AI pass: a box the user answered before, in any
  // wording on any site, is filled with that answer when the app is sure
  // and it fits the box closed-world (autofill/answerOnce.js), else gets a
  // card ("On <site> (<date>) you answered …: … Use it here?"). A box filled
  // or carded here is never sent to the AI pass (`onceTaken`).
  // Two calls (spec 087 FR-18): the rules' answer comes at once; when the
  // app says the AI may add cards (`ai: "later"`), a second call is made
  // without holding up the fill, and its cards (never a fill) are put on the
  // rows still open when they arrive (`later`, a promise of how many).
  const onceTaken = new Set();
  let onceRun = 0;
  /** id → {field, question, field_key, value}: the meaning fills of the last press. */
  const onceFilled = new Map();
  /** Verdicts already sent for this page (question + field). */
  const onceSaid = new Set();
  /** id → {field, row}: the open boxes the last press asked about (087 PR 4 read-back). */
  const onceAsked = new Map();
  /** Learnings already handed over for this page. */
  const readSaid = new Set();

  async function answerOnce(leftovers, about = {}, { busy = null } = {}) {
    onceTaken.clear();
    onceFilled.clear();
    onceAsked.clear();
    const run = ++onceRun;
    const rows = [];
    const list = leftovers || [];
    const entrySections = classifySections(list, sectionWays);
    for (const [at, f] of list.entries()) {
      if (rows.length >= 50) break;
      if (filled.has(f.id) || hasValue(f) || !onPage(f) || userEdited(f.el) || busy?.has(String(f.id))) continue;
      // Never a personal, legal, health, pay or secret box (the app checks
      // again). A question about this company is the app's to keep to its
      // own company (086 A, R4), so it isn't left out here.
      const q = String(f.question || "");
      if (secretField(f) || fieldGuard(f) || ownQuestionKey(f) || LEGAL_KEYS.has(profileKeyFor(f)) || isMoneyBox(f) || PRIVATE.test(q) || LEGAL_QUESTION.test(q) || isLegalQuestion(q, f.kind) || isHealthQuestion(q)) continue;
      // The labels around it (087 T209): the page's words, sanitized in boxContext.js.
      const near = [list[at - 1], list[at + 1], list[at - 2], list[at + 2]].filter(Boolean).map((x) => x.question);
      // 091 FR-103: a box of a job, school or reference entry is the résumé's
      // to fill. A past answer to another question is never offered there
      // ("Title" under Experience is not "How did you hear about this position?").
      if (entrySections.get(f.id) || inEntry(f.question, f.hints?.section, near)) continue;
      const row = onceRow(f, realOptions(f), near);
      if (row) rows.push({ f, row });
    }
    // Empty when asked: what the user types here later is theirs (087 PR 4).
    for (const { f, row } of rows) onceAsked.set(f.id, { field: f, row });
    if (!rows.length) return { asked: 0, filled: 0, carded: 0 };
    const res = await send({ type: "answerOnce", rows: rows.map((x) => x.row), saved_job_id: about.saved_job_id || null, company: about.company || null }).catch(() => null);
    if (!res?.ok || !res.on) return { asked: rows.length, filled: 0, carded: 0, reason: res?.reason || "unavailable" };
    let n = 0;
    let cards = 0;
    const filledNow = new Set();
    for (const { f, row } of rows) {
      const d = res.decisions?.[row.id];
      let act = decideBox(row, d);
      if (act.action === "none") continue;
      // Getting to one place (a commute, a distance, days in its office) or
      // two asks in one (089): another job's answer is only ever a card here.
      if (act.action === "fill" && (isPlaceBound(f.question) || isCompoundQuestion(f.question, f.kind))) act = { action: "card", why: "card" };
      onceTaken.add(f.id);
      if (act.action === "fill" && onPage(f) && !hasValue(f) && !userEdited(f.el) && !busy?.has(String(f.id))) {
        busy?.add(String(f.id));
        let r;
        try {
          r = await fillOne(f, [act.value], "learned");
        } finally {
          busy?.delete(String(f.id));
        }
        if (r?.ok) {
          n++;
          f.matchLayer = ONCE_LAYER;
          const e = filled.get(f.id)?.entry;
          if (e) Object.assign(e, { origin: originOf(d), once: cardOf(d) });
          onceFilled.set(f.id, { field: f, question: row.question, field_key: d.field_key, value: act.value });
          filledNow.add(f.id);
          continue;
        }
      }
      // A card on the box's row: the user's own answer, shown with where and when.
      const left = needYou.get(f.id);
      if (left) {
        Object.assign(left.item, { once: { ...cardOf(d), question: row.question } });
        cards++;
      }
    }
    const rest = rows.filter((x) => !filledNow.has(x.f.id));
    const later = res.ai === "later" && rest.length ? onceAiCards(run, rest, about) : null;
    return { asked: rows.length, filled: n, carded: cards, ...(later ? { later } : {}) };
  }

  /** Phase 2 (087): the AI's cards, put on the rows still open. Never fills. */
  async function onceAiCards(run, rest, about) {
    const res = await send({ type: "answerOnceAi", rows: rest.map((x) => x.row), saved_job_id: about.saved_job_id || null, company: about.company || null }).catch(() => null);
    if (run !== onceRun || !res?.ok || !res.on) return 0;
    let cards = 0;
    for (const { f, row } of rest) {
      const d = res.decisions?.[row.id];
      if (!d || d.decision !== "card") continue;
      // Still open: not filled since, nothing typed, not the user's.
      if (filled.has(f.id) || hasValue(f) || userEdited(f.el)) continue;
      const left = needYou.get(f.id);
      if (!left) continue;
      onceTaken.add(f.id);
      Object.assign(left.item, { once: { ...cardOf(d), question: row.question, ...(d.source === "ai" ? { source: "ai" } : {}) } });
      cards++;
    }
    return cards;
  }

  // ── AI page mapping (spec 087 PR 6) ─────────────────────────────────────
  // What no rule, taught box or past answer read goes to the app as the
  // page's outline (labels, kinds and choices only: autofill/mapPacket.js,
  // the box's own text cut and anything holding a value dropped). Back
  // come, per box: `fill` (the user's own confirmed map or the owner's
  // promotion; written like any profile answer and read back, a write that
  // didn't hold is reported) or `card` ("This box looks like it asks for
  // your city: …. Use it?", only with a profile answer to offer). The AI
  // alone never fills. Boxes the rules read go as context only.
  async function mapCards(leftovers, about = {}, { busy = null } = {}) {
    const values = about.values || {};
    const deny = [];
    for (const list of Object.values(values)) for (const v of Array.isArray(list) ? list : []) if (typeof v === "string" && v.trim().length >= 3) deny.push(v.trim());
    const ownOf = (f) => {
      const out = [];
      try {
        const v = readField(f);
        if (typeof v === "string" && v.trim()) out.push(v.trim());
      } catch {
        /* a box that can't be read has no text of its own to cut */
      }
      const t = String(f.mark?.textContent || f.el?.textContent || "").trim();
      if (t && t.length <= 200 && f.kind !== "radio" && f.kind !== "checkbox_list") out.push(t);
      return out;
    };
    const rows = [];
    const open = [];
    // Never a personal, legal, health, pay or secret box, not even as context (FR-17).
    const sensitive = (f) => {
      const q = String(f.question || "");
      return secretField(f) || fieldGuard(f) || ownQuestionKey(f) || LEGAL_KEYS.has(profileKeyFor(f)) || isMoneyBox(f) || PRIVATE.test(q) || LEGAL_QUESTION.test(q) || isLegalQuestion(q, f.kind) || isHealthQuestion(q);
    };
    for (const f of leftovers || []) {
      if (filled.has(f.id) || hasValue(f) || !onPage(f) || userEdited(f.el) || onceTaken.has(f.id) || onceOnly.has(f.id) || busy?.has(String(f.id))) continue;
      if (sensitive(f)) continue;
      open.push(f);
    }
    if (!open.length) return { asked: 0, filled: 0, carded: 0 };
    // The page in order: the boxes the rules filled as context (what they read), then the open ones.
    for (const x of filled.values()) {
      if (rows.length >= 30) break;
      if (x.field?.el?.isConnected && !sensitive(x.field)) rows.push({ field: x.field, known: profileKeyFor(x.field) || "read", own: ownOf(x.field) });
      try {
        const v = readField(x.field);
        if (typeof v === "string" && v.trim().length >= 3) deny.push(v.trim());
      } catch {
        /* nothing to keep out */
      }
    }
    for (const f of open) rows.push({ field: f, own: ownOf(f) });
    const packet = buildMapPacket(rows, { url: about.url || "", deny });
    if (!packet.boxes.some((b) => !b.known)) return { asked: 0, filled: 0, carded: 0 };
    const res = await send({ type: "fillMap", packet }).catch(() => null);
    // Off: only the user's own confirmed maps come back (they replay with the switch off).
    if (!res?.ok || (!res.on && !Object.keys(res.decisions || {}).length)) return { asked: open.length, filled: 0, carded: 0, reason: res?.reason || "off" };
    const where = { system: packet.system, host: packet.host };
    const boxOf = new Map(packet.boxes.map((b) => [b.id, b]));
    let n = 0;
    let cards = 0;
    for (const f of open) {
      const d = res.decisions?.[f.id];
      if (!d || d.decision === "blocked") continue;
      const value = String((values[d.key] || [])[0] ?? "").trim();
      if (!value || !MAP_FILL_KEYS.has(d.key)) continue; // nothing of the user's to offer
      if (filled.has(f.id) || hasValue(f) || userEdited(f.el) || busy?.has(String(f.id))) continue;
      if (d.decision === "fill") {
        busy?.add(String(f.id));
        let r;
        try {
          r = await fillOne(f, [value], "rule");
        } finally {
          busy?.delete(String(f.id));
        }
        if (r?.ok) {
          n++;
          continue;
        }
        // Written but not kept: the recipe is told (two turn it off).
        if (d.fingerprint) send({ type: "fillMapSaid", said: "failed", packet: where, fingerprint: d.fingerprint }).catch(() => {});
      }
      const left = needYou.get(f.id);
      if (!left) continue;
      Object.assign(left.item, { map: { key: d.key, value: value.slice(0, 2000), widget: d.widget || "unknown", source: d.source, where, box: boxOf.get(String(f.id)) || null } });
      cards++;
    }
    return { asked: open.length, filled: n, carded: cards };
  }

  /** When the user moves on (086 A): each meaning fill kept as it was (`same` by `ai`) or changed (`different` by `ai`), once a page. */
  function onceNotice() {
    const boxes = [];
    for (const x of onceFilled.values()) {
      if (!x.field?.el?.isConnected) continue;
      let now = "";
      try {
        now = String(readField(x.field) ?? "").trim();
      } catch {
        continue;
      }
      boxes.push({ question: x.question, field_key: x.field_key, filled: x.value, now });
    }
    return onceVerdicts(boxes).filter((v) => {
      const id = `${v.question}${v.field_key}${v.verdict}`;
      if (onceSaid.has(id)) return false;
      onceSaid.add(id);
      return true;
    });
  }

  /**
   * Read-back (087 PR 4, autofill/readBack.js): what the user typed into a
   * box answer-once was asked about and left open (a soft link, never a
   * fill), and each box a "same" link filled that the user changed
   * (card-only). Untouched, hidden and secret boxes, site defaults and Job
   * Catcher's own fills say nothing. Once a page.
   */
  function readBackNow() {
    const boxes = [];
    const read = (f) => {
      try {
        return String(readField(f) ?? "").trim();
      } catch {
        return "";
      }
    };
    for (const { field: f, row } of onceAsked.values()) {
      if (!f?.el?.isConnected || onceFilled.has(f.id)) continue;
      const ours = filled.get(f.id)?.entry;
      // Filled after it was asked (the card's "Use it"): a change the user
      // makes is an edit of that link, so the pair goes card-only (US3).
      boxes.push({ id: String(f.id), question: row.question, kind: row.kind, options: row.options, now: read(f), atLoad: "", filled: ours ? String(ours.value ?? "") : null, touched: userEdited(f.el), hidden: !onPage(f), secret: !!secretField(f), link: !!ours });
    }
    for (const x of filled.values()) {
      const f = x.field;
      if (!f?.el?.isConnected || f.matchLayer !== "user_wording" || onceAsked.has(f.id)) continue;
      boxes.push({ id: String(f.id), question: f.question, kind: f.kind, now: read(f), filled: String(x.entry?.value ?? ""), touched: userEdited(f.el), hidden: !onPage(f), secret: !!secretField(f), link: true });
    }
    return readBack(boxes).filter((l) => {
      const id = JSON.stringify(l);
      if (readSaid.has(id)) return false;
      readSaid.add(id);
      return true;
    });
  }

  async function assist(leftovers, about = {}, { onAsking, busy = null } = {}) {
    if (!about.resume_id) return { asked: 0, filled: 0, reason: "no_resume" };
    const ask = [];
    let peeked = 0;
    for (const f of leftovers || []) {
      if (ask.length >= PACKET_MAX) break;
      if (aiAsked.has(f.id) || filled.has(f.id) || hasValue(f) || !onPage(f) || userEdited(f.el) || busy?.has(String(f.id))) continue;
      if (onceTaken.has(f.id) || onceOnly.has(f.id)) continue; // the user's own answer (086 A) beats an AI guess
      // A drawn list shows its choices only when opened: a look at a few.
      let field = f;
      if (f.kind === "combobox" && !realOptions(f).length && peeked < 12) {
        peeked++;
        const labels = await peekOptions(f).catch(() => []);
        field = { ...f, options: labels.map((label) => ({ label })) };
      }
      if (!aiAskable(field, { personal: personalQuestion(f) })) continue;
      ask.push({ f, row: askRow(field) });
    }
    if (!ask.length) return { asked: 0, filled: 0, reason: null };
    onAsking?.(ask.length);
    const res = await send({ type: "fillAssist", rows: ask.map((x) => x.row), ats: about.ats || "other", resume_id: about.resume_id || null, posting_text: about.posting_text || null }).catch(() => null);
    if (!res || res.ok === false || res.reason) return { asked: ask.length, filled: 0, reason: res?.reason || "unavailable" };
    for (const { f } of ask) aiAsked.add(f.id);
    let n = 0;
    for (const { f } of ask) {
      const hint = tentative.get(f.id);
      const got = res?.answers?.[f.id] ?? null;
      const c = combine(hint ? { state: "tentative", value: hint, source: "learned" } : { state: "none" }, got);
      // The AI's reading for the panel's card (071 C-2): `pick` is one of the
      // page's own choices (our label for the id it gave), never its words.
      const ai = got ? { pick: got.labels?.[0] ? String(got.labels[0]).slice(0, 200) : null, ...(got.text ? { text: String(got.text).slice(0, 500) } : {}), sure: !!got.sure, evidence: String(got.evidence || "").slice(0, 160), basis: got.basis === "posting" || got.basis === "profile" ? got.basis : "resume" } : null;
      if (c.action !== "fill" || !onPage(f) || hasValue(f) || userEdited(f.el) || filled.has(f.id) || busy?.has(String(f.id))) {
        // A card: the AI's reading on it, nothing written. "ai_disagrees":
        // the user's earlier answer is marked, the AI's guess shown beside it.
        const left = needYou.get(f.id);
        if (left && ai) Object.assign(left.item, { ai, ...(c.flag ? { flag: c.flag } : {}) });
        continue;
      }
      // What marks this fill as the AI's, kept for a later "Allow typing" too.
      const mark = { unsure: true, check_note: c.note, ...(ai ? { ai } : {}), ...(c.flag ? { flag: c.flag } : {}) };
      busy?.add(String(f.id));
      let r;
      try {
        r = await fillOne(f, c.value, c.source);
      } finally {
        busy?.delete(String(f.id));
      }
      if (!r.ok) {
        // Waiting for Chrome's own typing (071 B): the mark goes with it.
        const waiting = wantsTrusted.get(f.id);
        if (waiting) waiting.mark = mark;
        continue;
      }
      n++;
      const e = filled.get(f.id)?.entry;
      if (e) Object.assign(e, mark);
    }
    return { asked: ask.length, filled: n, reason: res?.reason ?? null };
  }

  /**
   * Does a box hold what Job Catcher left in it (spec 060)? Exactly: a typed
   * box by `holdsText` (the named ways a site may write the same answer, and
   * the profile's own country code on a phone); a rich-text box with its
   * spacing aside; a tick box by its tick; a skills box while every skill
   * put in is still there; any other choice by its very words.
   */
  function holds(field, now, value) {
    const kind = field.kind;
    if (kind === "text" || kind === "textarea" || kind === "date" || kind === "month") return holdsText(now, value) || samePhone(now, value, homeCode);
    const squash = (v) => String(v ?? "").replace(/\s+/g, "").toLowerCase();
    if (kind === "editable") return squash(now) === squash(value);
    if (kind === "spin") return Number.parseInt(now, 10) === Number.parseInt(value, 10);
    if (kind === "checkbox") return (String(now).trim() === "Yes") === (String(value).trim() === "Yes");
    if (kind === "chips") {
      const have = new Set(String(now).split(",").map(squash).filter(Boolean));
      return String(value).split(",").map(squash).filter(Boolean).every((c) => have.has(c));
    }
    return sameChoice(now, value);
  }

  /**
   * Filled means filled (spec 060, US3): once the page has settled, EVERY
   * box Job Catcher wrote (a fill, a Fix, a Use… — every kind but a file,
   * which has its own check) is read again. One that no longer holds what
   * was left in it, or that the site flags as not valid, is "check this"
   * with why — never "Filled". One the page emptied is listed by `report`
   * ("didn't stick"). The user's own edits are theirs: never judged.
   * `only`: just these boxes (a Fix). Returns how many are flagged.
   * `retype`: the settle right after a fill press (071 A) — a box written in
   * that press that the page emptied after it was left is typed again like a
   * person, once. Never on a later look (after Done, after a panel answer):
   * by then an emptied box may be the page's change for the user (its ✕, a
   * calendar's correction, a country change clearing the state).
   */
  async function verifySettled({ wait = SETTLE_MS, only = null, retype = false, budgetMs = RETYPE_BUDGET_MS, clock = () => Date.now() } = {}) {
    if (wait) await sleep(wait);
    const until = clock() + budgetMs;
    let flagged = 0;
    const again = [];
    for (const x of current(filled)) {
      if (only && !only.has(x.field.id)) continue;
      // Written since the last look: only this look may type it again.
      const fresh = !!x.fresh;
      x.fresh = false;
      if (x.field.kind === "file") continue;
      if (userEdited(x.field.el)) continue;
      if (retype && fresh && retypes(x)) again.push(x);
      else flagged += judge(x);
    }
    if (!again.length) return flagged;
    const had = deepActive();
    const typedInto = new Set();
    for (const x of again) {
      x.retyped = true;
      const el = x.field.el;
      // Past the re-check's limit (090 FR-303): judged as it is, listed to check.
      if (clock() >= until) continue;
      // The user is in it, or touched it, since: theirs — judged as it is.
      const now = deepActive();
      const inIt = (n) => !!n && (n === el || !!el?.contains?.(n));
      if (userEdited(el) || (now && !typedInto.has(now) && inIt(now)) || inIt(had)) continue;
      typedInto.add(el);
      const res = await typeLikePerson(x.field, [x.entry.value]);
      if (res.ok && !res.changed) x.method = "typed";
      else {
        // Still not kept: Chrome's own keys, once (071 B).
        const short = String(x.entry.value ?? "").length <= RETYPE_TRUSTED_MAX;
        const t = short && clock() < until && climbsToTrusted(x.field, { reason: "rejected" }) ? await trustedRung(x.field, [x.entry.value], x.entry.source) : null;
        if (t && !t.changed) x.method = "trusted";
        // Typed but not taken (or only part of it): put back as it was before
        // the fill, as fillOne does — never half an answer left behind.
        else await restore(x.field, x.snap).catch(() => {});
      }
    }
    // Focus back where the user had it (typing moved it).
    await asWriter(null, async () => {
      const at = deepActive();
      if (had?.isConnected && at !== had) had.focus?.({ preventScroll: true });
      else if (!had && at && typedInto.has(at)) at.blur?.();
    });
    await sleep(wait || SETTLE_MS);
    for (const x of again) if (!userEdited(x.field.el)) flagged += judge(x);
    return flagged;
  }

  /** Was this box emptied (a month / year part: lost its number) after the fill, and is it worth one typed try? */
  function retypes(x) {
    if (x.retyped || x.method === "typed" || x.field.place || !TYPED_KINDS.has(x.field.kind)) return false;
    const now = readField(x.field);
    const value = String(x.entry.value ?? "");
    if (!value.trim() || holds(x.field, now, value)) return false;
    return !String(now).trim() || x.field.kind === "spin";
  }

  /** One box read again once the page settled: its outcome, and 1 when it's flagged "check this". */
  function judge(x) {
    const e = x.entry;
    const now = readField(x.field);
    // Emptied by the page: `report` lists it as "didn't stick".
    if (!String(now).trim() && MUST_HOLD.has(x.field.kind) && String(e.value ?? "").trim()) {
      Object.assign(x, { outcome: "did_not_stick", reason: "emptied" });
      return 0;
    }
    if (!holds(x.field, now, e.value)) {
      x.siteChanged = true;
      // What the box really holds is what the panel shows (and what Undo
      // and learning take as Job Catcher's own, never the user's).
      e.value = String(now ?? "");
      const k = byKey(x.field);
      if (k) wroteByKey.set(k, e.value);
    }
    const site = x.siteChanged ? null : siteInvalid(x.field);
    const verify = x.siteChanged ? "changed" : site.invalid ? "invalid" : "";
    if (verify) {
      // What it said before (an unsure place, "may not fit this job") comes back if the site's flag goes.
      if (!e.verify) x.before = { unsure: e.unsure, check_note: e.check_note };
      Object.assign(e, { unsure: true, verify, check_note: verify === "changed" ? CHANGED_NOTE : site.message ? `${INVALID_NOTE}: ${site.message}` : INVALID_NOTE });
    } else if (e.verify) {
      delete e.verify;
      for (const k of ["unsure", "check_note"]) {
        if (x.before?.[k] === undefined) delete e[k];
        else e[k] = x.before[k];
      }
      delete x.before;
    }
    Object.assign(x, { outcome: verify === "invalid" ? "invalid" : verify ? "did_not_stick" : "verified", reason: verify === "invalid" ? "site_error" : verify ? "site_changed" : "" });
    return verify ? 1 : 0;
  }

  /** A box the user answered from the panel after the fill (Use, Add to profile…): the record keeps how the fill left it. */
  function viaPanel(id, outcome, reason) {
    const x = filled.get(id);
    if (x) x.panel = { outcome, reason };
  }

  /**
   * What happened to every box of this step, for the fill record (spec 060,
   * US2): one {meaning, widget, source, outcome, reason_code} per box Job
   * Catcher wrote or left. Ids and fixed words only — NEVER a value, a
   * label or a question (fillRecord.js). A box Job Catcher filled that the
   * user then changed or emptied is "changed_by_user".
   */
  function fillOutcomes() {
    const out = [];
    // `method`: which rung of the write ladder took (071 A) — only for a box that holds what was written.
    // `driver`: the widget driver a list is (072 D2), when one knows it.
    // `hinted`: typed first because a shared know-how hint said so (085-D).
    const add = (field, source, outcome, reason, method = null, hinted = false) => {
      // (085 B1: a typed or split date's own driver, a box no driver works by its shape code.)
      const driver = driverFor(field)?.id || field.driverId;
      // The answer matcher's field and layer (084), only for a box it decided.
      const match = field.matchLayer ? { match_layer: field.matchLayer, ...(field.matchKey ? { field_key: field.matchKey } : {}) } : {};
      out.push({ meaning: meaningId(field), widget: widgetOf(field.kind), source: sourceOf(source, field.kind), outcome, reason_code: reason || null, method, ...(driver ? { driver } : {}), ...match, ...(hinted ? { hinted: true } : {}) });
    };
    const read = (field) => {
      try {
        return readField(field);
      } catch {
        return "";
      }
    };
    for (const x of filled.values()) {
      const f = x.field;
      // Answered in the panel: from an AI suggestion ("ai"), the user's earlier answer ("learned"), or just theirs.
      if (x.panel) add(f, panelSource(x.panel.via), x.panel.outcome, x.panel.reason);
      else if (x.overUser || (f.kind !== "file" && f.el && userEdited(f.el) && !holds(f, read(f), x.entry.value))) add(f, x.entry.source, "changed_by_user", "");
      else {
        const outcome = x.outcome || "verified";
        add(f, x.entry.source, outcome, x.reason || "", outcome === "did_not_stick" ? null : x.method || "set", !!x.hinted);
      }
    }
    for (const x of emptiedByUser.values()) if (!filled.has(x.field.id)) add(x.field, x.source, "changed_by_user", "emptied");
    for (const x of needYou.values()) {
      if (filled.has(x.field.id)) continue;
      const outcome = leftOutcome(x.item.reason);
      add(x.field, outcome === "did_not_stick" ? x.src || "none" : "none", outcome, x.item.reason);
    }
    for (const x of differs.values()) if (!filled.has(x.field.id) && !needYou.has(x.field.id)) add(x.field, "none", "left_unsure", "page_differs");
    for (const x of suggestions.values()) if (!filled.has(x.field.id) && !needYou.has(x.field.id)) add(x.field, "none", "left_unsure", "suggestion");
    return out;
  }

  /**
   * What this page says about which profile answer its questions ask for
   * (072 D4), as candidates for votes.js (hashed there; the words never
   * leave the page): +1 for a profile fact the user typed into a box Job
   * Catcher couldn't read, and for a rule's or a vote's fill the user left
   * as it was; −1 for one the user changed. Never a guarded question.
   */
  function voteCandidates() {
    const out = [];
    const cand = (field, meaning, polarity) => {
      if (!meaning || pointRefusal(field) || isLegalQuestion(field.question, field.kind) || isHealthQuestion(field.question)) return;
      out.push({ question: field.question, options: (field.options || []).map((o) => o?.label), kind: field.kind, meaning, polarity });
    };
    for (const x of filled.values()) {
      const f = x.field;
      if (x.entry.source !== "rule" || !f.ruleKey || x.panel) continue;
      let now = "";
      try {
        now = readField(f);
      } catch {
        now = "";
      }
      const changed = x.overUser || (f.el && userEdited(f.el) && !holds(f, now, x.entry.value));
      if (changed) cand(f, f.ruleKey, -1);
      else if ((x.outcome || "verified") === "verified") cand(f, f.ruleKey, 1);
    }
    // The same last look as a rule's fill (never a refused, legal or health question).
    for (const t of typedFacts.values()) cand(t.field, t.meaning, 1);
    typedFacts.clear();
    return out;
  }

  /**
   * Every box the page marks required that is still empty once a fill ran
   * (069 C: Workable's required Yes/No left blank and unsaid), and that no
   * other list already says: "Check these", "Required, still empty".
   */
  function requiredEmpty() {
    const said = (id) => filled.has(id) || needYou.has(id) || suggestions.has(id) || differs.has(id) || already.has(id);
    // A required box that was on the page, switched off or hidden, while the
    // fill ran and that the page switched on since, on the same step (079 C2:
    // Peraton's "Please specify" once "Job Board" was chosen on its card):
    // listed too. A box added since, or a step drawn in place, waits for its
    // own fill (069 C).
    // (Read only: the page's boxes as the last scan left them are never changed here.)
    const listed = [...fields.values()].filter((f) => f.hints?.required && inAFill.has(f.id) && !said(f.id) && onPage(f) && !hasValue(f));
    return listed.concat(followUps(said, new Set(listed.map((f) => f.id))))
      .map((f) => ({ id: f.id, label: shortLabel(f.question, f.kind), kind: f.kind, value: "", want: "", note: REQUIRED_EMPTY, required: true }));
  }

  /**
   * The required, empty boxes the page switched on since the last fill on
   * its step (079 C2). Only while that fill's boxes are still on show — a
   * wizard that hides one step and shows the next (or draws it in place)
   * never has the next step's boxes listed before its own fill.
   */
  function followUps(said, taken) {
    if (!dormant.length || !dormantStep.length) return [];
    const shown = (f) => onPage(f) && (!deps.visible || deps.visible(f.el));
    if (dormantStep.filter(shown).length < dormantStep.length * 0.8) return [];
    const woke = dormant.filter((el) => el.isConnected && !el.disabled && el.getAttribute?.("aria-disabled") !== "true");
    if (!woke.length) return [];
    const els = new Set(woke);
    return collectFields(doc, { getShadow: deps.getShadow, visible: deps.visible, universal: !!deps.universal?.() })
      .filter((f) => els.has(f.el) && f.hints?.required && !taken.has(f.id) && !said(f.id) && shown(f) && !hasValue(f));
  }

  /**
   * A choice Job Catcher clicked that read as refused and holds the answer
   * after all (091): listed as filled. One that holds something else is
   * listed as it is ("check this box"), never passed over because it isn't empty.
   */
  function lateTaken() {
    for (const [id, t] of lateTry) {
      const left = needYou.get(id);
      if (!left || filled.has(id) || !left.field.el?.isConnected) {
        lateTry.delete(id);
        continue;
      }
      const field = left.field;
      if (!hasValue(field)) continue;
      lateTry.delete(id);
      if (userEdited(field.el)) continue; // the user's own pick since
      const now = readField(field);
      if (t.values.some((v) => agrees(field, now, v))) {
        needYou.delete(id);
        filled.set(id, { field, snap: t.snap, values: t.values, fill: left.fill ?? fillNo, entry: entryFor(field, t.source, now, t.snap), method: "set", fresh: true });
        mark(field, t.source);
      } else left.item.page_value = true;
    }
  }

  /** The review the side panel shows (serializable): the boxes on the page
   * NOW. A one-address application (Workday) swaps its steps in place, and
   * the last step's boxes must never be reported again (spec 029). */
  function report() {
    lateTaken();
    // A box Job Catcher filled that the page has emptied since (spec 036): not
    // filled — it still needs an answer ("didnt_stick"). One the user emptied
    // is theirs: no longer listed as Job Catcher's.
    for (const x of current(filled)) {
      if (!MUST_HOLD.has(x.field.kind) || hasValue(x.field) || !String(x.entry.value ?? "").trim()) continue;
      filled.delete(x.field.id);
      unmark(x.field);
      if (userEdited(x.field.el)) emptiedByUser.set(x.field.id, { field: x.field, source: x.entry.source });
      else {
        triedWith.set(x.field.id, x.entry.source);
        leave(x.field, "didnt_stick");
      }
    }
    // A box left for the user that holds an answer now (they, or the site,
    // filled it): never left looking unfilled (0.55.1).
    for (const x of current(needYou)) {
      if (x.item.reason === "not_added" || !hasValue(x.field)) continue;
      const el = x.field.mark || x.field.el;
      if (el?.getAttribute?.("data-jec-fill") === "need") unmark(x.field);
    }
    const here = current(filled);
    // A section the user saved on this step (Dayforce's Update turns it into
    // a summary, spec 041): its boxes left the page but stay filled — counted,
    // with nothing left to show or undo — while the rest of the step is still
    // there. A new step drawn in place (none of this fill's boxes left) never
    // shows the last one's (spec 029).
    const kept = new Set(here.map((x) => x.field.id));
    const onPageNow = [...here, ...current(needYou)];
    const saved = [...filled.values()]
      .filter((x) => !kept.has(x.field.id) && !x.field.el?.isConnected && onPageNow.some((y) => (y.fill ?? 0) <= (x.fill ?? 0)))
      .map((x) => ({ ...x.entry, saved: true, can_undo: false }));
    return {
      url: doc.location?.href || "",
      resume: resumeState,
      // The résumé's name while the page shows it (Workday hides its box
      // once a file is up): the step's sheet lists it (0.55.1).
      ...(resumeShown() ? { resume_name: attachedName } : {}),
      ...(coverState ? { cover_letter: coverState } : {}),
      entries: [...here.map((x) => x.entry), ...saved],
      need_you: current(needYou)
        // "Skills not added: …" stays listed beside the skills that were (spec 037).
        // So does a box the page filled with its own guess (a current job's end, spec 054).
        .filter((x) => (x.item.reason === "not_added" || x.item.page_value || !hasValue(x.field)) && !suggestions.has(x.field.id))
        .map((x) => x.item)
        // A box the AI filled (071 C): a card to check it or Keep it as the
        // user's own (`flag`, what it holds now, the AI's reading) — never
        // once the user changed it (theirs from then on).
        .concat(
          here
            .filter((x) => x.entry.flag && hasValue(x.field) && !userEdited(x.field.el))
            .map((x) => ({ id: x.field.id, label: x.entry.label, reason: "check", kind: x.field.kind, options: optionLabels(x.field), personal: false, flag: x.entry.flag, value: String(readField(x.field) || x.entry.value || "").slice(0, 300), ...(x.entry.ai ? { ai: x.entry.ai } : {}) })),
        ),
      suggestions: current(suggestions)
        .filter((x) => !hasValue(x.field))
        .map((x) => x.item),
      already: current(already)
        .filter((x) => hasValue(x.field) && !filled.has(x.field.id))
        .map((x) => x.item),
      // Filled by the page with something else than the profile (spec 044):
      // listed while it still differs and nobody changed it.
      check: current(differs)
        .filter((x) => hasValue(x.field) && !filled.has(x.field.id) && !userEdited(x.field.el) && !x.values.some((v) => agrees(x.field, readField(x.field), v)))
        .map((x) => x.item)
        // A review page's differences, while it's still on show (spec 056).
        .concat(reviewed.url && reviewed.url === doc.location?.href && readReview(doc) ? reviewed.items : [])
        // Required by the page and still empty after a fill (069 C): never
        // left unsaid, whatever the fill decided about it.
        .concat(requiredEmpty()),
      ...(reviewed.url && reviewed.url === doc.location?.href ? { review: true } : {}),
      ...(isSignupPage(everything) ? { signup: true } : {}),
      ...(ruleConflicts.size ? { rule_conflicts: ruleConflicts.size } : {}),
      // Boxes only Chrome's own typing could fill, waiting for the user's "Allow typing" (071 B).
      ...(trustedWaiting().length ? { typing: trustedWaiting().length } : {}),
    };
  }

  /**
   * A Workday date answered from the panel (074 A1): the typed date read
   * ("01/2023", "Jan 2023", "2023-01"…) and written part by part — month,
   * day, year, each found afresh (Workday redraws the date as a part
   * changes) — the way a fill writes one. Then what the page SHOWS must be
   * that date; if it isn't, what went in is put back and the card says so
   * (`say`), never "went in". A date is the user's for this job: never kept.
   */
  async function writeDateParts(field, value, source) {
    const wd = workdayDateOf(field.el);
    const want = readTypedDate(value, { month: !!wd.month, day: !!wd.day });
    if (want.say) return { ok: false, reason: "date", say: want.say };
    const pad = (n) => String(n).padStart(2, "0");
    const text = [wd.month ? pad(want.month) : "", wd.day ? pad(want.day) : "", String(want.year)].filter(Boolean).join("/");
    const wrapperId = wd.wrapper.id;
    // The date on the page now: Workday may draw it again as a part changes.
    // Gone from the page: no parts (never the removed boxes, 074 A review).
    const none = { wrapper: wd.wrapper, month: null, day: null, year: null };
    const PART = '[data-automation-id^="dateSection"][data-automation-id$="-input"]';
    const live = () => {
      const w = wd.wrapper.isConnected ? wd.wrapper : wrapperId ? doc.getElementById(wrapperId) : null;
      return (w && workdayDateOf(w.querySelector(PART))) || none;
    };
    const plan = [
      ["month", wd.month && pad(want.month)],
      ["day", wd.day && pad(want.day)],
      ["year", wd.year && String(want.year)],
    ].filter(([, v]) => v);
    const wrote = [];
    let ok = true;
    for (const [name, v] of plan) {
      const el = live()[name];
      if (!el) {
        ok = false;
        break;
      }
      const box = { id: fieldId(el), el, mark: live().wrapper, kind: "spin", question: `${field.question} · ${name}`, hints: {}, options: [] };
      const res = await fillOne(box, [v], source);
      if (!res.ok) {
        ok = false;
        break;
      }
      wrote.push(box);
      await sleep(60);
    }
    // Read back: every part's box and what Workday draws for it.
    const now = live();
    const shows = (el, v) => {
      if (!el?.isConnected) return false;
      const n = Number.parseInt(v, 10);
      const d = el.parentElement?.querySelector?.('[data-automation-id$="-display"]');
      return Number.parseInt(el.value || "", 10) === n && (!d || (d.isConnected && Number.parseInt(d.textContent || "", 10) === n));
    };
    if (ok && plan.every(([name, v]) => shows(now[name], v))) {
      needYou.delete(field.id);
      return { ok: true, actual: text };
    }
    for (const box of wrote.reverse()) {
      const x = filled.get(box.id);
      if (x) {
        await restore(x.field, x.snap).catch(() => {});
        filled.delete(box.id);
        unmark(x.field);
      }
    }
    return { ok: false, reason: "date", say: `The page didn't show ${text}. Type it on the page: month first, then year.` };
  }

  /**
   * Put text in a box from the panel ("Use saved answer"; "Write it for me"'s
   * "Use it", 086 B): filled, not remembered again. `origin` ("ai_draft",
   * "ai_draft_edited") says on its entry where the text came from.
   */
  async function useText(id, value, origin) {
    const field = find(id);
    if (!field || !value) return { ok: false };
    if (workdayDateOf(field.el)) return writeDateParts(field, value, "learned");
    // The user's own pick: never an earlier fill's chooser (089: a kept
    // "Yes" chooser put Yes back after the user chose No).
    delete field.pick;
    // 090 FR-301: the saved words fitted to this box ("4 days" → the "4"
    // choice, or the number alone); none of its choices says it: said, never
    // a near one written.
    const fitted = savedValueFor(field, value);
    if (fitted == null) return { ok: false, reason: "no_fit", say: "None of its choices says it: pick one on the page.", choices: optionLabels(field) };
    const res = await fillOne(field, [fitted], "learned", { user: true });
    if (res.ok) viaPanel(field.id, "left_no_answer", "answered_in_panel");
    const x = res.ok && AI_ORIGINS.has(origin) ? filled.get(field.id) : null;
    if (x) x.entry.origin = { kind: origin };
    return res;
  }

  /**
   * "Add to profile" (spec 034): the value the user just saved to their
   * profile goes in this box (its other wordings too: "OR" / "Oregon").
   * Never past a guard (self-ID, agreements, passwords are never here).
   */
  async function useProfile(id, values) {
    const field = find(id);
    const list = (values || []).map(String).filter(Boolean);
    if (!field || !list.length || pointRefusal(field)) return { ok: false };
    if (workdayDateOf(field.el)) return writeDateParts(field, list[0], "profile");
    delete field.pick; // the value the user just saved, never an earlier fill's chooser (089)
    const res = await fillOne(field, list, "profile");
    if (res.ok) viaPanel(field.id, "left_no_answer", "answered_in_panel");
    return res;
  }

  /** Use an AI suggestion (the user's tap): it fills like a sure answer. */
  async function useSuggestion(id) {
    const s = suggestions.get(id);
    if (!s) return { ok: false };
    // Gone from the page, or the user answered it meanwhile: drop it.
    if (!s.field.el.isConnected || hasValue(s.field)) {
      suggestions.delete(id);
      return { ok: false };
    }
    const res = await fillOne(s.field, [s.item.value], "ai");
    if (res.ok) {
      suggestions.delete(id);
      viaPanel(id, "left_unsure", "suggestion");
    }
    return res;
  }

  /**
   * The kept answers this fill put in boxes that hold them still (spec 060):
   * their keys, so the app counts each as used.
   */
  function usedAnswers() {
    const keys = new Set();
    for (const x of current(filled)) {
      if (x.learnKey && x.fill === fillNo && hasValue(x.field)) keys.add(x.learnKey);
    }
    return [...keys];
  }

  /** Which step of the application is showing (its questions, in order). */
  function stepFingerprint() {
    const keys = (list) => list.map((f) => f.key).filter(Boolean);
    const own = keys(scan());
    if (own.length) return own.join("|");
    // A step that is all résumé sections (Intel's My Experience, 080 B4: no
    // named box outside them) is a step too: its section boxes name it, or
    // Super autofill never sees it come. By which questions, never how many
    // rows ("Work Experience 2" is "work experience"): a row added or deleted
    // is the same step, never a second fill by itself (080 review).
    return [...new Set(keys(everything).map((k) => k.replace(/\s*\d+$/, "")))].sort().join("|");
  }

  /**
   * Profile answers the user typed (or Chrome's own autofill put in) that the
   * profile doesn't have, or has differently — offered as "Save to my
   * profile" (spec 015, FR-013a). Nothing is saved without a press.
   * @param {Record<string, string[]>} known  the profile's answers (profileValues)
   * @param {{asked?: Record<string, string>, typedOnly?: boolean}} [opts]
   *   `asked`: filled with each key's question as the page asks it (074 C);
   *   `typedOnly`: no profile at hand (signed out): only what the user
   *   themselves typed or chose, never a value the page or browser put there.
   *   `skip(el)`: a box left out (074 C: one the user is still typing in);
   *   `boxes`: filled with each key's box ("profile:<key>" → its element).
   */
  function typedProfile(known, { asked = null, typedOnly = false, skip = null, boxes = null } = {}) {
    const out = {};
    const seen = new Map(); // key → how many fields on the page ask for it
    const list = scan();
    for (const field of list) {
      const key = profileKeyFor(field);
      if (key) seen.set(key, (seen.get(key) || 0) + 1);
    }
    const sections = classifySections(list, sectionWays);
    for (const field of list) {
      let key = profileKeyFor(field);
      // "Able to work without sponsorship?" answered No = needs sponsorship
      // (spec 036): saved to the profile the right way round.
      let flip = false;
      if (key === "no_sponsorship_needed") [key, flip] = ["requires_sponsorship", true];
      if (!LEARNABLE_PROFILE.has(key) || secretField(field)) continue;
      // A box whose words say it isn't the plain fact (a home line, links to apps, 087 PR 3b).
      if (learnVeto(field, key, known)) continue;
      if (skip?.(field.el)) continue;
      if (sections.has(field.id)) continue; // a past job's, a school's or a reference's — not the user's
      // Two fields asking the same (yours and a company's, a shipping address)
      // or a question about a business: not clearly the user's own.
      if (seen.get(flip ? "no_sponsorship_needed" : key) > 1 || notMineQuestion(field.question)) continue;
      const ours = filled.get(field.id);
      const value = readField(field).trim();
      if (!value || value.length > 200) continue;
      if (ours && same(value, ours.entry.value)) continue; // ours, untouched
      // A different value the user didn't type: the site's own re-write of
      // the profile's (an address box's "Southwest Main Street", spec 052) — never
      // offered over the profile.
      // (Typed boxes only: a choice the user changes is a choice.)
      if (field.kind === "text" && (ours || (known[key] || []).length) && !userEdited(field.el)) continue;
      if (typedOnly && !ours && ![field.el, ...(field.options || []).map((o) => o.el)].some((el) => el && userEdited(el))) continue;
      // A box Job Catcher didn't fill is offered only when the user made
      // what it holds (085-E): never a page's own default or prefill.
      if (!ours && !userMade(field, value)) continue;
      const yn = flip ? { yes: "No", no: "Yes" }[yesNo(value)] : null;
      if (flip && !yn) continue;
      const shown = flip ? yn : value;
      if ((known[key] || []).some((k) => same(shown, k))) continue; // already saved
      const v = profileValue(key, shown);
      if (v !== null) {
        out[key] = v;
        if (asked) asked[key] = String(field.question || "").slice(0, 200);
        boxes?.set(`profile:${key}`, field.el);
      }
    }
    return out;
  }

  const find = (id) => filled.get(id)?.field || needYou.get(id)?.field || fields.get(id) || scan().find((f) => f.id === id);

  /** Change one field to the user's choice (the panel's Fix). */
  /**
   * Change one field to the user's choice (the panel's Fix, a Needs-you
   * answer). `remember` (on unless the user turned "Save for next time"
   * off): the answer is kept, so it fills next time (spec 044).
   * Quick cards (spec 060 B). `own`: the user tapped a choice of a personal
   * question (self-identification, a legal fact, health) on its card — that
   * very choice goes in (never a near one) and is kept as their own answer.
   * `via`: the tap took a suggestion ("ai") or their earlier answer ("hint"),
   * for the fill record. The answer comes back with `verify` when the site
   * changed it or flags it once the page settled.
   */
  async function fix(id, value, { remember = true, exact = false, own = false, via = "" } = {}) {
    const field = find(id);
    if (!field) return { ok: false };
    // A code the site sent, a password…: only ever typed on the page (spec 055).
    if (secretField(field)) return { ok: false, reason: "secret" };
    // A Social Security number is never written or kept by Job Catcher (spec 092).
    if (secretValueIn(field, value)) return { ok: false, reason: "secret" };
    // A Workday date: its parts, each as a fill writes one (074 A1).
    if (workdayDateOf(field.el)) return writeDateParts(field, value, "learned");
    // The user's own choice: never a filler's chooser (a degree by its level, spec 050).
    delete field.pick;
    // A personal question answered on its card: only a box with choices, only that very choice.
    const ownKeyHere = own && LIST_KINDS.has(field.kind) ? ownQuestionKey(field) : null;
    if (ownKeyHere) exact = true;
    // Typed by the user ("Type it", spec 050): only a choice saying exactly
    // that (case and spaces aside), never a near one.
    if (exact && CHOICE_KINDS_EXACT.has(field.kind)) {
      const want = exactKey(value);
      if (field.kind === "combobox") field.pick = (opts) => opts.findIndex((o) => exactKey(o.label) === want);
      else if (field.options?.length && !field.options.some((o) => exactKey(o.label) === want)) return { ok: false, reason: "no_option", options: optionLabels(field) };
    }
    const had = filled.get(id);
    const snap = had?.snap || snapshot(field);
    // The user's own tap on a self-identification choice: the writer may pick
    // it, for this write only (like a sensitive answer they turned on).
    field.sensitiveOk = !!ownKeyHere;
    let res;
    try {
      res = await writeField(field, [value]);
    } finally {
      field.sensitiveOk = false;
      if (ownKeyHere) delete field.pick;
    }
    // No choice like it (0.55.1): the choices the list showed go back with the
    // answer, so the user can pick one.
    if (!res.ok) return { ...res, options: optionLabels(field) };
    const source = had?.entry.source === "profile" ? "profile" : "learned";
    // Where a card's answer came from (spec 060 B), for the fill record only.
    const from = via === "ai" || via === "hint" ? { via } : {};
    // The question it answered (071 C-2): an Undo puts it back as a question for the user.
    const asked = needYou.get(id) || had?.asked;
    filled.set(id, {
      ...(asked ? { asked } : {}),
      field,
      snap,
      entry: { ...entryFor(field, source, res.actual, snap), fixed: true },
      // The fill record (spec 060): the user changed Job Catcher's answer, or answered a box it had left.
      ...(had && !had.panel ? { overUser: true } : { panel: had?.panel || { outcome: "left_no_answer", reason: "answered_in_panel", ...from } }),
      ...(res.changed ? { siteChanged: true } : {}),
    });
    needYou.delete(id);
    differs.delete(id);
    wroteAt.set(id, ++writeSeq);
    mark(field, source);
    // Filled means filled (spec 060): a Fix is read again once the page has
    // settled, like any fill. Emptied by the page: not taken, said so.
    await verifySettled({ only: new Set([id]) });
    if (MUST_HOLD.has(field.kind) && String(res.actual ?? "").trim() && !hasValue(field) && !userEdited(field.el)) {
      return { ok: false, reason: "didnt_stick", actual: "", options: optionLabels(field) };
    }
    // What the re-check found (spec 060 B): the card says it plainly and stays.
    const checkedEntry = filled.get(id)?.entry;
    if (checkedEntry?.verify) res = { ...res, verify: checkedEntry.verify, check_note: checkedEntry.check_note || "" };
    // An answer the site says isn't valid is never kept for next time.
    if (!remember || res.verify === "invalid") return res;
    // A past job's follow-up (085 C): kept for that job only, never as a
    // custom answer (that would fill another job's block); none when the
    // block's job couldn't be told.
    const work = asked?.item?.work;
    if (work) {
      const answer = followUpAnswer(work.kind, res.actual || value);
      if (work.key && answer) await send({ type: "saveWorkFollowUp", key: work.key, label: work.label, kind: work.kind, answer }).catch(() => null);
      return res;
    }
    // An answer picked from a list is kept with that list (spec 060).
    const answers = ownKeyHere ? ownFixAnswers(field, ownKeyHere, String(res.actual || value)) : fixAnswers(field, String(res.actual || value)).map((a) => (LIST_KINDS.has(field.kind) ? { ...a, ...listOf(field) } : a));
    if (answers.length) {
      const r = await send({ type: "saveCustomAnswers", answers }).catch(() => null);
      if (r?.ok) {
        for (const a of answers) savedHere.set(a.question_key, a);
        // The page's copy of the kept answers says it too (089: the old "Yes"
        // kept coming back on the "This box" card after the user chose No).
        deps.onSaved?.(answers);
        return { ...res, saved: answers.map((a) => a.question_key) };
      }
    }
    return res;
  }

  /**
   * What a fix keeps (FR-014, spec 044): a custom question's answer for every
   * site, under its kind when it has one ("@how_heard": the user's meaning,
   * "LinkedIn", never one site's "Internet - LinkedIn"); one about this
   * company ("Have you worked for us before?") for this company only. Never
   * an agreement, a self-ID answer, a private number or page junk; a profile
   * box is the profile's (Add to profile), except the questions the profile
   * answers by kind (how heard).
   */
  function fixAnswers(field, actual) {
    return keptAnswers(field, actual, siteKey(doc.location?.href || ""));
  }

  /**
   * What the user's own tap on a personal question's card keeps (spec 060
   * B), with the list it was chosen from: a legal fact or a health answer
   * under the very question ("@own:…"); a self-identification status under
   * what it asks ("@sensitive_veteran", like a choice made on the page) AND
   * under the very question, so this wording fills again whatever another
   * site's list taught since. Never a placeholder, junk, or a choice that
   * isn't a status ("Army").
   */
  function ownFixAnswers(field, key, actual) {
    const answer = String(actual || "").trim();
    if (!answer || answer.length > 300 || isPlaceholderOption(answer) || isJunk(answer) || weakQuestion(field)) return [];
    const status = /^@sensitive_(\w+)$/.exec(key)?.[1];
    if (status && !readsAsKind(status, answer, field.question)) return [];
    const one = { question_text: field.question.slice(0, 500), answer, ...listOf(field) };
    const exactKeyHere = field.key && field.key.length >= 3 ? ownKey(field.key) : "";
    return [...new Set([key, exactKeyHere].filter(Boolean))].map((question_key) => ({ question_key, ...one }));
  }

  /**
   * Put boxes back as they were. `failed`: the labels of the boxes it
   * couldn't put back (a choice that had none before, a list with no
   * "Select One"), so the panel says so — never a silent no (spec 052).
   */
  async function undoDetail(id) {
    const failed = [];
    const locked = [];
    const undone = await undo(id, failed, locked);
    return { undone, failed, ...(locked.length ? { locked } : {}) };
  }

  async function undo(id, failed = [], locked = []) {
    const ids = id ? [id] : [...filled.keys()];
    let undone = 0;
    for (const k of ids) {
      const x = filled.get(k);
      if (!x) continue;
      // Changed on the page since? That's the user's now: leave it — asked
      // first, so a choice Undo couldn't clear anyway isn't reported as a
      // failure (079: a failure takes the kept answer back too).
      // (Exactly, or the same digits: "Rich" is not "Richmond".)
      const now = readField(x.field).trim();
      const ours = String(x.entry.value).trim();
      const unchanged =
        now === ours ||
        (now.replace(/\D/g, "").length >= 7 && now.replace(/\D/g, "") === ours.replace(/\D/g, "")) ||
        // A box we ticked or unticked reads "Yes" / "": still as we left it?
        (x.field.kind === "checkbox" && (now === "Yes") === (ours === "Yes")) ||
        (x.field.kind !== "text" && x.field.kind !== "textarea" && same(now, ours));
      if (x.field.kind !== "file" && !unchanged) {
        filled.delete(k);
        unmark(x.field);
        continue;
      }
      if (!x.entry.can_undo) {
        failed.push(x.entry.label);
        if (x.entry.locked) locked.push(x.entry.label);
        continue;
      }
      if (await restore(x.field, x.snap)) {
        filled.delete(k);
        declined.add(k);
        unmark(x.field);
        undone++;
        // A question the user answered from the panel (071 C-2): back as a
        // question (its card, its row in Need you), never silently gone.
        if (x.asked) {
          needYou.set(k, x.asked);
          if (x.asked.item?.reason !== "sensitive") mark(x.field, "need");
        }
        // An undone file may go in again on the next press (spec 037).
        if (x.field.kind === "file") forgetFile(x.field);
      } else failed.push(x.entry.label);
    }
    return undone;
  }

  function forgetFile(field) {
    for (const what of ["resume", "cover_letter"]) {
      const k = fileKey(field, what);
      if (tried.delete(k)) deps.onFileTried?.(k, null);
    }
  }

  /** What the background kept for this tab, and the run it's for (spec
   * 037): a fresh Job Catcher (a reload, an update) never tries a box again
   * either; another run starts afresh. */
  function seedTried(held, run = "") {
    runId = run || "";
    for (const [k, v] of Object.entries(held || {})) {
      if ((v?.s === "attached" || v?.s === "unverified") && Number.isFinite(v.at) && !tried.has(k)) tried.set(k, { s: v.s, at: v.at });
    }
  }

  function show(id) {
    const field = find(id);
    const el = field?.mark || field?.el;
    if (!el) return false;
    el.scrollIntoView?.({ behavior: "smooth", block: "center" });
    try {
      field.el.focus?.({ preventScroll: true });
    } catch {
      /* not focusable */
    }
    el.setAttribute("data-jec-flash", "");
    ensureStyle(el);
    setTimeout(() => el.removeAttribute("data-jec-flash"), 1600);
    return true;
  }

  /**
   * Answers the user typed into questions we didn't know ("Remember").
   * `known`: the profile's values — a profile fact typed into a box we
   * didn't know comes back as `{fact, fingerprint}`: that box is that
   * fact's, on this site (spec 057 J3).
   */
  function typedAnswers(known = null, { skip = null } = {}) {
    const out = [];
    const list = scan();
    const sections = classifySections(list, sectionWays);
    const keyCount = new Map();
    for (const f of list) keyCount.set(f.key, (keyCount.get(f.key) || 0) + 1);
    // An answer chosen from a list is kept with that list (spec 060).
    const push = (field, item) => out.push(LIST_KINDS.has(field.kind) ? { ...item, ...listOf(field) } : item);
    for (const field of list) {
      // Agreements, private numbers, and questions we can't tell apart (two
      // fields read as the same question) are never remembered. A lone
      // checkbox that isn't an agreement is a yes/no answer (spec 034).
      // A code the site sent, a password, a PIN… (spec 055): never, by any path below.
      if (secretField(field) || PRIVATE.test(field.question) || keyCount.get(field.key) > 1) continue;
      // A box no driver works (085 B1): what it shows is never an answer to keep.
      if (field.kind === "unknown") continue;
      // 074 C: a box left out by the caller (one the user is still typing in).
      if (skip?.(field.el)) continue;
      if (field.kind === "checkbox" && fieldGuard(field)) continue;
      // Self-identification, work authorization, sponsorship, a conviction,
      // health (spec 060): only the user's OWN choice is kept — one they made
      // themselves on this page — under its own key (ownQuestionKey), which
      // no near wording ever finds. (The legal facts are still the profile's
      // too: "Save to my profile", typedProfile.)
      const ownKeyHere = ownQuestionKey(field);
      if (ownKeyHere) {
        const mine = ownChoice(field, ownKeyHere, sections);
        if (mine) out.push(mine);
        continue;
      }
      // Any other legal fact or health question (typed text, a tick): never
      // remembered from a box (spec 036; like the server's apply_learn).
      if (LEGAL_KEYS.has(profileKeyFor(field)) || LEGAL_QUESTION.test(field.question) || isLegalQuestion(field.question, field.kind) || isHealthQuestion(field.question)) continue;
      // Something we filled counts only if the user has since changed it.
      const ours = filled.get(field.id);
      if (field.kind === "checkbox") {
        // Ticked by the user ("Yes"), or a box Job Catcher ticked that the
        // user unticked ("No"); an untouched unticked box says nothing new.
        const ticked = isOn(field.el);
        if (ours ? (ours.entry.value === "Yes") === ticked : !ticked) continue;
        if (!field.key || field.key.length < 3 || sections.has(field.id)) continue;
        const one = { question_key: normalizeQuestion(field.question), question_text: field.question.slice(0, 500), answer: ticked ? "Yes" : "No" };
        // Kept for this site (ticked here next time) and, unless it's about
        // this company, for every site — where it's only offered, never
        // ticked by itself (spec 034 review).
        out.push({ ...one, company: true });
        if (!isCompanySpecific(field.question)) out.push(one);
        continue;
      }
      if (ours && readField(field).trim() === ours.entry.value.trim()) {
        // Ours, untouched: nothing new — but a kept answer the user left as it
        // is was right here too (spec 060): seen again.
        const seen = seenAgain(field, ours);
        if (seen) out.push(seen);
        continue;
      }
      // A box Job Catcher didn't fill is the user's answer only when the user
      // really typed or chose it (a trusted input/change, spec 053): never a
      // page's own default or a value the browser restored on a reload. (A
      // drawn list's pick is a click the page sees no change for: as before.)
      // A drawn list too (085-E): only a pick the user made, never the
      // page's own default ("+1 US" in a phone's country search box).
      if (!ours && !userMade(field, readField(field).trim())) continue;
      // Ours in a box the site re-drew (new ids, spec 036): still ours.
      const oursBefore = ours ? undefined : wroteByKey.get(byKey(field));
      if (oursBefore !== undefined && loose(readField(field)) === loose(oursBefore)) continue;
      if (field.kind === "file" || !field.key || field.key.length < 3) continue;
      // A phone number in a Phone Extension box is never an answer to keep.
      if (phoneInExtension(field, readField(field))) continue;
      const kind = sections.get(field.id);
      if (kind === "job" || kind === "reference") continue; // about one past job / one person: never a general answer
      // A box the profile answers (spec 020): a correction of what Job Catcher
      // put there is learned for that kind of box on every site — never the
      // legal name or email (only an explicit point-and-save changes those).
      // A box Job Catcher didn't fill is left to the profile save (typedProfile).
      const profileKey = profileKeyFor(field);
      // Pay, or a question about this company: kept for this company only.
      if (profileKey && (COMPANY_KEYS.has(profileKey) || isCompanySpecific(field.question))) {
        const answer = readField(field).trim();
        if (!answer || answer.length > 300 || (ours && loose(answer) === loose(ours.entry.value))) continue;
        push(field, { question_key: normalizeQuestion(field.question), question_text: field.question.slice(0, 500), answer, company: true });
        continue;
      }
      // How heard: kept by meaning, like any question of a kind (spec 044).
      if (KIND_PROFILE.has(profileKey)) {
        const answer = readField(field).trim();
        if (!answer || answer.length > 300 || isJunk(answer) || weakQuestion(field)) continue;
        push(field, { question_key: `@${profileKey}`, question_text: field.question.slice(0, 500), answer: meaningOf(profileKey, answer) });
        continue;
      }
      if (profileKey) {
        if (!ours || IDENTITY_KEYS.has(profileKey) || COMPUTED_KEYS.has(profileKey) || FORMAT_KEYS.has(profileKey)) continue;
        const answer = readField(field).trim();
        if (!answer || answer.length > 300) continue;
        // The site reformatted what Job Catcher put ("oregon" → "Oregon"): no change.
        if (loose(answer) === loose(ours.entry.value)) continue;
        push(field, { question_key: `@${profileKey}`, question_text: field.question.slice(0, 500), answer });
        continue;
      }
      const d = resolve(field, { values: {}, answers: [] });
      // Essays are kept as saved answers (offered, never filled); sensitive
      // questions and agreements are never kept.
      const essay = d.skip === "essay";
      if (d.skip && d.skip !== "unknown" && !essay) continue;
      const answer = readField(field).trim();
      if (!answer || answer.length > (essay ? 4000 : 500)) continue;
      // Page junk ("No location found… Loading", "(continued)") is never kept (spec 044).
      if (weakQuestion(field) || (!essay && isJunk(answer))) continue;
      // A question of a known kind: kept under its meaning, every site.
      const company = isCompanySpecific(field.question);
      const kindOf = essay || company ? "" : questionKind(field.question, field.kind);
      // A yes/no about one level is never the standing highest level (087 PR 3b).
      const qkind = kindOf === "education_level" && oneLevelYesNo(field) ? "" : kindOf;
      // Else by what it means (spec 057 J3): "lifting 50 lbs" is kept as the
      // one question every site's "lift 50 pounds" is.
      const meaning = essay || company || qkind ? null : meaningKeyFor(field.question, field.kind);
      // A profile fact typed into a box we didn't know ("Best number to reach
      // you" ← the phone): that box is the fact's here, never a loose copy
      // of the value (spec 057 J3).
      const fact = essay || qkind || meaning || !known || !TYPED_FACT.has(field.kind) ? null : factFor(answer, known);
      if (fact) {
        typedFacts.set(field.id, { field, meaning: fact });
        out.push({ fact, fingerprint: fingerprintOf(field, list), question_text: field.question.slice(0, 500), answer });
        continue;
      }
      push(field, {
        question_key: qkind ? `@${qkind}` : meaning || normalizeQuestion(field.question),
        question_text: field.question.slice(0, 500),
        answer: meaning ? meaningAnswer(answer) : meaningOf(qkind, answer),
        ...(essay ? { essay: true } : {}),
        ...(company ? { company: true } : {}),
      });
    }
    return out;
  }

  /** The list an answer was chosen from, and the kind of box (spec 060): bounded, never a placeholder. */
  function listOf(field) {
    const options = keptOptions((field.options || []).map((o) => o?.label));
    return { ...(options.length ? { options } : {}), widget: field.kind };
  }

  /**
   * A kept answer Job Catcher filled here that the user left as it is (spec
   * 060): right once more — `{confirm}` its key. Nothing new is kept: the
   * answer, the list it was chosen from and whose it is never change.
   */
  function seenAgain(field, ours) {
    if (!ours?.learnKey || !LIST_KINDS.has(field.kind)) return null;
    return { confirm: ours.learnKey, question_text: field.question.slice(0, 500) };
  }

  /**
   * The user's own choice for a personal question (spec 060), or null. Kept
   * only when the user made it themselves on this page: a trusted change in
   * a plain list or radio; in a drawn list (no change event the page can
   * trust), a choice that wasn't there when the box was first seen, made
   * after the user pressed that list or one of its choices, and not Job
   * Catcher's. What
   * Job Catcher filled and the user left alone is never taken for theirs —
   * only counted as seen again when it came from their own kept answer.
   */
  function ownChoice(field, key, sections) {
    const kind = sections.get(field.id);
    if (kind === "job" || kind === "reference") return null;
    const answer = readField(field).trim();
    if (!answer || answer.length > 300 || isPlaceholderOption(answer) || isJunk(answer) || weakQuestion(field)) return null;
    // A status answer only: "Army" (a branch of service) is no veteran status.
    const status = /^@sensitive_(\w+)$/.exec(key)?.[1];
    if (status && !readsAsKind(status, answer, field.question)) return null;
    const ours = filled.get(field.id);
    if (ours && loose(answer) === loose(ours.entry.value)) return seenAgain(field, ours);
    // Ours in a box the site re-drew (new ids, spec 036): still ours.
    const oursBefore = ours ? undefined : wroteByKey.get(byKey(field));
    if (oursBefore !== undefined && loose(answer) === loose(oursBefore)) return null;
    const els = [field.el, ...(field.options || []).map((o) => o.el)].filter(Boolean);
    const trusted = els.some((el) => userEdited(el));
    if (!trusted) {
      if (TRUSTED_KINDS.has(field.kind) || !deps.userEdited) return null;
      // A drawn list: changed since it was first seen, and the user pressed
      // (or used the keys in) this very list or one of its choices since —
      // never a press elsewhere (Next), never a value the site put back.
      const first = firstSeen.get(byKey(field));
      if (!first || loose(first.value) === loose(answer)) return null;
      const touch = deps.userTouchedSince;
      if (!touch || ![...els, field.mark].filter(Boolean).some((el) => touch(el, first.at))) return null;
    }
    return { question_key: key, question_text: field.question.slice(0, 500), answer, own: true, ...listOf(field) };
  }

  /**
   * "Remember what I typed" (spec 044): the answers on this page, each saying
   * whether it's already kept just so (`known`) — saved from the panel a
   * moment ago, or in the bank already — so the panel says exactly what it
   * saved, or that it already had it.
   * @param {Array<{question_key: string, answer: string}>} bank  the answers kept already
   */
  /**
   * Did the user make what this box holds (085-E)? A trusted change in the
   * box or one of its choices; for a drawn list (no change the page can
   * trust), a value that wasn't there when the box was first seen, made
   * after the user pressed that list or one of its choices. Never a page's
   * own default or prefill. With no way to tell (no `userEdited` given), as
   * before: yes.
   */
  function userMade(field, answer) {
    if (!deps.userEdited) return true;
    const els = [field.el, ...(field.options || []).map((o) => o?.el)].filter(Boolean);
    if (els.some((el) => userEdited(el))) return true;
    if (TRUSTED_KINDS.has(field.kind)) return false;
    const first = firstSeen.get(byKey(field));
    if (!first || loose(first.value) === loose(answer)) return false;
    const touch = deps.userTouchedSince;
    return !touch || [...els, field.mark].filter(Boolean).some((el) => touch(el, first.at));
  }

  /** The labels of a box of ticks' ticked choices (a page mid-redraw: none). */
  function ticked(field) {
    try {
      return (field.options || []).filter((o) => o?.el && o.label && isOn(o.el)).map((o) => String(o.label));
    } catch {
      return [];
    }
  }

  /**
   * The boxes the answer matcher (084) decided, as the user leaves them
   * (profile/save.js `noticeFrom`): whether Job Catcher's fill is still
   * there as it put it (`kept`), or the user typed or chose something
   * (`typed`), with what the box holds. Never a secret box (a code, a
   * password), never one `skip` leaves out (still being typed in).
   *
   * The same boxes today's learning never remembers (typedAnswers) are left
   * out: a private number (passport, licence, bank, tax ID), an agreement
   * or a self-ID tick no field names, a box in a past job's or a
   * reference's section. A legal fact, health, self-ID, an agreement or a
   * sign-up, or one of two boxes the page asks the same, may still teach
   * the field the matcher named for it (the career profile holds those,
   * D49), but is never a new question (`personal`).
   */
  function matcherBoxes({ skip = null } = {}) {
    const out = [];
    const list = scan();
    const sections = classifySections(list, sectionWays);
    const keyCount = new Map();
    for (const f of list) keyCount.set(f.key, (keyCount.get(f.key) || 0) + 1);
    const fieldCount = new Map();
    // (An unsure "Which is this?" box doesn't name its field yet.)
    for (const m of matched.values()) if (m.fieldKey && m.decision !== "ask") fieldCount.set(m.fieldKey, (fieldCount.get(m.fieldKey) || 0) + 1);
    for (const [id, m] of matched) {
      const field = m.field;
      if (!field?.el?.isConnected || secretField(field) || skip?.(field.el)) continue;
      // A question too weak to learn by (087 T503): never a new question or a field's wording.
      if (weakQuestion(field)) continue;
      const q = String(field.question || "");
      const guard = fieldGuard(field);
      if (PRIVATE.test(q) || guard === "secret") continue;
      if (field.kind === "checkbox" && guard && !(guard === "sensitive" && m.fieldKey)) continue;
      const section = sections.get(field.id);
      if (section === "job" || section === "reference") continue;
      // (An essay or a page's own preference is a question like any other.)
      const personal =
        guard === "sensitive" ||
        guard === "consent" ||
        guard === "marketing" ||
        keyCount.get(field.key) > 1 ||
        LEGAL_KEYS.has(profileKeyFor(field)) ||
        LEGAL_QUESTION.test(q) ||
        isLegalQuestion(q, field.kind) ||
        isHealthQuestion(q);
      let now = "";
      try {
        now = field.kind === "checkbox" ? (isOn(field.el) ? "Yes" : "No") : String(readField(field) ?? "").trim();
      } catch {
        continue; // a page mid-redraw: the next moment reads it
      }
      const ours = filled.get(id);
      const byUser = [field.el, ...(field.options || []).map((o) => o?.el)].some((el) => el && userEdited(el));
      const asPut = !!ours && !ours.overUser && !ours.panel && holds(field, now, ours.entry.value);
      const kept = asPut && (ours.outcome || "verified") === "verified";
      // An unticked check box nobody touched says nothing.
      // Two boxes asking the same field (yours and an emergency contact's) or
      // a company's, shipping or billing box: not clearly the user's own, so
      // never a typed answer for that field (as typedProfile, never learned).
      const notMine = !!m.fieldKey && (fieldCount.get(m.fieldKey) > 1 || notMineQuestion(q));
      const typed = !asPut && !notMine && (byUser || !!ours?.panel) && !!now && !(field.kind === "checkbox" && !byUser);
      out.push({
        field,
        field_key: m.fieldKey,
        layer: m.layer,
        decision: m.decision,
        transform: m.transform,
        chosen: !!m.chosen,
        wording: String(field.question || "").slice(0, 500),
        kind: field.kind,
        widget: field.kind,
        options: field.kind === "checkbox" ? [] : (field.options || []).map((o) => o?.label).filter(Boolean),
        value: now,
        // A box of ticks: what is ticked, as a list (085-E: never saved as one string).
        ...(field.kind === "checkbox_list" ? { picked: ticked(field) } : {}),
        kept,
        typed,
        essay: field.kind === "textarea",
        ...(personal ? { personal: true } : {}),
        legacy_key: profileKeyFor(field) || null,
      });
    }
    return out;
  }

  /** Is this box one the answer matcher decided (its learning goes the new path's way, 084)? */
  const matchedBox = (el) => [...matched.values()].some((m) => m.field?.el === el);

  /**
   * "Which is this?" (084 contracts section 4): the user picked the field an
   * unsure box asks for. Filled from the profile's answer for it (`d`, the
   * new path's decision for that field), recorded with the layer `chosen`;
   * with no answer, left with `no_answer`. The pick teaches the box's wording.
   */
  async function fillChosen(id, fieldKey, d) {
    const field = find(id);
    if (!field || !fieldKey) return { ok: false, reason: "gone" };
    matched.set(field.id, { field, fieldKey, layer: "chosen", decision: "chosen", transform: d?.transform || null, chosen: true });
    Object.assign(field, { matchKey: d?.fieldKey || null, matchLayer: "chosen" });
    const left = (reason, note) => {
      leave(field, reason, undefined, fieldKey, note);
      const item = needYou.get(field.id)?.item;
      if (item) item.key = fieldKey;
    };
    if (!d || d.skip) {
      left(d?.skip || "no_answer", d?.note);
      return { ok: false, reason: d?.skip || "no_answer" };
    }
    needYou.delete(field.id);
    unmark(field);
    // A self-ID field's own answer (values.js marks it `sensitive`): its
    // choice may be picked, as fillKnown lets it (and a drawn list's pick).
    field.sensitiveOk = !!d.sensitive;
    const ownPick = !!d.pick && field.kind === "combobox" && !field.pick;
    if (ownPick) field.pick = d.pick;
    let res;
    try {
      res = await fillOne(field, d.values, d.source);
    } finally {
      field.sensitiveOk = false;
      if (ownPick) delete field.pick;
    }
    if (!res.ok) left(res.reason || "rejected", res.note);
    return res;
  }

  function rememberable(bank = []) {
    // (Personal answers are kept as the user moves on, never from this list.)
    const out = typedAnswers().filter((a) => !a.company && !a.fact && !a.own && !a.confirm);
    const has = (a) => [...savedHere.values(), ...(bank || [])].some((b) => b.question_key === a.question_key && loose(b.answer) === loose(a.answer));
    const seen = new Set(out.map((a) => a.question_key));
    // Answered in the panel (Needs you): kept the moment it was answered.
    for (const a of savedHere.values()) if (!seen.has(a.question_key) && !a.question_key.includes("|")) out.push({ ...a });
    return out.map((a) => (has(a) ? { ...a, known: true } : a));
  }

  return {
    scan,
    // 079 C5: where Job Catcher's writes are up to, and when it last wrote a box.
    writeMark: () => writeSeq,
    wroteSince: (id, mark) => (wroteAt.get(id) || 0) > mark,
    putSection,
    alreadyFilled,
    leaveField: leave,
    // A card that no longer holds (085 E: a section's "add them yourself" once its rows are added).
    unleave: (id) => needYou.delete(id),
    flagRequired,
    dateYearOnly,
    isApplication,
    hasForm,
    presence,
    fillPicked,
    useText,
    useProfile,
    /** What Job Catcher put in a box, if it filled it: {source, value}. */
    filledEntry: (id) => filled.get(id)?.entry || null,
    // Every box filled here, for the review (087 T506): a box the page drew anew is still listed.
    filledAll: () => [...filled.entries()].map(([id, x]) => ({ id, field: x.field, entry: x.entry })),
    // Where the answer came from for a box Job Catcher had one for that is empty now: the page didn't keep it, or it was emptied after (087 T506).
    triedSource: (id) => triedWith.get(id) || needYou.get(id)?.src || emptiedByUser.get(id)?.source || null,
    usedAnswers,
    uploadResume,
    seedTried,
    fillKnown,
    sameConfirmEmail,
    answerOnce,
    mapCards,
    onceNotice,
    readBackNow,
    assist,
    verifySettled,
    allowTrusted,
    retryTrusted,
    /** The boxes waiting for "Allow typing" (their ids, as the panel names them). */
    trustedIds: () => trustedWaiting().map((x) => String(x.field.id)),
    fillOutcomes,
    voteCandidates,
    report,
    fix,
    undo,
    undoDetail,
    show,
    typedAnswers,
    matcherBoxes,
    matchedBox,
    /** The boxes today's path read in the last fill, with its reading (084 shadow mode). */
    legacyBoxes: () => [...legacySeen.values()].filter((x) => x.field?.el?.isConnected !== false),
    fillChosen,
    rememberable,
    useWanted,
    typedProfile,
    useSuggestion,
    stepFingerprint,
    newStep,
    get filledCount() {
      return filled.size;
    },
  };
}
