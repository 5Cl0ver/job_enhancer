// Decide what goes in a field: the profile, then a remembered answer, or a
// reason to leave it. PURE: unit-tested in test/fill-engine.spec.js and
// test/trust-044.spec.js (one ordered source per key: the profile first).
import { notMine } from "./classify/notMine.js";
import { answerKey, closestAnswer, isCompanySpecific, isOwnKey, isPlaceholderOption, isUsersOwn, matchOption, ownKey, ownSensitiveKey, sameWords, yesNo } from "./classify/answers.js";
import { OTHER_IDENTITY, keptPick, mapKeptAnswer, noMatchNote, sameGroupChoice } from "./classify/optionMatch.js";
import { disabilityMeaning, veteranMeaning } from "./classify/sensitiveMeaning.js";
import { formerEmployerAnswer, formerEmployerQuestion } from "./classify/formerEmployer.js";
import { BOOL_KEYS, DECLINE, DECLINE_FORMS, HEARD_ABOUT, LEGAL_KEYS, OTHER_PERSON, dateForBox, fieldGuard, fitsKey, isPhoneExtension, profileKeyFor, sensitiveKind, untouchableChoice, valueForms } from "./classify/profileKeys.js";
import { STANDING_KINDS, questionKind } from "./classify/kinds.js";
import { isCatchAll } from "./profile/values.js";
import { SECRET_NOTE, secretAnswer, secretField, withoutSecrets } from "./classify/secrets.js";
import { isTiesQuestion, otherCountry } from "./classify/choiceSafety.js";
import { HEARD_NOTE, OTHER_COUNTRY, carryOn, followUpAnswer, gate, isMoneyBox } from "./classify/precedence.js";
import { askedCurrency, askedUnit, payAmount } from "./classify/pay.js";
import { companySitePick, heardPick, statusPick } from "./classify/meaningLibrary.js";
import { yesTick } from "./classify/question.js";
import { isCompoundQuestion, isHealthQuestion, meaningKeyFor, numbersIn } from "./classify/learnMeaning.js";

const COMPOUND_NOTE = "It asks two things at once: yours to answer.";
const HELP_CHOICES_NOTE = "Its choices ask about accommodation: yours to answer.";
// A choice about an accommodation, a disability, medical needs, help or a limit
// ("Yes, with accommodation", "I need an accommodation", spec 057 J3 review).
const HELP_CHOICE = /\baccommodat\w*|\bdisab\w*|\bmedical\w*|\bassist\w*|\blimitations?\b/i;

/** Does any of this box's choices mention an accommodation, a disability, medical needs, help or a limit? */
function askingHelp(field) {
  return (field.options || []).some((o) => HELP_CHOICE.test(String(o?.label ?? "")));
}
import { resumeYearsOf, withoutThreshold, yearsOption, yearsSubject, yearsSubjectList, yearsThreshold, yearsValue } from "./classify/years.js";
import { degreeLevel, degreePick } from "./classify/degree.js";
import { OFFER_AFTER_VETO, VETO_NOTES, fillVeto } from "./classify/carryVeto.js";

/**
 * A phone NUMBER where an extension goes (spec 036): an extension is at most
 * 6 digits, so 7 or more (or the profile's phone) is the whole number, never
 * the extension.
 */
export function phoneInExtension(field, value, copy = {}) {
  if (!isPhoneExtension(field)) return false;
  const digits = String(value ?? "").replace(/\D/g, "");
  const phone = String(copy.values?.phone?.[0] || "").replace(/\D/g, "");
  return digits.length >= 7 || (!!digits && digits === phone);
}

/**
 * A remembered Yes/No for a legal fact (sponsorship, work authorization;
 * never relocation, a preference) that says the opposite of the profile
 * (spec 036): the profile
 * is the fact, so the remembered one is only offered. With no profile value
 * the remembered one is used.
 */
function disagreesWithProfile(key, learned, copy) {
  if (!LEGAL_KEYS.has(key)) return false;
  const mine = (copy.values?.[key] || [])[0];
  if (!mine) return false;
  return yesNo(learned.answer) !== yesNo(mine);
}

/** The keys that make a page look like an application. */
export const IDENTITY = new Set(["first_name", "last_name", "full_name", "email", "phone"]);

const RESUME = /r[ée]sum[ée]|\bcv\b|curriculum/i;
// Whole words: "another format" or "your preferences" don't make a box something else.
const NOT_RESUME = /cover[\s_-]*letter|transcript|portfolio|writing[\s_-]*sample|\bother\b|\badditional\b|\bsupporting\b|\breferences?\b|certific/i;
const DOC_ACCEPT = /pdf|msword|officedocument|rtf|\.docx?/i;
// Another document, named in a heading or the text around a box (a page's own
// words like "other" or "additional" don't count there).
const NOT_DOC = /cover[\s_-]*letter|transcript|portfolio|writing[\s_-]*sample|certific/i;
const COVER = /cover[\s_-]*letter/i;
// One box for the résumé AND the cover letter ("Resume/Cover Letter", spec 037).
const BOTH = (t) => RESUME.test(t) && COVER.test(t);

const PARSE_UPLOADER = ".ashby-application-form-autofill-uploader, .ashby-application-form-autofill-input-root, [class*='autofill-uploader'], [class*='autofillUploader']";

/** Is this upload box a site's "fill the form from your résumé" uploader (Ashby's)? */
export function parseUploader(field) {
  try {
    return field?.kind === "file" && !!field.el?.closest?.(PARSE_UPLOADER);
  } catch {
    return false;
  }
}

/**
 * What an upload box is for: its own label first, then the heading above it
 * ("Cover Letter" over a Paycom card). "unclear" when it says neither but
 * takes documents. "both" when its label, the text before it or the part of
 * the page that holds it alone names the résumé AND the cover letter (spec
 * 037): the résumé goes in, then the letter. Never from a heading over
 * several boxes.
 * @returns {"resume" | "both" | "other" | "unclear"}
 */
export function uploadKind(field) {
  // A site's "autofill from your résumé" uploader (085-E round 3: Ashby's,
  // read as "Overview Application" from the tabs above it): it rewrites the
  // form from the file, so it is never the résumé's box.
  if (parseUploader(field)) return "other";
  const own = [field.question, field.hints?.name, field.hints?.id].join(" ");
  if (BOTH(own)) return "both";
  if (NOT_RESUME.test(own)) return "other";
  if (RESUME.test(own)) return "resume";
  const around = field.hints?.context || "";
  if (BOTH(around)) return "both";
  if (NOT_RESUME.test(around)) return "other";
  if (RESUME.test(around)) return "resume";
  // The smallest part of the page that holds it alone and names a document,
  // then its group's and section's headings (spec 029: Workday's "Upload a
  // file (5MB max)" under "Resume/CV").
  if (BOTH(field.hints?.area || "")) return "both";
  for (const text of [field.hints?.area, field.hints?.group, field.hints?.section]) {
    const t = text || "";
    const resume = RESUME.test(t);
    const other = NOT_DOC.test(t);
    if (resume && !other) return "resume";
    if (other && !resume) return "other";
  }
  // Workday's own upload box, which takes any file type.
  if (/file-upload-input/i.test(field.hints?.automation || "")) return "unclear";
  return DOC_ACCEPT.test(field.hints?.accept || "") ? "unclear" : "other";
}

/**
 * Is this file field the résumé upload (and not a cover letter etc.)? An
 * unclear box is the résumé's only when it's the page's ONLY unclear document
 * box (scan.js counts them) — never a guess between several.
 */
export function isResumeUpload(field) {
  const kind = uploadKind(field);
  return kind === "resume" || kind === "both" || (kind === "unclear" && (field.hints?.unclearUploads ?? 1) === 1);
}

/** One box for the résumé and the cover letter (spec 037): the résumé's, and the letter goes in after it. */
export function isSharedUpload(field) {
  return field.kind === "file" && uploadKind(field) === "both";
}
const LETTER_BOX = new Set(["textarea", "editable"]);

/**
 * Is this upload box for the cover letter (spec 031)? Never the résumé's box.
 * Its own label says cover letter, else the text just before it, else the
 * part of the page that holds it alone, else its heading — the nearest one that says anything about a résumé or a cover
 * letter decides. A box for "résumé and cover letter" together is the
 * résumé's (isSharedUpload): the letter goes in after it.
 */
export function isCoverLetterUpload(field) {
  if (field.kind !== "file" || isResumeUpload(field)) return false;
  const own = [field.question, field.hints?.name, field.hints?.id].join(" ");
  for (const text of [own, field.hints?.context || "", field.hints?.area || "", field.hints?.group || ""]) {
    if (RESUME.test(text)) return false;
    if (COVER.test(text)) return true;
  }
  return false;
}

// "Cover letter", "Cover Letter:", "Cover letter (paste it here)", "Your cover letter".
const COVER_LABEL = /^(your\s+|paste\s+(your\s+)?)?cover[\s_-]*letter\b/i;
const NOT_WANTED = /\b(no|not|optional|n\/a)\b/i;

/**
 * Is this a text box asking for the cover letter itself? Only when its label
 * is mainly about the letter: short, starting with "cover letter", and not
 * "no cover letter needed" or "optional". "Anything else (e.g. a cover
 * letter)?" is an essay, left for the user.
 */
export function isCoverLetterText(field) {
  if (!LETTER_BOX.has(field.kind)) return false;
  const label = String(field.question || "").trim() || [field.hints?.name, field.hints?.id].filter(Boolean).join(" ").replace(/[_-]+/g, " ");
  if (!label || label.length > 60) return false;
  return COVER_LABEL.test(label) && !NOT_WANTED.test(label) && !RESUME.test(label);
}

// "Resume", "Paste your resume", "Résumé text", "CV (paste here)".
const RESUME_LABEL = /^(your\s+|paste\s+(your\s+)?)?(r[ée]sum[ée]|cv)(\s+(text|here|below))?\s*(\((paste|copy)[^)]*\))?\s*[:*]?\s*$/i;

/** Is this a text box for pasting the résumé (spec 040)? Only one that says so plainly. */
export function isResumeText(field) {
  if (!LETTER_BOX.has(field.kind)) return false;
  const label = String(field.question || "").trim();
  if (!label || label.length > 60) return false;
  return RESUME_LABEL.test(label) && !COVER.test(label) && !NOT_WANTED.test(label);
}

/** Legal identity: learned only from an explicit point-and-save, never from typing. */
export const IDENTITY_KEYS = new Set(["first_name", "last_name", "full_name", "email", "email_confirm"]);

/** Pay differs per job: a salary answer is kept for that company only. */
export const COMPANY_KEYS = new Set(["desired_salary"]);

/** Worked out fresh each time (today's date; the chosen résumé's skills): never learned, never a saved answer. */
export const COMPUTED_KEYS = new Set(["today_date", "skills"]);

/**
 * Boxes whose answer a site reformats (phone numbers, zip codes, start dates):
 * never learned from typing, only from an explicit point-and-save.
 */
export const FORMAT_KEYS = new Set(["notice_period", "phone", "phone_type", "phone_country", "postal_code"]);

// How close two wordings must be (spec 020, research R3): close enough fills,
// near is only offered ("Use saved answer"), anything less is a new question.
export const CLOSE = 0.85;
export const NEAR = 0.6;

/**
 * Where a correction to this box is remembered (spec 020): one key for the
 * question, so EVERY site asking it gets the answer.
 * - A box the profile answers: "@<profile key>" — "Preferred Name",
 *   "Preferred First Name" and "Nickname" are all "@preferred_name".
 * - A question about one company: that site only ("site|question").
 * - An essay: kept to offer ("essay|question").
 * - Anything else: the question itself, for every site.
 * Null: never remembered (self-ID, agreements, private numbers, noise).
 * @returns {{scope: "all"|"site"|"essay", key: string, profileKey?: string} | null}
 */
export function learnKeyFor(field, site) {
  const guard = fieldGuard(field);
  if (guard === "essay") return field.key ? { scope: "essay", key: answerKey("essay", site, field.key) } : null;
  // A lone checkbox that isn't an agreement is a yes/no question: remembered
  // like any other (spec 034); agreements never (the guard).
  if (guard || field.kind === "file") return null;
  // About this company ("desired salary for this role"): this site only —
  // checked before the kind of box, so it never becomes "@desired_salary".
  const profileKey = profileKeyFor(field);
  if (isCompanySpecific(field.question) || COMPANY_KEYS.has(profileKey)) return site && field.key ? { scope: "site", key: answerKey("site", site, field.key) } : null;
  if (profileKey && COMPUTED_KEYS.has(profileKey)) return null;
  if (profileKey) return { scope: "all", key: `@${profileKey}`, profileKey };
  // A question of a known kind ("Source", "How did you learn of this job?"):
  // one key for its meaning, on every site (spec 044).
  const kind = questionKind(field.question, field.kind);
  if (kind) return { scope: "all", key: `@${kind}`, kind };
  // A question the meaning library reads (spec 057 J3): one key for what it
  // asks, however a site words it ("lifting 50 lbs" = "lift 50 pounds").
  const meaning = meaningKeyFor(field.question, field.kind);
  if (meaning) return { scope: "all", key: meaning, meaning: true };
  if (!field.key || field.key.length < 3) return null;
  return { scope: "all", key: answerKey("all", site, field.key) };
}

/** A phone box that isn't the page's main one (071 A): a second number, which the profile doesn't keep. */
const mainPhoneOnly = (key, field, copy) => (key === "phone" && copy?.otherPhones?.has?.(field.id) ? "other_phone" : key);

/**
 * A remembered answer for this question, with where it came from (spec 018,
 * 020), in this order:
 *   "site"  this site's own answer ("site|question");
 *   "key"   the answer for this kind of box ("@preferred_name");
 *   "exact" the same question, asked anywhere;
 *   "close" a rewording (≥ CLOSE) — used after the profile;
 *   "offer" a near rewording (≥ NEAR) — never filled, only offered.
 * A company-specific question takes only this site's answer. Saved essays are
 * never matched here: they're offered.
 */
export function learnedFor(field, copy, profileKey = profileKeyFor(field)) {
  // Health, a disability, an accommodation, a limit: never from memory by
  // meaning or a near wording (spec 057 J3 review) — only the user's own
  // answer to this very question (spec 060).
  // Choices that ask about an accommodation or help ("Yes, with accommodation"): the same.
  if (isHealthQuestion(field.question) || askingHelp(field)) return ownAnswer(field, copy);
  const found = learnedAny(field, copy, profileKey);
  // A Yes or No in a box you type in (spec 057 J3 review): only this very
  // question's answer fills it; one by meaning or a near wording is offered.
  if (found && found.tier !== "site" && found.tier !== "exact" && !profileKey && ["text", "textarea", "editable"].includes(field.kind) && /^(yes|no)$/i.test(String(found.answer ?? "").trim())) return { ...found, tier: "offer" };
  return found;
}

/**
 * The user's OWN answer to this very question (spec 060): what they chose
 * themselves for a personal question (work authorization, sponsorship,
 * health, an accommodation) on any site. Never an answer Claude or an AI
 * gave; never another wording.
 */
export function ownAnswer(field, copy) {
  if (!field?.key) return null;
  const key = ownKey(field.key);
  const mine = withoutSecrets(copy.answers).find((a) => a.question_key === key && isUsersOwn(a));
  return mine ? { ...mine, tier: "exact" } : null;
}

function learnedAny(field, copy, profileKey) {
  // A code (or password…) kept by an older version is never used (spec 055).
  const answers = withoutSecrets(copy.answers);
  const find = (k) => answers.find((a) => a.question_key === k);
  const own = copy.site
    ? find(answerKey("site", copy.site, field.key)) ||
      (copy.host && copy.host !== copy.site ? find(answerKey("site", copy.host, field.key)) : null)
    : null;
  if (own) return { ...own, tier: "site" };
  // The user's own answer to this very personal question (spec 060).
  const mine = ownAnswer(field, copy);
  if (mine) return mine;
  // A legal fact (work authorization, sponsorship, citizenship…): only the
  // profile's, this site's own answer or the user's own answer to this very
  // question (above) — never an answer kept for the kind of box or for
  // another wording ("currently require sponsorship" is not "now or in the
  // future", spec 060 review).
  if (LEGAL_KEYS.has(profileKey)) return null;
  if (isCompanySpecific(field.question) || COMPANY_KEYS.has(profileKey)) return null;
  // The answer for this kind of box, or this kind of question (spec 044).
  const kind = profileKey ? "" : questionKind(field.question, field.kind);
  if (profileKey || kind) {
    const byKey = find(`@${profileKey || kind}`);
    if (byKey) return { ...byKey, tier: "key" };
  }
  // The same question by meaning, answered on any site (spec 057 J3).
  const meaning = profileKey || kind ? null : meaningKeyFor(field.question, field.kind);
  const byMeaning = meaning ? find(meaning) : null;
  if (byMeaning) return { ...byMeaning, tier: "key" };
  const plain = answers.filter((a) => !String(a.question_key).includes("|") && !String(a.question_key).startsWith("@"));
  const exact = field.key ? plain.find((a) => a.question_key === field.key) : null;
  if (exact) return { ...exact, tier: "exact" };
  // "How did you hear about this job?" is "How did you hear about us?" on
  // another site, however it's worded (Dayforce, spec 041): the latest answer.
  if (HEARD_ABOUT.test(field.question || "")) {
    const heard = plain
      .filter((a) => HEARD_ABOUT.test(a.question_text || a.question_key || ""))
      .sort((a, b) => String(b.last_used_at || b.updated_at || "").localeCompare(String(a.last_used_at || a.updated_at || "")))[0];
    if (heard) return { ...heard, tier: "exact" };
  }
  const near = closestAnswer(field.key, plain);
  // A close wording fills only with the same words; any other word, it's offered (spec 057 J3 review).
  if (near && near.score >= CLOSE && sameWords(String(field.key).split(" "), String(near.answer.question_key).split(" "))) return { ...near.answer, tier: "close" };
  if (near && near.score >= NEAR) return { ...near.answer, tier: "offer" };
  return null;
}

// ---- The same question on another site, as a card (089) --------------------

// Working from an office: "Are you able to commute 5 days a week to the
// Woodbury office?", "willing to work from our New York Office 5 days a week",
// "This role is hybrid, 3 days in office".
const ON_SITE =
  /\b(on-?site|in[- ]office|in[- ]person|hybrid|commut(e|able|ing))\b|\b(work|working|report|reporting|be) (from|in|at|to|into) (our|the|an?|its)?\s*([\w.'-]+\s+){0,4}office\b|\boffice\b[^?]{0,40}\bdays?\b|\bdays?\b[^?]{0,40}\boffice\b/i;

// What they earn now, never what they ask for.
const NOW_PAY = /\b(current(ly)?|present|last|previous|prior|most recent)\b/i;

/**
 * The user's answer to the same question on another site, OFFERED on this
 * box's card (never filled): working from an office (the same number of days,
 * when it says), or pay (the same unit and currency: never an hourly amount
 * for a yearly box). Only one that this box can take. Null when none.
 */
function sameMeaningOffer(field, copy, key) {
  const q = String(field.question || "");
  const money = key === "desired_salary" || isMoneyBox(field);
  // (Never a health or accommodation question that only mentions an "in-person interview": 091 climb 2, seen live.)
  const office = !money && ON_SITE.test(q) && !/\bremote\b/i.test(q) && !isHealthQuestion(q);
  if (!money && !office) return null;
  const unit = askedUnit(q);
  const cur = (c) => (c === "USD" ? "" : c);
  const fits = (a) => {
    const t = String(a.question_text || "");
    if (!t) return false;
    if (office) return !isHealthQuestion(t) && ON_SITE.test(t) && !/\bremote\b/i.test(t) && numbersIn(t).join() === numbersIn(q).join();
    if (!isMoneyBox({ question: t, kind: "text" })) return false;
    if (askedUnit(t) !== unit || cur(askedCurrency(t)) !== cur(askedCurrency(q))) return false;
    // What they earn now is not what they ask for.
    if (NOW_PAY.test(t) !== NOW_PAY.test(q)) return false;
    const n = payAmount(a.answer);
    // A yearly box takes a yearly amount, an hourly one an hourly amount.
    return n != null && (unit === "hourly" ? n < 1000 : unit === "" ? n >= 1000 : true);
  };
  const found = withoutSecrets(copy.answers)
    .filter((a) => String(a?.answer ?? "").trim() && fits(a))
    .sort((a, b) => String(b.last_used_at || b.updated_at || "").localeCompare(String(a.last_used_at || a.updated_at || "")))[0];
  if (!found) return null;
  const answer = String(found.answer).trim();
  // A list must have the answer as one of its own choices.
  const options = (field.options || []).filter((o) => o?.label);
  if (CHOICE_KINDS.has(field.kind) && options.length) {
    const i = matchOption(answer, options, { strict: true });
    if (i < 0) return null;
    return { offer: options[i].label, hint: { how: "near", answer: options[i].label, question: String(found.question_text || ""), same: false } };
  }
  return { offer: answer, hint: { how: "near", answer, question: String(found.question_text || ""), same: false } };
}

/**
 * A phone number without its country code, for a box beside a code picker:
 * "+1 (555) 010-2345" → "(555) 010-2345", "15550102345" → "5550102345".
 */
export function nationalNumber(phone) {
  const s = String(phone || "").trim();
  const digits = s.replace(/\D/g, "");
  if (s.startsWith("+")) {
    // "+1 555…", "+44-20…", "+1(555)…": the code is what comes before the first break.
    const m = /^\+\d{1,3}(?=[\s.(-])[\s.-]*/.exec(s);
    if (m) return s.slice(m[0].length);
    // "+15550102345": only a North American number is safe to split unseparated.
    if (digits.length === 11 && digits.startsWith("1")) return digits.slice(1);
    return s;
  }
  if (digits.length === 11 && /^1/.test(s)) return s.replace(/^1[\s.-]*/, "");
  return s;
}

export const CATCH_ALL_NOTE = "Your saved answer here was “Other”. Pick the level that fits you.";

/**
 * A remembered catch-all answer ("Other", "N/A") for a question of a
 * standing kind (highest education, years, languages) or a profile key, in
 * a list with concrete choices: a card (never filled). This site's own
 * answer to the question is the user's and stays as it is. Null otherwise.
 */
export function vagueKept(field, learned, key = null) {
  if (!learned || learned.tier === "site" || !isCatchAll(String(learned.answer ?? ""))) return null;
  if (!CHOICE_KINDS.has(field.kind) || typedBox(field)) return null;
  const standing = !!key || STANDING_KINDS.includes(questionKind(field.question, field.kind));
  if (!standing) return null;
  const concrete = (field.options || []).some((o) => o?.label && !isPlaceholderOption(o.label) && !isCatchAll(String(o.label)));
  if (!concrete) return null;
  return { skip: "unknown", note: CATCH_ALL_NOTE, ...(key ? { key } : {}) };
}

/** A box you type in (a typeahead too): where a link box takes only a link. */
function typedBox(field) {
  return ["text", "textarea", "editable"].includes(field.kind) || (field.kind === "combobox" && field.el?.tagName === "INPUT");
}

// Boxes a former-employer question is answered in (never a text box).
const CHOICE_KINDS = new Set(["radio", "select", "combobox", "buttons"]);

/**
 * A lone checkbox that isn't an agreement: a yes/no question (spec 034).
 * Ticked when the answer is yes (the job history, or the user's remembered
 * answer); otherwise left unticked — unticked already says no — and listed
 * for the user only when the page requires it (`quiet` = not listed).
 */
/** A lone tick box whose own label is a "No" (one half of a Yes / No pair). */
const NO_BOX = /^\W*(no|false|off|0)\W*$/i;

function yesNoBox(field, copy) {
  const learned = learnedFor(field, copy, null);
  const yes = (l) => yesNo(l.answer) === "yes" || /^(true|checked|1)$/i.test(String(l.answer).trim());
  // The user's own answer on THIS site comes first (as for a radio): ticked
  // for a Yes, left unticked for a No.
  if (learned?.tier === "site") {
    return yes(learned) ? { values: ["Yes"], source: "learned", learnKey: learned.question_key } : { skip: "unknown", quiet: true };
  }
  const former = formerEmployerAnswer(field.question, copy);
  if (former === "Yes") return { values: ["Yes"], source: "history", key: "former_employer" };
  if (former === "No") return { skip: "unknown", quiet: true };
  // The same box answered on ANOTHER site (spec 034 review): never ticked by
  // itself — a tick box can attest to something about this application.
  // A Yes is offered ("Use saved answer"); a No leaves it unticked.
  if (learned?.tier === "exact") return yes(learned) ? { skip: "unknown", offer: "Yes" } : { skip: "unknown", quiet: true };
  return field.hints?.required ? { skip: "unknown" } : { skip: "unknown", quiet: true };
}

/**
 * The street line for an Address Line 1 box (spec 052): with an Address
 * Line 2 box on the page (`copy.line2Box`), the street alone (the unit goes
 * there); without one, the whole line, unit and all. Always as the profile
 * writes it.
 */
function streetLine(copy) {
  const v = copy.values || {};
  // (Not known which: the profile's line 1 as it is.)
  const pick = copy.line2Box === true ? v.address_street : copy.line2Box === false ? v.address_full : null;
  return pick?.length ? pick : v.address_line1 || [];
}

// "I have a preferred name" (Workday), "Do you go by another name?": the tick
// that shows the preferred name's boxes (spec 052).
const PREFERRED_TICK = /^(i\s+)?(have|use|go by)\s+(a\s+)?(preferred|different|another)\s+(first\s+)?name\b|^preferred\s+name\??$|^(do you )?go by (a |an )?(another|different|other) name\??$/i;

/**
 * Ticked when the profile has a preferred name that isn't the legal first
 * name, so the page shows its boxes and they get it; otherwise left as it is.
 * Null: not that box.
 */
function preferredNameBox(field, copy) {
  if (!PREFERRED_TICK.test(String(field.question || "").trim())) return null;
  const preferred = preferredName(copy);
  if (preferred) return { values: ["Yes"], source: preferred.source, key: "has_preferred_name" };
  return { skip: "unknown", quiet: true };
}

// A saved answer to the preferred name's own box ("Preferred First Name").
const PREFERRED_KEY = /^(preferred|chosen)( first)? name$/;

/**
 * The name the user goes by, when it isn't the legal first name (spec 053):
 * the profile's; with none there, the one they typed into a preferred-name
 * box before (a learned answer, used only where the profile has nothing).
 * Null when there's none.
 * @returns {{name: string, source: "profile"|"learned"} | null}
 */
function preferredName(copy) {
  const v = copy.values || {};
  const legal = String(v.first_name?.[0] || "").trim().toLowerCase();
  const fits = (n) => !!n && n.toLowerCase() !== legal && !yesNo(n);
  const own = v.fallback?.has?.("preferred_name") ? "" : String(v.preferred_name?.[0] || "").trim();
  if (own) return fits(own) ? { name: own, source: "profile" } : null;
  const answers = copy.answers || [];
  const saved = answers.find((a) => a.question_key === "@preferred_name") || answers.find((a) => PREFERRED_KEY.test(String(a.question_key || "")) && fits(String(a.answer || "").trim()));
  const name = String(saved?.answer || "").trim();
  return fits(name) ? { name, source: "learned" } : null;
}

/**
 * @typedef {{values: Record<string, string[]>, answers: Array<{question_key: string, answer: string}>, resumeFile?: File|null, coverLetterFile?: File|null, coverLetterText?: string, company?: string, history?: object}} Copy
 * @returns {{values: Array<string|File>, source: "profile"|"learned", key?: string, learnKey?: string}
 *          | {skip: "sensitive"|"consent"|"essay"|"noise"|"no_data"|"unknown"|"other_file"|"other_person"|"too_long", key?: string}}
 */
export function resolve(field, copy) {
  // Remembered answers that are codes, passwords… (kept by an older
  // version, spec 055) are never filled or offered, however they're found.
  if ((copy.answers || []).some(secretAnswer)) copy = { ...copy, answers: withoutSecrets(copy.answers) };
  const d = decide(field, copy);
  // A box whose words say it isn't the plain profile fact (087 PR 3b): a card, never a fill.
  const veto = d.skip ? null : fillVeto(field, d, copy);
  if (veto) return { skip: "unknown", ...(d.key ? { key: d.key } : {}), veto, note: VETO_NOTES[veto], ...(OFFER_AFTER_VETO.has(veto) && typeof d.values[0] === "string" ? { offer: d.values[0] } : {}) };
  if (!d.skip && otherDegree(field, copy, d)) return { skip: "no_option", key: "degree", note: `Your résumé says ${short(copy.values.degree[0])}, not ${short(d.values[0])}. Pick it.` };
  return d.skip ? d : checked(field, copy, d);
}

const short = (s) => (String(s).length > 60 ? `${String(s).slice(0, 59)}…` : String(s));

/**
 * An earlier answer to a degree question that is another degree than the
 * résumé's (079 C3: "Associate of Science (AS)", picked by hand once, for an
 * A.A.S. résumé): never filled, never offered ("This box", a card) — the
 * résumé's degree wins; with none on the résumé the earlier answer stands.
 */
function otherDegree(field, copy, d) {
  const q = field.question || "";
  // 090 FR-405: every highest-education question, not only one worded
  // "degree" or "diploma" (Anova's "Highest Education Obtained").
  const asksLevel = /\b(degree|diploma)\b/i.test(q) || questionKind(q, field.kind) === "education_level";
  if (d.source !== "learned" || !asksLevel || /\b(year|date|major|field|school|institution|gpa)\b/i.test(q)) return false;
  const mine = String(copy.values?.degree?.[0] || "").trim();
  const kept = String(d.values?.[0] ?? "").trim();
  if (!mine || !kept || !degreeLevel(mine) || !degreeLevel(kept)) return false;
  return degreePick(mine, [{ label: kept }]) < 0;
}

// Notes beside a box left for the user (spec 052): why, in a few words.
const TIES_NOTE = "About your ties to this company: only you can answer it.";
export const BASED_IN_CHECK = "Your profile doesn't say where you live now; this comes from your address. Check it.";
export const FAMILY_CHECK = "None of your résumé's jobs is this company. Check none was one of its other companies.";
const SELF_ID_NAME_KEYS = new Set(["full_name", "first_name", "last_name"]);
export const SELF_ID_SIGNATURE_NOTE = "Your name here signs this self-identification form: only you sign it. Type your full name.";
const SENSITIVE_OFF = "To have it filled, turn it on in the app: Profile & answers › Sensitive answers.";
const SENSITIVE_NO_MATCH = "None of its choices match your saved answers.";

/**
 * The last look before an answer goes in (spec 052, 053): precedence.js's
 * gate — money, work eligibility and names only from a profile fact that
 * surely fits. Taught boxes go through the same gate (session.js).
 */
function checked(field, copy, d) {
  return gate(field, copy, d);
}

/**
 * "How did you hear about us?" (spec 053): where this job was found (its
 * saved listing's board) — a fact about this job, so it beats any remembered
 * answer, this site's own too (another job at the same company may have come
 * from elsewhere). Not known: the user's — a remembered or profile answer is
 * another job's source, so it is neither filled nor offered (spec 054: "Use
 * saved answer" put another job's board on a job found on the company's own site).
 */
function heardAnswer(field, copy) {
  if (copy.foundOn) return heardFill(field, copy.foundOn, {}, copy.company);
  // Not known (spec 057): the profile's own "How did you hear" answer, as
  // "check this" — it may be another job's source.
  const mine = String((copy.values?.how_heard || [])[0] || "").trim();
  if (mine) return heardFill(field, mine, { check: HEARD_CHECK }, copy.company);
  // The user's last answer to it, remembered everywhere (079 C7): never
  // filled (another job's source), but its card says "Asked before" with
  // that answer one tap away — never "New question" — when this box can take it.
  const kept = (copy.answers || []).find((a) => a?.question_key === "@how_heard" && String(a.answer || "").trim());
  const again = kept ? keptHeard(field, String(kept.answer).trim(), copy) : "";
  if (again) return { skip: "unknown", key: "how_heard", note: HEARD_NOTE, hint: { how: "kept", answer: again, question: String(kept.question_text || "") } };
  // None this box can take (or its list shows only when opened): still never
  // filled, but the earlier answer is said beside it (080 B3: signed out,
  // Datadog's list was left "Select..." with no word why).
  return { skip: "unknown", key: "how_heard", note: HEARD_NOTE, ...(kept ? { earlier: String(kept.answer).trim().slice(0, 120) } : {}) };
}

/**
 * 091 FR-304: the user's earlier "How did you hear" answer (from the profile
 * matcher: their own answer on another site) as a card on this box. Never a
 * fill: where a job was found is each job's own. With a choice this box can
 * take: "Asked before" with that answer one tap away; with none: the earlier
 * answer said beside the box.
 */
export function heardCard(field, answer, copy) {
  const mine = String(answer ?? "").trim();
  if (!mine) return { skip: "unknown", key: "how_heard", note: HEARD_NOTE };
  const again = keptHeard(field, mine, copy);
  if (again) return { skip: "unknown", key: "how_heard", note: HEARD_NOTE, hint: { how: "kept", answer: again, question: "" } };
  return { skip: "unknown", key: "how_heard", note: HEARD_NOTE, earlier: mine.slice(0, 120) };
}

// Where the person is AND whether they would move, in one question.
const LIVES_OR_RELOCATES = /\b(?:located|live|living|based|resid(?:e|ing|ent))\b[^?]*\b(?:or|and)\b[^?]*\brelocat|\brelocat[^?]*\b(?:or|and)\b[^?]*\b(?:located|live|living|based|resid(?:e|ing|ent))\b|\bcommut/i;

export const RELOCATE_CHECK = "From your profile: would you relocate. Check it fits this place.";
// Would the person move: asked of them, about the future. Never relocation
// help, a move already made, or a question turned around ("unable to relocate").
const RELOCATE_ASK = /\b(?:willing|open|able|prepared|ready|plan(?:ning)?|consider(?:ing)?|would you|will you|can you)\b[^?]{0,80}\brelocat(?:e|ing|ion)\b/i;
const NOT_RELOCATE_ASK = /\b(?:assistance|package|benefits?|reimburs\w*|bonus|allowance|support|stipend|relocated|have you|did you|unwilling|not willing|unable|not able|not open|which|what|where|how)\b/i;
function asksToRelocate(question) {
  const q = String(question || "");
  return RELOCATE_ASK.test(q) && !NOT_RELOCATE_ASK.test(q);
}
/** Does the question name the city the profile says the person lives in? */
function namesHome(question, copy) {
  const q = String(question || "").toLowerCase();
  return [].concat(copy.values?.city || []).some((c) => {
    const city = String(c || "").split(",")[0].trim().toLowerCase();
    return city.length >= 3 && q.includes(city);
  });
}

/** The earlier "How did you hear" answer as this box would take it: a list's own choice for it, or "" (none fits). */
function keptHeard(field, answer, copy) {
  if (!CHOICE_KINDS.has(field.kind) && field.kind !== "checkbox_list") return answer;
  const options = (field.options || []).filter((o) => o?.label);
  // A list drawn only when opened (Greenhouse's): the earlier answer is
  // still offered on its card (089), and a tap looks for it in the list —
  // never filled by itself.
  if (!options.length) return field.kind === "combobox" ? answer : "";
  let i = heardPick(answer, options, matchOption);
  // "Company website" on a list that says "Weston website" (089).
  if (i < 0) i = companySitePick(answer, options, copy?.company || "");
  return i >= 0 ? options[i].label : "";
}

export const HEARD_CHECK = "Where you found this job isn't known here: this is your profile's usual answer. Check it fits.";

/**
 * A source in a "How did you hear" box, by meaning (spec 057): the list's
 * own choice for it, or its one "Job Board" / "Social Media" choice
 * (meaningLibrary.js heardPick); a drawn list picks it once shown. None
 * fits: the user's. `heard` marks the only answer the gate lets through.
 */
function heardFill(field, source, extra = {}, company = "") {
  const base = { source: "profile", key: "how_heard", heard: true, ...extra };
  // (A tick-all list too, 091: "Company website" was looked for by its own
  // words among the ticks, and "Careers Website" never found.)
  if (!CHOICE_KINDS.has(field.kind) && field.kind !== "checkbox_list") return { values: [source], ...base };
  const options = (field.options || []).filter((o) => o?.label);
  // The list's own choice for the source, once its choices show: the source
  // itself, its one "Job Board" choice, or the company's own site however
  // the list words it ("Career Site", "Careers Page", "<Company> Website").
  // (091 review) A fill takes only a choice that surely is the company's
  // site; "<Name> Website" with the company not known here is offered below.
  const pick = (opts) => {
    const k = heardPick(source, opts, matchOption);
    return k >= 0 ? k : companySitePick(source, opts, company || "", { named: false });
  };
  // (A box you type in searches for the source itself first: a chooser would
  // stop the typing. `lastPick`: its whole list, read by meaning, when the search found nothing.)
  if (!options.length) return field.kind === "combobox" ? { values: [source], ...base, ...(typedBox(field) ? { lastPick: pick } : { pick }) } : { skip: "unknown", key: "how_heard", note: HEARD_NOTE };
  const i = pick(options);
  if (i >= 0) return { values: [options[i].label], ...base };
  // Its one "<Name> Website" choice, the name not checked: one tap away on a
  // card ("You answered … before"), never written.
  const j = companySitePick(source, options, company || "");
  return j >= 0 ? { skip: "unknown", key: "how_heard", note: HEARD_NOTE, hint: { how: "kept", answer: options[j].label, question: "" } } : { skip: "unknown", key: "how_heard", note: HEARD_NOTE };
}

const STATUS_NOTE = "None of its choices clearly says your status: yours to pick.";

/**
 * "Which describes your right to work?" — a list of statuses (spec 057): a
 * citizen's one "Citizen" choice (meaningLibrary.js statusPick); never for
 * another country's question; anyone else's to pick.
 */
function statusAnswer(field, copy) {
  const v = copy.values || {};
  if (otherCountry(field.question, (v.country || [])[0])) return { skip: "unknown", key: "work_auth_status", note: OTHER_COUNTRY };
  const options = (field.options || []).filter((o) => o?.label);
  if (!options.length) {
    const citizen = yesNo((v.citizen || [])[0]) === "yes";
    // A list drawn when opened: its one citizen's choice, once shown (never by typing).
    return citizen && field.kind === "combobox" && !typedBox(field) ? { values: ["Citizen"], source: "profile", key: "work_auth_status", pick: (opts) => statusPick(v, opts) } : { skip: "unknown", key: "work_auth_status", note: STATUS_NOTE };
  }
  const i = statusPick(v, options);
  return i >= 0 ? { values: [options[i].label], source: "profile", key: "work_auth_status" } : { skip: "unknown", key: "work_auth_status", note: STATUS_NOTE };
}

/**
 * A lone tick box that states a yes/no profile fact (spec 057): "I am at
 * least 18 years old", iCIMS' "Yes  Are you legally authorized to work…?".
 * Ticked when the profile says Yes; left unticked (which says No) when it
 * says No; null when it isn't such a box or the profile doesn't say.
 */
function factBox(field, copy) {
  const tick = yesTick(field.question);
  const key = profileKeyFor(tick ? { ...field, question: tick.question } : field);
  if (!BOOL_KEYS.has(key)) return null;
  const v = yesNo((copy.values?.[key] || [])[0]);
  if (v === "yes") return { values: ["Yes"], source: "profile", key, ...(copy.values?.fallback?.has(key) ? { check: BASED_IN_CHECK } : {}) };
  if (v === "no") return { skip: "unknown", quiet: true, key };
  return null;
}

/**
 * A relatives / board / conflict-of-interest question, or one about working
 * or applying here before (spec 052): the user's own answer on this site, the
 * job history ("worked here before?"), or a No they gave to the same question
 * elsewhere. A Yes from anywhere else is only offered; nothing is guessed.
 */
function tiesAnswer(field, copy) {
  const answers = copy.answers || [];
  const find = (k) => answers.find((a) => a.question_key === k);
  const own = copy.site
    ? find(answerKey("site", copy.site, field.key)) || (copy.host && copy.host !== copy.site ? find(answerKey("site", copy.host, field.key)) : null)
    : null;
  if (own) return keptChoice(field, own);
  const former = formerEmployerAnswer(field.question, copy);
  // "…or any of its subsidiaries" (spec 057): a No from the résumé can't see a
  // sister company under another name — "check this".
  const family = former === "No" && formerEmployerQuestion(field.question)?.family ? { check: FAMILY_CHECK } : {};
  if (former) return { values: [former], source: "history", key: "former_employer", ...family };
  const same = field.key ? find(field.key) : null;
  if (same && yesNo(same.answer) === "no") return keptChoice(field, same);
  return { skip: "unknown", note: TIES_NOTE, ...(same ? { offer: same.answer } : {}) };
}

const YEARS_BOXES = new Set(["text", "select", "radio", "buttons", "combobox"]);
// A yes/no box a years threshold may be answered in (090 FR-107).
const YES_NO_KINDS = new Set(["select", "radio", "buttons", "combobox"]);

/**
 * "How many years of experience do you have?" (spec 052): the user's own
 * answer, else the years the résumé's dated jobs add up to (the app's one
 * years value, spec 050 C) — only for experience in all. Years WITH
 * something are the user's, with the total as a hint. Null: not a years
 * question.
 */
function yearsAnswer(field, copy) {
  if (!YEARS_BOXES.has(field.kind)) return null;
  const subject = yearsSubject(field.question);
  if (subject == null) return null;
  const learned = learnedFor(field, copy, null);
  if (learned && (learned.tier === "site" || learned.tier === "exact" || (learned.tier === "key" && !subject))) {
    return CHOICE_KINDS.has(field.kind) && !typedBox(field) ? keptChoice(field, learned) : { values: [learned.answer], source: "learned", learnKey: learned.question_key };
  }
  const total = yearsValue(copy.years);
  // "Do you have 2+ years of experience?" (090 FR-107): Yes or No from the
  // years in all, only for experience in all and a sure number.
  const need = yearsThreshold(field.question);
  if (need != null && total != null && YES_NO_KINDS.has(field.kind) && yearsSubject(withoutThreshold(field.question)) === "") {
    const want = Number(total) >= need ? /^\s*yes\b/i : /^\s*no\b/i;
    const hits = (field.options || []).filter((o) => want.test(String(o?.label || "")));
    if (hits.length === 1 && (field.options || []).length <= 3) return { values: [hits[0].label], source: "profile", key: "years_experience", from: `your ${total} years` };
  }
  if (!subject && total != null) {
    if (field.kind === "text") return { values: [total], source: "profile", key: "years_experience" };
    const i = field.options?.length ? yearsOption(Number(total), field.options) : -1;
    if (i >= 0) return { values: [field.options[i].label], source: "profile", key: "years_experience" };
  }
  const offer = learned?.tier === "close" || learned?.tier === "offer" ? { offer: learned.answer } : {};
  // Years WITH something, and the résumé's years in all (091): never
  // written, but what the total already says is one tap away on a card.
  if (subject && total != null && carryOn(copy)) {
    const options = (field.options || []).filter((o) => o?.label);
    // Years of the résumé's own kind of work (091 climb 2): "at least one
    // year of desktop support?" with a desktop support job of a year or more
    // is Yes on a card; "how many years in help desk or similar roles?" is
    // those jobs' years on a card. A kind no job names stays the user's.
    const asked = yearsSubject(withoutThreshold(field.question)) || subject;
    const own = LIKE_THE_RESUME.test(asked) ? null : resumeYearsOf(yearsSubjectList(withoutThreshold(field.question)) || asked, copy.history, copy.now instanceof Date ? copy.now : new Date());
    const years = (n) => `${n} ${n === 1 ? "year" : "years"}`;
    const from = own ? `Your résumé shows ${years(own.years)} of this kind of work${own.title ? ` (${own.title})` : ""}.` : "";
    if (own && need != null && own.years >= need && YES_NO_KINDS.has(field.kind) && !typedBoxOnly(field)) {
      const yes = options.filter((o) => /^\s*yes\b/i.test(String(o.label)));
      const said = options.length ? (yes.length === 1 && options.length <= 3 ? yes[0].label : "") : field.kind === "combobox" ? "Yes" : "";
      if (said) return { skip: "unknown", key: "years_experience", offer: said, note: `${from} Check before you use it.` };
    }
    if (own && own.years >= 1 && need == null && /\bhow many\b/i.test(String(field.question || ""))) {
      if (field.kind === "text") return { skip: "unknown", key: "years_experience", offer: String(own.years), note: `${from} Check it fits what this asks about.` };
      const i = options.length ? yearsOption(own.years, options) : -1;
      if (i >= 0) return { skip: "unknown", key: "years_experience", offer: options[i].label, note: `${from} Check it fits what this asks about.` };
    }
    // "At least 5 years of IT support?" with 4 years of work in all: No.
    if (need != null && Number(total) < need && YES_NO_KINDS.has(field.kind) && !typedBoxOnly(field)) {
      const no = options.filter((o) => /^\s*no\b/i.test(String(o.label)));
      const said = options.length ? (no.length === 1 && options.length <= 3 ? no[0].label : "") : field.kind === "combobox" ? "No" : "";
      if (said) return { skip: "unknown", key: "years_experience", offer: said, note: `Your résumé shows ${total} years of work in all, fewer than the ${need} it asks about. Check before you use it.` };
    }
    // "How many years of relevant experience?" with ranges to pick from: the
    // range the total falls in. Only where it asks about experience like the
    // résumé's own ("relevant", "related", "professional"): years of one
    // skill ("…building backend services?") may be none of them, and a card
    // there would offer a wrong answer (seen live: "2 to 4 years").
    if (need == null && options.length && field.kind !== "text" && /\bhow many\b/i.test(String(field.question || "")) && LIKE_THE_RESUME.test(subject)) {
      const i = yearsOption(Number(total), options);
      if (i >= 0) return { skip: "unknown", key: "years_experience", offer: options[i].label, note: `Your résumé shows ${total} years of work in all. Check it fits what this asks about.` };
    }
  }
  const about = subject ? yearsSubject(withoutThreshold(field.question)) || subject : "";
  const note = subject
    ? total != null
      ? `Your résumé shows ${total} years of work in all. How many with ${about} is yours to say.`
      : `How many years with ${about} is yours to say.`
    : total != null
      ? `Your résumé shows ${total} years of work, but none of its choices fit.`
      : "Your résumé has no dated jobs to count years from.";
  return { skip: "unknown", note, ...offer };
}

const LIKE_THE_RESUME = /^(?:(?:relevant|related|applicable|similar|prior|previous|professional|work|working|overall|direct|directly|industry)\s*)+$/i;
/** A box only typed in (never a list of choices). */
const typedBoxOnly = (field) => ["text", "textarea", "editable"].includes(field.kind);

function decide(field, copy) {
  // A job is suggested here and no files were chosen for this fill (spec
  // 040): the résumé and cover-letter boxes are the user's pick.
  if (copy.holdFiles) {
    if (field.kind === "file" && (isCoverLetterUpload(field) || isResumeUpload(field))) return { skip: "choose_files", key: isCoverLetterUpload(field) ? "cover_letter_file" : "resume_file" };
    if (isCoverLetterText(field)) return { skip: "choose_files", key: "cover_letter" };
    if (isResumeText(field)) return { skip: "choose_files", key: "resume_text" };
  }
  const guard = fieldGuard(field);
  // "Paste your cover letter": the job's letter, when it has one (spec 031);
  // otherwise it stays an essay for the user (or Claude) to write.
  if (guard === "essay" && copy.coverLetterText && isCoverLetterText(field)) {
    // Never cut a letter off: a box too small for it is left for the user.
    const max = field.hints?.maxLength || 0;
    if (max > 0 && copy.coverLetterText.length > max) return { skip: "too_long", key: "cover_letter" };
    return { values: [copy.coverLetterText], source: "profile", key: "cover_letter" };
  }
  // "Paste your résumé": the résumé this application uses, as text (spec 040).
  if ((guard === "essay" || !guard) && copy.resumeText && isResumeText(field)) {
    const max = field.hints?.maxLength || 0;
    if (max > 0 && copy.resumeText.length > max) return { skip: "too_long", key: "resume_text" };
    return { values: [copy.resumeText], source: "profile", key: "resume_text" };
  }
  if (guard === "sensitive" || guard === "consent") {
    // A sensitive answer the user turned on (spec 044): their first choice
    // the site offers; otherwise theirs to answer, as always.
    const mine = sensitiveAnswer(field, copy);
    if (mine) return mine;
    // What the user chose themselves on an earlier application (spec 060):
    // the one choice here that means the same, or theirs with why.
    const own = guard === "sensitive" ? ownSensitive(field, copy) : null;
    if (own) return own;
    // "Willing to take a drug test?", "Do you have a valid driver's
    // license?": a Yes/No question, never a signature or a number (spec 044).
    const standing = standingChoice(field, copy);
    if (standing) return standing;
    // Gender, race, veteran…: say how to have it filled (spec 052).
    const kind = guard === "sensitive" && CHOICE_BOXES.has(field.kind) ? sensitiveKind(field) : "";
    if (kind) return { skip: guard, note: (copy.values?.[`sensitive_${kind}`] || []).length ? SENSITIVE_NO_MATCH : SENSITIVE_OFF };
  }
  // A code the site sent, a password…: the user's, with why (spec 055).
  if (guard === "secret") return { skip: "secret", note: SECRET_NOTE[secretField(field)] || SECRET_NOTE.private };
  // The name box on a self-identification form (Workday's CC-305 "Name"
  // beside its "Date", spec 056) is the form's signature: the user's, with why.
  if (guard === "sensitive" && field.kind === "text" && SELF_ID_NAME_KEYS.has(profileKeyFor(field))) return { skip: guard, note: SELF_ID_SIGNATURE_NOTE };
  if (guard) return { skip: guard };
  // Two questions in one ("willing to travel and relocate?", spec 057 J3 review): the user's.
  if (field.kind !== "file" && field.kind !== "checkbox" && isCompoundQuestion(field.question, field.kind)) return { skip: "unknown", note: COMPOUND_NOTE };
  // Its choices ask about an accommodation or help, and only memory would answer it: the user's, with why.
  // (The user's own answer to this very question is theirs to reuse, spec 060.)
  if (askingHelp(field) && !profileKeyFor(field) && !ownAnswer(field, copy) && learnedAny(field, copy, null)) return { skip: "unknown", note: HELP_CHOICES_NOTE };
  if (field.kind === "file") {
    // The job's cover letter goes only in a box that clearly is for it (spec
    // 031); none = the box is left for the user (or Claude).
    if (isCoverLetterUpload(field)) {
      return copy.coverLetterFile ? { values: [copy.coverLetterFile], source: "profile", key: "cover_letter_file" } : { skip: "no_data", key: "cover_letter_file" };
    }
    if (!isResumeUpload(field)) return { skip: "other_file" };
    return copy.resumeFile ? { values: [copy.resumeFile], source: "profile", key: "resume_file" } : { skip: "no_data", key: "resume_file" };
  }
  // A lone checkbox that reads like an agreement was stopped by the guard
  // above (only the user ticks those). Any other is a yes/no question
  // ("I currently have secondary employment", spec 034).
  // One that states a profile fact ("I am at least 18") is the profile's (spec 057).
  // A box whose own words say "No" (JazzHR's Yes / No pair, both named by
  // the question, 085 E review): a tick there answers No, so a Yes never
  // ticks it — and a No is the "Yes" box left unticked, never a guess.
  if (field.kind === "checkbox" && NO_BOX.test(field.options?.[0]?.label || "")) return field.hints?.required ? { skip: "unknown" } : { skip: "unknown", quiet: true };
  if (field.kind === "checkbox") return preferredNameBox(field, copy) || factBox(field, copy) || yesNoBox(field, copy);
  // Relatives, a board seat, past work or applications here (spec 052).
  if (CHOICE_KINDS.has(field.kind) && isTiesQuestion(field.question)) return tiesAnswer(field, copy);
  const years = yearsAnswer(field, copy);
  if (years) return years;
  // never the user's own details for someone else; with several phone boxes,
  // the number in the main one only (071 A: the page's others are `otherPhones`)
  const key = mainPhoneOnly(profileKeyFor(field), field, copy);
  // 091 FR-104: a box that names another owner or thing ("Company website",
  // "Manager's LinkedIn", "Work email", "Country where you studied", a box
  // for one country only) never gets the user's own detail. Left empty.
  if (notMine(field.question, key)) return field.hints?.required ? { skip: "unknown" } : { skip: "unknown", quiet: true };
  // 091 FR-105, FR-106: "willing to relocate" is the profile's answer to
  // that question, a named place included ("relocate to Austin?"). One that
  // also asks where the person IS ("are you located within, or planning to
  // relocate to within, a reasonable commute of our office?") is two
  // questions in one: the profile's answer is offered on a card, never
  // written. (Seen live: "No" was written for someone who lives there.)
  if (key === "willing_to_relocate" && (isCompoundQuestion(field.question, field.kind) || LIVES_OR_RELOCATES.test(String(field.question || "")))) {
    const mine = (copy.values?.willing_to_relocate || [])[0];
    // (Never a Yes or No offered where it asks which places: 091 climb 2.)
    const asksWhich = /\b(?:which|what|where)\b/i.test(String(field.question || ""));
    return { skip: "unknown", key, ...(typeof mine === "string" && mine && !asksWhich ? { offer: mine } : {}) };
  }
  // (091 climb 2) Moving for the job, asked with a condition or a place the
  // reading above leaves alone ("If not currently in the Bay Area, are you
  // willing to relocate near our office?", "Are you based in New York or
  // willing to relocate…?", "…open to relocating at your own expense?"):
  // the profile's answer is one tap away on a card, never written. Not where
  // the question names the place the profile says the person lives in.
  if (!key && carryOn(copy) && CHOICE_KINDS.has(field.kind) && asksToRelocate(field.question) && !namesHome(field.question, copy)) {
    const mine = (copy.values?.willing_to_relocate || [])[0];
    if (typeof mine === "string" && mine) return { skip: "unknown", key: "willing_to_relocate", offer: mine, note: RELOCATE_CHECK };
  }
  // "Do you need sponsorship for a security clearance?" is not the visa
  // sponsorship the profile knows: never its answer.
  if ((key === "requires_sponsorship" || key === "no_sponsorship_needed") && /\bclearance\b/i.test(String(field.question || ""))) return { skip: "unknown" };
  if (key === "how_heard") return heardAnswer(field, copy);
  // "What is your current immigration status?" for someone who needs no
  // sponsorship: Not Applicable, when the list says so (spec 053).
  const followUp = followUpAnswer(field, copy.values);
  if (followUp) return followUp;
  if (key === "work_auth_status") return statusAnswer(field, copy);
  // One ordered source per key (spec 044, research R2): the profile first; a
  // learned answer only where the profile has no value (or only a stand-in,
  // like the legal first name for a preferred one) — never over it.
  const profileHas = !!key && (copy.values?.[key] || []).length > 0 && !copy.values?.fallback?.has(key);
  // A remembered answer that isn't this kind of box's ("LinkedIn" for the
  // LinkedIn link, spec 040) is never used.
  // Only in a box you type in: "Do you have a LinkedIn profile?" keeps its Yes.
  // (Pay is per job: this company's own answer still comes first.)
  const raw = COMPUTED_KEYS.has(key) || (profileHas && !COMPANY_KEYS.has(key)) ? null : learnedFor(field, copy, key);
  const recalled = raw && profileHas && raw.tier !== "site" ? null : raw;
  const learned = recalled && key && typedBox(field) && !fitsKey(key, recalled.answer) ? null : recalled;
  // The phone number remembered for an extension box (a Workday revisit
  // taken for the user's answer): never put back (spec 036).
  if (learned && phoneInExtension(field, learned.answer, copy)) return { skip: "no_data" };
  // A remembered legal Yes/No that contradicts the profile (spec 036: a
  // reversed question once saved the wrong way): offered, never filled.
  if (learned && key && disagreesWithProfile(key, learned, copy)) return { skip: "unknown", key, offer: learned.answer };
  // A learned answer, with its OWN other wordings ("Washington" → "WA") so a
  // dropdown still finds it — never the profile's old value (spec 020 review).
  const use = (l) => {
    // A remembered catch-all ("Other") for a list the profile reads by its
    // kind (highest education): it names no level of its own, so it never
    // picks a list that has concrete ones (085-E round 2, W6 again). Left
    // with a card; only this site's own "Other" is kept.
    const vague = vagueKept(field, l, key);
    if (vague) return vague;
    // A question the profile has no box for, answered from a list before
    // (spec 060): the one choice here that means the same, never a near guess.
    // The user's own answer to a personal question too (a legal fact's box): strictly.
    if ((!key || isOwnKey(l.question_key)) && CHOICE_KINDS.has(field.kind) && !typedBox(field)) return keptChoice(field, l);
    let values = key ? valueForms(key, l.answer) : [l.answer];
    if (key === "phone" && field.hints?.dialCode) values = values.map(nationalNumber);
    return { values, source: "learned", learnKey: l.question_key, ...(key ? { key } : {}) };
  };
  // "Highest level of education": the user's standing answer before the
  // résumé's degree (spec 044).
  if (key === "degree" && questionKind(field.question, field.kind) === "education_level") {
    const standing = (copy.answers || []).find((a) => a.question_key === "@education_level");
    if (standing) return use(standing);
  }
  // The preferred name's box, with none in the profile: the one typed into
  // such a box before, as the tick above it says (spec 053).
  if (key === "preferred_name" && !profileHas && !(learned && learned.tier !== "offer")) {
    const saved = preferredName(copy);
    if (saved?.source === "learned") return { values: [saved.name], source: "learned", key };
  }
  if (learned && learned.tier !== "close" && learned.tier !== "offer") return use(learned);
  if (key) {
    let values = key === "address_line1" ? streetLine(copy) : copy.values[key] || [];
    if (key === "phone" && field.hints?.dialCode) values = [].concat(values).map(nationalNumber);
    // Today, in the box's own layout (085 E W3: "MM/DD/YYYY" on a US picker).
    if (key === "today_date") values = [...new Set([].concat(values).map((v) => dateForBox(field, v) || v))];
    // The phone's kind (spec 054): the one mobile choice ("Home Cellular",
    // never "Work Cellular"), picked by meaning; none or several: the user's.
    // The profile's own kind (spec 056): a home or work phone picks its line.
    if (key === "phone_type" && values.length && CHOICE_KINDS.has(field.kind)) {
      const kind = phoneKindOf(values[0]);
      const pick = (o) => phoneTypePick(o, kind);
      const opts = (field.options || []).filter((o) => o?.label);
      if (!opts.length) return field.kind === "combobox" ? { values, source: "profile", key, pick } : { values, source: "profile", key };
      const i = pick(opts);
      return i >= 0 ? { values: [opts[i].label], source: "profile", key } : { skip: "unknown", key, note: PHONE_TYPE_NOTES[kind] };
    }
    if (values.length) {
      // An old remembered answer that says otherwise ("Fernwick, OR" where
      // the profile now says Maplewood, 0.55.1): never used; offered to forget.
      const old = profileHas && !COMPANY_KEYS.has(key) && !COMPUTED_KEYS.has(key) ? staleAnswer(field, copy, key, values) : null;
      // Where they live, read only from their address (spec 057 review): "check this".
      const guessed = /based_in_country$/.test(key) && copy.values?.fallback?.has(key) ? { check: BASED_IN_CHECK } : {};
      return { values, source: "profile", key, ...(old ? { stale: old } : {}), ...guessed };
    }
  }
  if (learned?.tier === "close") return use(learned);
  // "Have you previously been employed by Northwind?" (spec 034): from the
  // job history, when the company is known; the user's own answer for this
  // company (a site answer, above) wins.
  if (!key && CHOICE_KINDS.has(field.kind)) {
    const former = formerEmployerAnswer(field.question, copy);
    if (former) return { values: [former], source: "history", key: "former_employer" };
  }
  // A question of a known kind the profile can still answer (spec 044): the
  // languages the user speaks, the highest degree on the résumé.
  const kind = key ? "" : questionKind(field.question, field.kind);
  if (kind === "languages" && typedBox(field)) {
    const names = (copy.languages || []).map((l) => l?.language).filter(Boolean);
    if (names.length) return { values: [names.join(", ")], source: "profile", key: "languages" };
  }
  if (kind === "education_level" && (copy.values?.degree || []).length) return { values: copy.values.degree, source: "profile", key: "degree" };
  // A near wording's answer is only offered — with the question it answered, for the quick card's hint (spec 060 B).
  const offer = learned?.tier === "offer" ? { offer: learned.answer, hint: { how: "near", answer: String(learned.answer), question: String(learned.question_text || ""), same: sameWords(String(field.key || "").split(" "), String(learned.question_key || "").split(" ")) } } : {};
  // The same question asked on another site (089: in-office days, pay):
  // offered on its card, never filled.
  const same = offer.offer ? null : sameMeaningOffer(field, copy, key);
  if (same) return { skip: key ? "no_data" : "unknown", ...(key ? { key } : {}), ...same };
  if (key) return { skip: "no_data", key, ...offer };
  // A phone extension the profile has no place for: an optional one is left
  // empty quietly, never "Needs you" (spec 053).
  if (isPhoneExtension(field) && !field.hints?.required) return { skip: "unknown", quiet: true, ...offer };
  // A question about someone else: a remembered answer is fine, a guess from
  // the user's own data is not.
  if (OTHER_PERSON.test(field.question || "")) return { skip: "other_person" };
  return { skip: "unknown", ...offer };
}

// The phone's choice in a "Phone Device Type" list: by default a personal
// mobile, never a work line; the profile can say home or work (spec 056).
const MOBILE = /\b(mobile|cell|cellular|cellphone)\b/i;
const WORK_LINE = /\b(work|business|office|company)\b/i;
const HOME_LINE = /\b(home|landline|residence|residential|house)\b/i;
const PHONE_TYPE_NOTES = {
  mobile: "None of its choices is clearly a personal mobile: yours to pick.",
  home: "None of its choices is clearly a home phone: yours to pick.",
  work: "None of its choices is clearly a work phone: yours to pick.",
};

/** "mobile" | "home" | "work" from the profile's phone type words ("Home", "Work", "Mobile"). */
export function phoneKindOf(value) {
  const v = String(value ?? "").toLowerCase();
  return v.startsWith("home") ? "home" : v.startsWith("work") ? "work" : "mobile";
}

/**
 * The one choice for this kind of phone, or -1 (none or several: the user's).
 * mobile: "Mobile", "Home Cellular", never "Work Cellular". home: "Home",
 * "Landline", never a cell. work: "Work", "Business"; a work cell only when
 * it's the one work line.
 */
export function phoneTypePick(options, kind = "mobile") {
  const labels = (options || []).map((o) => String(o?.label ?? ""));
  const only = (test) => {
    const hits = labels.map((l, i) => (test(l) ? i : -1)).filter((i) => i >= 0);
    return hits.length === 1 ? hits[0] : -1;
  };
  if (kind === "home") return only((l) => HOME_LINE.test(l) && !MOBILE.test(l) && !WORK_LINE.test(l));
  if (kind === "work") {
    const line = only((l) => WORK_LINE.test(l) && !MOBILE.test(l));
    return line >= 0 ? line : only((l) => WORK_LINE.test(l));
  }
  return only((l) => MOBILE.test(l) && !WORK_LINE.test(l));
}

const fold = (v) => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// The status words a place box's old label carried (Lever's "No location
// found. Try entering a different location", "Loading", 0.55.1).
const STATUS_NOISE = /no (location|locations|results?|matches|options) found|try entering a different (location|search)|please try again|searching|loading/g;

/** Is this text (a saved question's words after the box's own) only that status noise? */
function onlyStatusNoise(rest) {
  const t = fold(rest);
  return !!t && !t.replace(STATUS_NOISE, " ").trim();
}

/**
 * A remembered answer for a box the profile answers that disagrees with the
 * profile (0.55.1): {key, answer} to offer "Forget it", else null. "Maplewood,
 * OR, USA" agrees with the profile's "Maplewood, OR"; "Fernwick, OR" doesn't.
 */
export function staleAnswer(field, copy, key, values) {
  let learned = learnedFor(field, copy, key);
  // Saved under the box's old, noisy label ("Current location No location
  // found… Loading", before 0.55.1): the same question with words after it.
  // Only when what follows is that status noise alone: never another question.
  if (!learned || learned.tier === "offer") {
    const own = field.key && field.key.length >= 4 ? field.key : "";
    learned =
      (own &&
        (copy.answers || []).find((a) => {
          const k = String(a.question_key || "");
          return k.startsWith(`${own} `) && onlyStatusNoise(k.slice(own.length));
        })) ||
      null;
  }
  if (!learned || !String(learned.answer ?? "").trim()) return null;
  const said = fold(learned.answer);
  const agrees = values.some((v) => {
    const f = fold(v);
    return !!f && (said === f || said.startsWith(`${f} `) || f.startsWith(`${said} `));
  });
  return agrees ? null : { key: learned.question_key, answer: String(learned.answer).slice(0, 200) };
}

const CHOICE_BOXES = new Set(["radio", "select", "combobox", "buttons"]);

/** Self-identification the user's own choice is kept for (spec 060); a text-message opt-in is an agreement, never kept. */
export const OWN_SENSITIVE = new Set(["gender", "hispanic", "race", "veteran", "disability"]);

/**
 * A kept answer in a box with choices (spec 060): the one choice that means
 * the same (classify/optionMatch.js), else the box is the user's with why
 * ("None of the choices matched your saved answer"). A list drawn only when
 * opened is picked the same way once it shows.
 * @param {object} field
 * @param {{answer: string, question_key: string, question_text?: string, options?: string[]}} kept
 * @param {{kind?: string, more?: object}} [how] the sensitive kind, and what else the decision carries
 */
export function keptChoice(field, kept, { kind = "", more = {}, wide = true } = {}) {
  const from = { answer: kept.answer, options: kept.options || [], question: kept.question_text || "" };
  const page = { question: field.question, kind, wide };
  // (`keptQuestion`: the question it was the answer to, for the quick card's hint — spec 060 B.)
  const base = { source: "learned", learnKey: kept.question_key, kept: String(kept.answer), keptQuestion: String(kept.question_text || ""), ...more };
  const options = (field.options || []).filter((o) => o?.label);
  if (!options.length) return { values: [kept.answer], ...base, ...(field.kind === "combobox" ? { pick: keptPick(from, page) } : {}) };
  const m = mapKeptAnswer(from, { ...page, options });
  // No choice means it: the user's, with the kept answer as the card's hint ("You answered “…” before").
  return m ? { values: [m.label], ...base } : { skip: "no_option_match", note: noMatchNote(kept.answer), ...(more.key ? { key: more.key } : {}), hint: { how: "kept", answer: String(kept.answer), question: String(kept.question_text || "") } };
}

// A question that mentions the topic but asks something else: about someone
// else ("Are you a military spouse?"), a detail (branch, discharge, dates),
// a need ("Do you require an accommodation for a disability?"). Its answer
// is never kept as the user's status, and their status never answers it.
// Only a short question is read this way: a form's own long notice (the
// CC-305's "…reasonable accommodation…", a veteran form's "…within three
// years of discharge…") says these words and still asks for the status —
// there the choices decide, by meaning alone.
const STATUS_ASK_MAX = 140;
const SOMEONE_ELSE = /\bspouses?\b|\bpartners?\b|\bdependents?\b|\bfamily\b|\brelat(ed|ives?)\b|\bcaregivers?\b|\bemergency\b|\bcontacts?\b|\bchild(ren)?\b|\banyone\b|\bmanagers?\b|\bsupervisors?\b|\bemployed here\b/i;
const OFF_TOPIC = /\bprevent\w*|\bperform\w*|\bessential functions?\b|\baccommodat\w*|\bbenefits?\b|\binsurance\b|\binjur\w*|\bprograms?\b|\btraining\b/i;
const SERVING_OR_GOVERNMENT = /\bgovernment\b|\bfederal\b|\bemploy\w*|\bmember of the\b|\bcurrently\b|\bofficers?\b/i;
const NOT_STATUS = {
  veteran: new RegExp(`${SOMEONE_ELSE.source}|${OFF_TOPIC.source}|\\bcurrently serving\\b|\\bactive duty\\b|\\breserves?\\b|\\breservists?\\b|\\bbranch\\b|\\bdischarge\\w*|\\brank\\b|\\bdates?\\b|\\byears?\\b|\\bwhen\\b`, "i"),
  disability: new RegExp(`${SOMEONE_ELSE.source}|${OFF_TOPIC.source}|\\bassist\\w*|\\brequire\\w*|\\bneed\\w*\\b|\\bdescribe\\b|\\bspecify\\b|\\btype of\\b|\\bnature of\\b|\\bever been\\b`, "i"),
  gender: SOMEONE_ELSE,
  race: SOMEONE_ELSE,
  hispanic: SOMEONE_ELSE,
};

/**
 * Which self-identification status this box asks the user for (spec 060):
 * "veteran" | "disability" | "gender" | "race" | "hispanic", or "". Only a
 * box with choices; never a question that only mentions the topic.
 */
export function ownSensitiveKind(field) {
  if (!CHOICE_BOXES.has(field?.kind)) return "";
  const kind = sensitiveKind(field);
  if (!OWN_SENSITIVE.has(kind)) return "";
  const q = String(field.question || "");
  // Serving in the military, or working for a government, now or lately
  // (Peraton's "a member of the military or employee of the federal…
  // government", 074 A5): a job question, whatever its length — never the
  // veteran status, which says "veteran".
  if (kind === "veteran" && !/veteran/i.test(q) && SERVING_OR_GOVERNMENT.test(q)) return "";
  return q.length <= STATUS_ASK_MAX && NOT_STATUS[kind]?.test(q) ? "" : kind;
}

/**
 * A self-identification question (veteran, disability, gender, race,
 * Hispanic or Latino) the user answered themselves before (spec 060): their
 * own choice, mapped to this list. Never one Claude or an AI gave; never a
 * box you type in, a tick or a "select all" list. Null: nothing kept.
 */
function ownSensitive(field, copy) {
  const kind = ownSensitiveKind(field);
  if (!kind) return null;
  // Their own answer to this very question (answered on a quick card, spec
  // 060 B) comes first, when this list still has that choice: another site's
  // wording of the status never un-teaches this one.
  const here = ownAnswer(field, copy);
  if (here && String(here.answer ?? "").trim()) {
    const same = keptChoice(field, here, { kind, wide: carryOn(copy), more: { key: `sensitive_${kind}`, sensitive: true } });
    if (!same.skip) return same;
  }
  const key = ownSensitiveKey(kind);
  const kept = (copy.answers || []).find((a) => a.question_key === key && isUsersOwn(a) && String(a.answer ?? "").trim());
  if (!kept) return null;
  return keptChoice(field, kept, { kind, wide: carryOn(copy), more: { key: `sensitive_${kind}`, sensitive: true } });
}

/**
 * A sensitive question the user answers by themselves (spec 044): the first
 * of their ordered choices the site offers. "Decline" only when it's one of
 * their choices, and only a declining option for it; a choice never lands on
 * a declining option by a loose match. None offered: theirs, as always.
 */
function sensitiveAnswer(field, copy) {
  const kind = sensitiveKind(field);
  const choices = kind ? copy.values?.[`sensitive_${kind}`] || [] : [];
  if (!choices.length) return null;
  const key = `sensitive_${kind}`;
  if (field.kind === "checkbox") {
    // A lone box ("Text me updates"): ticked only for a Yes.
    if (kind !== "sms_consent") return null;
    return /^yes$/i.test(String(choices[0]).trim()) ? { values: ["Yes"], source: "profile", key, sensitive: true } : { skip: "unknown", quiet: true };
  }
  if (!CHOICE_BOXES.has(field.kind)) return null;
  const options = (field.options || []).filter((o) => o?.label);
  if (!options.length) {
    // A list drawn only when opened: its words aren't known yet. `choices`:
    // the writer picks by meaning once it's open (Workday's "Not Declared",
    // "I do not wish to self-identify", spec 052).
    const values = choices.flatMap((c) => (DECLINE.test(c) ? DECLINE_FORMS : [c]));
    return { values, source: "profile", key, sensitive: true, choices, sensitiveKind: kind, wide: carryOn(copy) };
  }
  const i = sensitivePick(choices, options, kind, field.question, carryOn(copy));
  return i >= 0 ? { values: [options[i].label], source: "profile", key, sensitive: true } : null;
}

/**
 * The first of the user's ordered sensitive choices a list offers (spec 044),
 * or -1. "Decline" only for a declining option; any other choice never lands
 * on a declining option by a loose match. Pure: also the writer's pick for a
 * list whose options show only when opened (spec 052).
 * Veteran and disability lists (spec 052 review) are matched by MEANING only:
 * "I am a protected veteran" is never "a veteran but not a protected
 * veteran" by shared words or a leading "I am".
 * @param {string[]} choices
 * @param {Array<{label: string}>} options
 * @param {string} [kind] the sensitive kind ("veteran", "disability", …)
 */
export function sensitivePick(choices, options, kind = "", question = "", wide = true) {
  const meaningOf = MEANINGS[kind];
  for (const choice of choices || []) {
    let i = -1;
    if (DECLINE.test(choice)) i = options.findIndex((o) => DECLINE.test(o?.label || ""));
    else if (meaningOf) i = sameMeaning(choice, options, meaningOf);
    else {
      i = matchOption(choice, options, { strict: true });
      if (i < 0) i = matchOption(choice, options);
      if (i >= 0 && DECLINE.test(options[i].label)) i = -1;
      // A choice that says another identity than the answer does (091, a
      // fresh live page: "Male" picked "Transgender (male)" by its shared
      // word, beside a plain "Man"): never by a loose match.
      if (i >= 0 && anotherIdentity(choice, options[i].label)) i = -1;
    }
    // The site's own wording of the same status (091), read as a kept answer
    // is (classify/optionMatch.js, closed-world): "I am not a veteran" on a
    // list that asks only about protected veterans is its one "I am not a
    // protected veteran"; "Male" is "Man"; "Hispanic or Latino" is "Hispanic
    // or Latinx". The same choice a list with its choices on show already got.
    if (i < 0 && wide && !DECLINE.test(choice)) i = otherWording(choice, options, kind, question);
    if (i >= 0) return i;
  }
  return -1;
}

/** `label` names an identity (transgender, non-binary, the other sex…) the answer doesn't. */
function anotherIdentity(answer, label) {
  return OTHER_IDENTITY.test(String(label || "")) && !OTHER_IDENTITY.test(String(answer || ""));
}

function otherWording(choice, options, kind, question) {
  const labels = (options || []).filter((o) => o?.label);
  if (!labels.length) return -1;
  const at = (k) => (k >= 0 ? options.indexOf(labels[k]) : -1);
  const group = at(sameGroupChoice(kind, choice, labels));
  if (group >= 0) return group;
  if (kind !== "veteran" && kind !== "disability") return -1;
  const m = mapKeptAnswer({ answer: choice }, { options: labels, kind, question });
  return m && !DECLINE.test(m.label) ? at(m.index) : -1;
}

// (What a veteran / disability choice means, for the profile's own choices: classify/sensitiveMeaning.js.)
export { disabilityMeaning, veteranMeaning };

const MEANINGS = { veteran: veteranMeaning, disability: disabilityMeaning };

/**
 * The one option that means the same as `choice`; with no meaning read from
 * it, only its exact words or an option starting with them. Else -1.
 */
function sameMeaning(choice, options, meaningOf) {
  const want = meaningOf(choice);
  const one = (hits) => (hits.length === 1 ? hits[0] : -1);
  const idx = (test) => options.map((o, k) => (test(String(o?.label || ""), k) ? k : -1)).filter((k) => k >= 0);
  if (want) return one(idx((l) => meaningOf(l) === want));
  const exact = matchOption(choice, options, { strict: true });
  if (exact >= 0) return exact;
  const c = String(choice).trim().toLowerCase();
  return c.length >= 4 ? one(idx((l) => l.trim().toLowerCase().startsWith(c) && !DECLINE.test(l))) : -1;
}

/**
 * A screening question held back only for its words ("background check",
 * "driver's license"): when it's a Yes/No choice, the user's standing answer
 * (spec 044), else theirs to answer (and saved for next time). An agreement
 * among its choices keeps it the user's alone.
 */
function standingChoice(field, copy) {
  const kind = questionKind(field.question, field.kind);
  if (!["background_check", "drug_test", "license"].includes(kind)) return null;
  const options = (field.options || []).map((o) => o?.label || "");
  if (options.some((l) => untouchableChoice(l, field.kind, field.question))) return null;
  if (askingHelp(field)) return { skip: "unknown", key: kind, note: HELP_CHOICES_NOTE };
  const standing = (copy.answers || []).find((a) => a.question_key === `@${kind}`);
  if (!standing) return { skip: "unknown", key: kind };
  return keptChoice(field, standing);
}
