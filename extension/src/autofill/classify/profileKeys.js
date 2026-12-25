// Which profile answer a field asks for, and which fields must never be
// touched. PURE (no DOM): unit-tested in test/fill-engine.spec.js.
//
// The words shown to people (labels, questions) are the stable signal on any
// site; the HTML `autocomplete` attribute, when a site sets it, is even better.

import { sponsorshipKey } from "./sponsorship.js";
import { HEARD_ABOUT, questionKind } from "./kinds.js";
import { secretField } from "./secrets.js";
import { readMeaning } from "./meaningLibrary.js";
import { cleanQuestion } from "./question.js";
import { countryIso, dialForms, dialOf, numberDial, profileDial } from "./dial.js";

export { HEARD_ABOUT };

// What a "phone type" box gets, by the profile's phone type (spec 056).
const PHONE_TYPE_WORDS = { mobile: ["Mobile", "Cell"], home: ["Home", "Landline"], work: ["Work", "Business"] };

// ---- Never touch ----------------------------------------------------------

/** Protected self-identification: the user's to answer, always. */
export const SELF_ID =
  /ethnic|\brace\b|racial|gender|\bsex\b|hispanic|latin[ox]|veteran|military|armed forces|disab(?:led|ilit)|handicap|sexual orientation|lgbtq?|transgender|\bpronouns?\b|voluntary (self[- ]?)?(identification|disclosure)|self[- ]identif|date of birth|birth ?date|\bdob\b|marital|religio|pregnan|\bage (bracket|range|group|band|category)\b/i;

/** Private numbers and documents: never filled, never remembered. */
export const PRIVATE =
  /\bssn\b|social security|national (id|insurance)|passport|driver'?s?\s*licen[cs]e|licen[cs]e (number|no)|tax (id|number)|\btin\b|bank|routing|account number|credit card|card number|\bcvv\b|mother'?s maiden/i;

/** Questions about someone else (a reference, an emergency contact). */
export const OTHER_PERSON =
  /\breferences?\b(?! (number|code|id)\b)|emergency contact|\breferr(er|ed by|ing|al)\b|who referred|\bsupervisor'?s?\b|\bmanager'?s (name|email|phone)|\bspouse'?s?\b|\bguardian\b|next of kin|\b(husband|wife|father|mother|parents?|partner|son|daughter|child|children|siblings?|brother|sister|relatives?|family members?|household|dependents?|cousin|uncle|aunt)'?s?\b|\bthe person\b|\banyone\b|\bsomeone\b/i;

/**
 * Agreeing to terms or attesting to something: only the user can. A lone
 * checkbox is an agreement only when it reads like one (spec 034): agree,
 * consent, acknowledge, certify, attest, terms, privacy, policy, "I have
 * read", "true and complete", a signature, an attestation ("I hereby
 * declare…", "I confirm the information is correct", "to the best of my
 * knowledge", "By ticking this box…") — and an opt-in to messages ("Text me
 * updates", "I'd like to receive emails"): agreeing to be contacted.
 */
export const CONSENT =
  /\bdeclare\b|\bhereby\b|\bi confirm\b|\bverify\b|\baccurate\b|\bcorrect\b|\bhonest(ly)?\b|\bby (selecting|ticking|checking|clicking|submitting)\b|to the best of my knowledge|\b(text|sms|e-?mail|call|contact|message) me\b|\bopt[\s-]?in\b|\breceive (text|sms|e-?mail|messages|updates|communications|alerts|news)|\bi (have read|agree|accept|acknowledge|certify|attest|consent|understand|confirm that|authori[sz]e)|\b(agree|accept)\b.*\b(terms|conditions|policy|polic(y|ies))|terms (of|and|&)|terms\b|conditions\b|privacy|\bpolic(y|ies)\b|consent|acknowledg|attest|certif(y|ication that)|true,? (and|&) (complete|correct|accurate)|authori[sz]e .*(background|credit|drug|check|verification)|background check|by (checking|clicking|submitting)|e-?signature|electronic signature|\bsignature\b|\b(process|processing|store|storing|retain|retaining|hold|holding)\b[^.?!]{0,40}\bpersonal (information|data|details)\b/i;

/** Essays: a person writes these (Write in the panel helps). */
export const ESSAY =
  /cover[\s_-]*letter|why (do you|are you|would you|this|our|we)|why .*(interest|join|work)|tell us (about|why)|describe (a|your|how)|what (makes|interests|excites|motivates)|anything else|additional (info|information|comments)|in your own words/i;

/** Page furniture that isn't an application question. (A password box is a
 * secret, classify/secrets.js; "experience with password resets?" is a question.) */
export const NOISE =
  /cookie|newsletter|subscribe|marketing|notification|preference|personaliz|search jobs|keyword|job alert|captcha|promo(tion)? code|coupon/i;

/** A marketing sign-up, by its words (073: Stripe's footer box "Get industry
 * insights and updates from Stripe" got the profile email): only sign-up
 * wording — getting or receiving news / updates / insights, a mailing list,
 * joining a talent community. Never filled; listed for the user (a box in a
 * sign-up form of its own is left quietly: scan.js `hints.signup`).
 * ("Referred by someone in our talent network?", "product updates from your
 * last role" are questions.) */
export const MARKETING =
  /\b(get|receive|sign up for|send me)\b[^.?!]{0,30}\b(news|updates|insights|newsletters?)\b|\bmailing list\b|\bjoin our talent (community|network|pool)\b|\bstay in (touch|the loop)\b/i;

// An agreement in so many words (any kind of box, or a choice's own label).
// ("Experience with electronic signature tools?" is not one.)
const AGREEING =
  /\bi (agree|accept|certify|attest|acknowledge|authori[sz]e)|\bby typing my (full |legal )?name\b|\btype your (full |legal )?name\b[^.?!]{0,80}\b(certify|attest|confirm|agree|acknowledge)|signature(?!\s*(tools?|software|platforms?|apps?|solutions?)\b)|\b(agree|accept)\b.*\b(terms|conditions|polic)|background check|authori[sz]e .*(background|credit|drug|check)/i;
const CHOICES = new Set(["checkbox_list", "radio", "buttons", "select", "combobox"]);

// A choice that IS an agreement, by its phrasing — never a bare word
// ("Accurate typing", "Contact me later" are ordinary choices).
export const AGREEMENT_OPTION =
  /\bi (hereby )?(agree|accept|consent|acknowledge|certify|declare|confirm|attest|authori[sz]e|verify|understand|have read)\b|\bby (ticking|checking|selecting|clicking|submitting)\b|\bterms (of|and|&)\b|\bterms and conditions\b|\bprivacy (policy|notice|statement)\b|to the best of my knowledge|\bhereby\b|\b(e-?|electronic )signature\b/i;

// A choice that declares something about the person (spec 034 review): "Yes,
// I have a disability", "I am a protected veteran", "I identify as…",
// "Decline to self-identify" — not "Veteran job fair" or "Military.com".
const DECLARES = /\bi (am|identify|have|do not|don'?t|choose not|wish not)\b|\bprefer not\b|\bdecline\b|\bnot a (protected )?veteran\b|\bprotected veteran\b|\bwish to (answer|disclose|self)|^\s*(yes|no)\b/i;
// The answers a self-ID question offers (gender, race, ethnicity).
const SELF_ID_VALUE =
  /^\s*(male|female|man|woman|non-?binary|transgender|hispanic or latino|not hispanic or latino|white|black or african american|asian|american indian or alaska native|native hawaiian or other pacific islander|two or more races|disabled|not disabled)\b/i;
// A question that says nothing about what it asks ("Please select one").
const VAGUE = /^\W*((please )?(select|choose|check|pick|mark)( one| an option| all that apply| one of the (boxes|options) below)?|)\W*$/i;

/** Is this choice a self-ID answer (given its question)? */
function selfIdOption(label, question) {
  const l = String(label || "");
  if (SELF_ID.test(l) && DECLARES.test(l)) return true;
  return SELF_ID_VALUE.test(l) && (VAGUE.test(question) || SELF_ID.test(question));
}

/** Choices that are self-ID answers by themselves ("Hispanic or Latino",
 * "White", "Disabled"). Two or more in one list make it a self-ID list
 * whatever its question says ("Which describes you?"). Words that only
 * mention a topic ("Military.com", "Veteran job fair") don't count. */
function selfIdList(labels) {
  return labels.filter((l) => SELF_ID_VALUE.test(l)).length >= 2;
}

/**
 * guardReason for a scanned field: its question, its kind, its choices'
 * labels — and the heading it sits under: a lone "I do not wish to answer"
 * under "Voluntary Self-Identification" is self-ID (spec 034 review).
 */
export function fieldGuard(field) {
  // A code the site sent, a password, a PIN, a card or an SSN (spec 055):
  // never filled, offered or learned, whatever else the box says.
  if (secretField(field)) return "secret";
  const guard = guardReason(field?.question || "", field?.kind, (field?.options || []).map((o) => o?.label || ""));
  if (guard === "sensitive" || guard === "consent") return guard;
  // The box's own name or id says what its label doesn't (085 E, JazzHR's
  // CC-305 form: "Name" and "Date" named resumator-eeoc_disability_signature
  // and _date): a self-ID form's box, or a signature.
  const named = namedGuard(field);
  if (named) return named;
  // A site's own job search ("Start your job search here", iCIMS's
  // searchKeyword, 085-E round 2): page furniture, never an application
  // question, so never filled, learned or carded.
  if (siteSearchBox(field)) return "noise";
  const around = [field?.hints?.group, field?.hints?.section].filter(Boolean).join(" ");
  if (around && SELF_ID.test(around)) return "sensitive";
  // A box in a marketing sign-up form of its own (scan.js marks it, 073).
  if ((!guard || guard === "noise") && field?.hints?.signup) return "marketing";
  return guard;
}

// A self-ID form's box, by its name or id: "eeoc", "ofccp", "self_id",
// "selfIdentified…", "disability", "voluntary" (as a word part, so
// "resumator-eeoc_disability_date-value" counts and "disabled" never does).
const SELF_ID_NAME = /(^|[^a-z])(eeoc?|ofccp|vevraa|voluntary)(?=$|[^a-z])|self[\s_-]?id(?![a-z])|self[\s_-]?identif|selfidentif|disabilit/i;
// A signature box, by its name or id ("…_signature-value", "esignature").
const SIGNATURE_NAME = /signature/i;

/** Its name and id, as one text ("" when the box has neither). */
const ownNames = (field) => [field?.hints?.name, field?.hints?.id].filter(Boolean).join(" ");

/** Is this box named as a signature ("eeoc_disability_signature")? */
export function signatureNamed(field) {
  return SIGNATURE_NAME.test(ownNames(field));
}

// A site search box, by its name or id ("searchKeyword", "search_location",
// "jsb_f_keywords_i") or its whole words ("Start your job search here",
// "Search jobs", "Keywords"); "How long is your job search?" is a question.
// Never a list's own search box (a combobox, Workday's prompt).
const SEARCH_NAME_CI = /(^|[^a-z])(search|keywords?)(?![a-z])/i;
const SEARCH_NAME_CAMEL = /(^|[^a-zA-Z])(search|keywords?)(?=[A-Z])/;
const SEARCH_WORDS = /\b(start|begin) your (job )?search\b|^\W*search (all |our |open )?(jobs|openings|positions|roles|careers|vacancies)\b|^\W*(job )?(search|keywords?)\W*$/i;

/** Is this box a site's own search (type=search, a form with role=search, a search name or wording)? */
export function siteSearchBox(field) {
  if (field?.kind === "combobox" || field?.kind === "chips" || field?.kind === "file") return false;
  const el = field?.el;
  if (el && typeof el.getAttribute === "function" && el.getAttribute("role") === "combobox") return false;
  if (field?.hints?.type === "search") return true;
  try {
    if (el?.closest?.("[role=search]")) return true;
  } catch {
    /* a box mid-redraw */
  }
  const names = ownNames(field);
  if (names && (SEARCH_NAME_CI.test(names) || SEARCH_NAME_CAMEL.test(names))) return true;
  return SEARCH_WORDS.test(String(field?.question || ""));
}

/** "sensitive" for a box named as a self-ID form's, "consent" for one named as a signature, else null. */
function namedGuard(field) {
  const names = ownNames(field);
  if (!names) return null;
  if (SELF_ID_NAME.test(names)) return "sensitive";
  if (field?.kind !== "checkbox_list" && SIGNATURE_NAME.test(names)) return "consent";
  return null;
}

/**
 * A choice that must never be ticked or picked for the user: a self-ID
 * answer, a private number, an agreement by its phrasing.
 */
export function untouchableChoice(label, kind = "checkbox_list", question = "") {
  const l = String(label || "");
  return selfIdOption(l, question) || PRIVATE.test(l) || AGREEING.test(l) || AGREEMENT_OPTION.test(l);
}

/**
 * Why a field is left alone, or null. Self-ID and consent come first. For a
 * group of choices every option counts too (spec 034 review): a list whose
 * options declare a disability or a veteran status (or, under a vague
 * question, offer gender or race values) is self-ID; a list with an
 * agreement among its options is the user's (never ticked, never learned).
 * @param {string} question
 * @param {string} kind
 * @param {string[]} [options] the choices' labels
 */
export function guardReason(question, kind, options = []) {
  const q = String(question || "");
  if (SELF_ID.test(q) || PRIVATE.test(q)) return "sensitive";
  const labels = CHOICES.has(kind) ? (options || []).map((o) => String(o || "")) : [];
  if (selfIdList(labels) || labels.some((l) => selfIdOption(l, q) || PRIVATE.test(l))) return "sensitive";
  if ((kind === "checkbox" || kind === "checkbox_list") && CONSENT.test(q)) return "consent";
  if (labels.some((l) => AGREEMENT_OPTION.test(l) || AGREEING.test(l))) return "consent";
  // Agreeing, in any form (a box, a Yes/No question, a dropdown).
  if (CONSENT.test(q) && AGREEING.test(q)) return "consent";
  if (NOISE.test(q)) return "noise";
  if (MARKETING.test(q)) return "marketing";
  if (ESSAY.test(q) && (kind === "textarea" || kind === "editable" || kind === "text")) return "essay";
  return null;
}

// ---- Profile keys ---------------------------------------------------------

const AUTOCOMPLETE = {
  "given-name": "first_name",
  "additional-name": "middle_name",
  "family-name": "last_name",
  name: "full_name",
  nickname: "preferred_name",
  email: "email",
  tel: "phone",
  "tel-national": "phone",
  "tel-country-code": "phone_country",
  "street-address": "address_line1",
  "address-line1": "address_line1",
  "address-line2": "address_line2",
  "address-line3": "address_line3",
  "address-level2": "city",
  "address-level1": "state",
  "postal-code": "postal_code",
  country: "country",
  "country-name": "country",
  url: "portfolio_url",
};

// Ordered: FIRST match wins, so specific beats generic.
const RULES = [
  // A name's prefix or suffix ("Mr", "Jr": Dayforce, spec 041): the profile
  // has neither, so it stays empty — never "for you" when it's optional.
  { key: "name_prefix", re: /^\W*(name\s*)?(prefix|salutation)\W*$/i },
  { key: "name_suffix", re: /^\W*(name\s*)?suffix\W*$/i },
  // How the name is said ("Name Pronunciation", "How do you pronounce your
  // name?", Lever, 085 E W7): the profile keeps none, so it's the user's —
  // never the full name.
  { key: "name_pronunciation", re: /pronounc|pronunciation|phonetic/i },
  { key: "email_confirm", re: /(confirm|re-?enter|re-?type|verify|repeat)\s*(your\s*)?e-?mail/i },
  { key: "preferred_last_name", re: /preferred[\s_-]*(last|family|sur)[\s_-]*name/i },
  // "What's the name you'd prefer us to use?" (Greenhouse, spec 044).
  { key: "preferred_name", re: /preferred[\s_-]*(first[\s_-]*)?name|nick[\s_-]*name|\bgo(es)? by\b|name (that )?you(['’]?d| would)? (prefer|like)( us)?( to use)?|what (should|may) we call you/i },
  { key: "middle_name", re: /middle[\s_-]*(name|initial)/i },
  { key: "first_name", re: /first[\s_-]*name|given[\s_-]*name|forename/i },
  { key: "last_name", re: /last[\s_-]*name|surname|family[\s_-]*name/i },
  // "Your name" only as the whole label ("Your Name", "What is your name?"):
  // never a question that merely mentions it (085 E W7).
  { key: "full_name", re: /full[\s_-]*(legal[\s_-]*)?name|legal[\s_-]*name|^\W*((what is|what's|enter|type|please enter) )?your[\s_-]*(full[\s_-]*)?name\W*$|^\W*name\W*$/i },
  { key: "email", re: /e-?mail/i },
  // "Preferred Contact Method" (Dayforce, spec 040): Email.
  { key: "contact_method", re: /(preferred|best)[\s_-]*(method|way|mode|means)[\s_-]*(of[\s_-]*)?contact|contact[\s_-]*(method|preference)|how (should|would you like|do you prefer) (we|us|to be) (to )?contact/i },
  { key: "phone_type", re: /(phone|device)[\s_-]*(device[\s_-]*)?type|type of phone/i },
  // Workday's "Country/Region Phone Code" (spec 056) too.
  { key: "phone_country", re: /country([\s_-]*\/[\s_-]*region)?[\s_-]*(phone[\s_-]*)?code|phone.*country|dialing code/i },
  // Someone's work line (Taleo's "Work Phone Number", spec 044): the profile
  // has none, so it stays empty — never the user's own number.
  { key: "work_phone", re: /\b(work|business|office)[\s_-]*(phone|telephone|tel)\b/i },
  { key: "phone", re: /phone|mobile|telephone|\bcell(ular)?\b/i },
  { key: "linkedin_url", re: /linked[\s_-]*in/i },
  { key: "github_url", re: /git[\s_-]*hub/i },
  { key: "portfolio_url", re: /portfolio|personal[\s_-]*(web)?site|website|^url$|other (url|link)/i },
  // Sponsorship is decided before these rules (sponsorship.js, spec 036);
  // this one is only for a box with no label, by its name or id.
  { key: "requires_sponsorship", nameOnly: true, re: /sponsor/i },
  {
    key: "authorized_to_work",
    re: /authori[sz]ed[\s\S]*(work|employ)|work[\s_-]*authori[sz]ation|legally[\s\S]*(work|employ)|eligib[\s\S]*(work|employ)|right to work/i,
  },
  // Never relocation help ("Will you require relocation assistance?", spec 057).
  { key: "willing_to_relocate", re: /relocat(?![^?]*\b(assistance|package|benefits?|reimburse\w*|expenses?|bonus|allowance|support)\b)/i },
  // From the résumé (education, the most recent job) — spec 015 R2.
  { key: "graduation_year", re: /graduat(ion|ed)?[\s_-]*(year|date)|year of graduation|completion[\s_-]*(year|date)|year (completed|graduated)/i },
  { key: "field_of_study", re: /field[\s_-]*of[\s_-]*study|^\W*(major|academic discipline|area of study|concentration|course of study)\b/i },
  { key: "degree", re: /^\W*(degree( (type|level|earned|obtained|received))?|(highest )?(level of )?education( level)?|highest degree)\W*$/i },
  { key: "school", re: /^\W*((school|university|college|institution)( name| attended)?|school (or|\/) university|name of (school|university|college|institution))\W*$/i },
  // Lever's school list (072 D2c): "Which school do you attend?"
  { key: "school", re: /^\W*which (school|university|college)( or (university|college))? (do|are|did) you (currently )?(attend|attending)\b[^?]{0,40}\?/i },
  { key: "current_title", re: /^\W*(your )?(current|most recent) (job[\s_-]*)?(title|position|role)\W*$/i },
  { key: "current_company", re: /^\W*(your )?(current|most recent|present) (company|employer)( name)?\W*$/i },
  // Before the address rules: "Please state your salary…" is about salary.
  // A box for the résumé's skills (comma list): never a yes/no question about one.
  { key: "skills", re: /^(key |technical |relevant |professional |core |your )?skills( (and|&) (expertise|competencies|qualifications))?\s*(\(.*\))?\s*:?$|^list (of )?(your )?(key |relevant |technical )?skills[^?]*$/i },
  // Per hour / per year beside the salary (iCIMS' "Desired Salary Time Frame").
  { key: "salary_period", re: /(salary|pay|compensation|wage)[\s_-]*(time[\s_-]*frame|period|frequency|basis|unit|interval)\b/i },
  // (091 Prove: "desired total compensation", "expected total base pay compensation": words between; never one end of a range.)
  { key: "desired_salary", re: /\b(desired|ideal|target|expected)[\s_-]+(?:(?:total|annual|yearly|base|gross|cash|starting|overall)[\s_-]+){1,3}(salary|pay|compensation)\b(?![\s_-]*(range|band))(?![^?.]*\b(range|band)\b[^?.]*\b(min(imum)?|max(imum)?|low(er)?|high(er)?|start|end|beginning|top|bottom)\b)|desired[\s_-]*(salary|pay|compensation)|\b(ideal|target|expected)[\s_-]*(annual[\s_-]*|yearly[\s_-]*|base[\s_-]*)?(salary|pay|compensation)\b|salary[\s_-]*(expectation|requirement)|expected[\s_-]*(salary|pay|compensation)|compensation[\s_-]*expect|^salary$/i },
  // A date to start, split in boxes ("Earliest Available Date Month", Oracle).
  { key: "start_date_month", re: /(start|available|availability)[\s\S]*\bmonth\W*$/i },
  { key: "start_date_day", re: /(start|available|availability)[\s\S]*\bday\W*$/i },
  { key: "start_date_year", re: /(start|available|availability)[\s\S]*\byear\W*$/i },
  { key: "start_date", re: /(earliest|available|desired|possible|preferred)[\s_-]*(start|availab|date)|start[\s_-]*date|date[\s_-]*available|when (can|could|would) you (start|begin)|how soon (can|could|would|will) you (be able to )?(start|begin)\b|availability to start/i },
  { key: "notice_period", re: /notice[\s_-]*period|how much notice|^\W*availability\W*$/i },
  // The form's own date only, as the whole label (spec 056): never "Current
  // Date of Hire", "Date Available" or a birth, start or end date.
  { key: "today_date", re: /^\W*(today['’]?s?[\s_-]*date|current[\s_-]*date|date[\s_-]*signed|signature[\s_-]*date|date)\W*$/i },
  // One combined "location" field (Greenhouse, Lever, Ashby) beats the
  // granular address keys.
  // "What is your location?", "Where do you live?", "Place of residence" (0.55.1).
  { key: "location", re: /^location\b|current location|where are you (currently )?(located|based)|where do you (currently )?live|what(['’]s| is) your (current )?location|(place|city) of residence|city,? state|location \(city\)/i },
  // A third (or later) address line (Dayforce, spec 041): never line 1's copy.
  { key: "address_line3", re: /address[\s_-]*line[\s_-]*[3-9]|\baddress[\s_-]*[3-9]\b/i },
  // "Address (line 2)" (Taleo, spec 044) and "Address 2" are never the street.
  // 091 FR-108: "suite" only as an address part ("Apt / Suite", "Suite number"), never "Google suite of products".
  { key: "address_line2", re: /address[\s_-]*\(?\s*line[\s_-]*2|\baddress[\s_-]*2\b|apartment|\bapt\b|\bunit\b|\bsuite\b(?!\s+of\b)(?=\s*(?:$|[#/,)(:*]|number|no\b|or\b))|(?:apt|apartment|unit|floor)\W*(?:or\W*)?suite/i },
  { key: "address_line1", re: /address[\s_-]*\(?\s*line[\s_-]*1|street[\s_-]*address|^street|^address\b|^address line$|home address/i },
  { key: "city", re: /\bcity\b|\btown\b/i },
  { key: "postal_code", re: /postal|\bzip\b|zip[\s_-]*code|post[\s_-]*code/i },
  { key: "country", re: /\bcountry\b/i },
  { key: "state", re: /\bstate\b|province|\bregion\b/i },
];

/** Profile keys answered Yes/No. */
// Yes/No facts a question may ask the other way round ("Are you UNDER 18?",
// spec 057): `not_<fact>` is the opposite answer (profileValues).
export const FLIPPABLE = ["over_18", "authorized_to_work", "citizen", "based_in_country", "willing_to_relocate"];
export const BOOL_KEYS = new Set([
  "authorized_to_work", "requires_sponsorship", "no_sponsorship_needed", "willing_to_relocate", "over_18",
  "citizen", "citizen_or_resident", "based_in_country", "work_unrestricted", ...FLIPPABLE.map((k) => `not_${k}`),
]);

/** Legal facts: they belong in the profile, never learned from a box (spec
 * 036), and answered only by a choice that surely says them, about the
 * profile's own country (precedence.js gate). Citizenship and where the user
 * lives too (spec 057). */
/**
 * Today's keys the profile keeps EMPTY on purpose (085-E round 2, W7 again):
 * how a name is said, a name's prefix or suffix, a work line, a second
 * number or address. A box read as one of these is never filled from a
 * match, and its wording is never linked to a field: a "Name Pronunciation"
 * wording linked to the full name (laundered by an earlier wrong fill)
 * says nothing true.
 */
export const KEPT_EMPTY = new Set(["name_pronunciation", "name_prefix", "name_suffix", "work_phone", "other_phone", "other_email"]);
export const LEGAL_KEYS = new Set([
  "authorized_to_work", "requires_sponsorship", "no_sponsorship_needed", "not_authorized_to_work",
  "citizen", "not_citizen", "citizen_or_resident", "based_in_country", "not_based_in_country", "work_unrestricted",
]);

/** A question about work authorization or sponsorship, however it's worded
 * (two in one too): never remembered from what was typed (spec 036). */
export const LEGAL_QUESTION = /sponsor|authori[sz]ed to work|work authori[sz]ation|legally (authori[sz]ed|eligible|permitted|able)|eligib\w* (to|for) (work|employment)|right to work/i;

/**
 * The profile key a field asks for, or null.
 * @param {{question: string, hints: {autocomplete?: string, type?: string, name?: string, id?: string}}} field
 */
// Address words are only the field's name when the question is short: "City"
// yes, "Please state your salary expectations" no.

// The email and the phone too (071 A): a long sentence that mentions email
// ("If you were referred, tell us how by email…") isn't the email's box. (A
// box marked type=email / type=tel or autocomplete still is.)
const SHORT_ONLY = new Set([
  "city", "state", "country", "postal_code", "address_line1", "address_line2", "address_line3", "location",
  "school", "degree", "field_of_study", "graduation_year", "email", "email_confirm", "phone",
]);

// The email and the phone (071 A: an email went into a text area): only a
// short one-line box that asks for them — never a text area, an editable box,
// a list or choices, and never a yes/no or consent question that only
// mentions them ("May we contact you by email?", "I consent to receive
// emails"). A box for another address or number than the user's main one
// ("other emails", "Alternate phone", a fax, an emergency line) has its own
// key the profile keeps empty, so it stays empty (like a work line, spec 044).
const CONTACT_KEYS = new Set(["email", "email_confirm", "phone"]);
const CONSENT_WORDS = /\bconsent|\bopt[\s-]?(in|out)\b|\b(un)?subscri|\bpermission\b|\bnewsletters?\b|\bmarketing\b/i;
const OTHER_ONE = /\b(alternate|alternative|alt|other|secondary|second|additional|another|backup|2nd|emergency)\b/i;
const FAX = /\bfax\b/i;
const NUMBERED_TWO = /\b(phone|telephone|tel|mobile|cell|number|e-?mail)\s*(number\s*)?#?\s*2\b/i;
const WORK_LINE = /\b(work|business|office)[\s_-]*(phone|telephone|tel|number)\b/i;

/** The box's own words (its name or id when it has no question), as words. */
function ownWords(field) {
  const q = cleanQuestion(field.question || "");
  if (q) return q;
  return [field.hints?.name, field.hints?.id].filter(Boolean).join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ");
}

/**
 * One phone box (071 A: the same number went into Home, Mobile and Other):
 * with several of the user's phone boxes on a page, the number goes into the
 * main one only — a "primary" one first, then one the page requires over an
 * optional one, then the one for the profile's own kind of phone (a home
 * phone: the Home box; else the first mobile / cell or plain "Phone" box, a
 * Home box last). The others' ids come back (empty with one phone box: it's
 * filled as always). A "confirm phone" box isn't another phone.
 * @param {Array<{id: string, kind: string, question: string, hints?: object}>} fields the user's own boxes (no past job's or reference's)
 * @param {{home?: boolean}} [kind] the profile's phone is a home phone
 * @returns {Set<string>}
 */
export function otherPhoneBoxes(fields, { home = false } = {}) {
  const phones = fields.filter((f) => f.kind === "text" && profileKeyFor(f) === "phone" && !/\b(confirm|re-?enter|re-?type|verify|repeat)\b/i.test(ownWords(f)));
  if (phones.length < 2) return new Set();
  const isMobile = (f) => /\b(mobile|cell(ular)?)\b/i.test(ownWords(f));
  const isHome = (f) => /\bhome\b/i.test(ownWords(f)) && !isMobile(f);
  // A home-only box never gets a mobile number (087 PR 3b, carryVeto.js): for
  // a phone that isn't a home one, any other box is the main one first.
  const homeOnly = (f) => isHome(f) && !/\bor\b|\//i.test(ownWords(f));
  const rank = (f) => [
    !home && homeOnly(f) ? 1 : 0,
    /\b(primary|main|preferred)\b/i.test(ownWords(f)) ? 0 : 1,
    f.hints?.required ? 0 : 1,
    home ? (isHome(f) ? 0 : isMobile(f) ? 2 : 1) : isHome(f) ? 1 : 0,
  ];
  const better = (a, b) => {
    const [x, y] = [rank(a), rank(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
    return false; // a tie: the first on the page
  };
  const main = phones.reduce((best, f) => (better(f, best) ? f : best));
  return new Set(phones.filter((f) => f !== main).map((f) => f.id));
}

/** The email's or the phone's key, or null / another key when this box isn't the user's main one. */
function contactKey(key, field) {
  if (field.kind && field.kind !== "text") return null;
  const words = ownWords(field);
  if (ASKS_YES_NO.test(words) || CONSENT_WORDS.test(words)) return null;
  // What the box is, without its help in brackets ("Email (we never share it
  // with other companies)", "Phone (mobile or other)" are the main ones).
  const own = words.replace(/\([^)]*\)|\[[^\]]*\]/g, " ");
  const other = OTHER_ONE.test(own) || NUMBERED_TWO.test(own);
  if (key === "phone") {
    if (WORK_LINE.test(own)) return "work_phone";
    if (other || FAX.test(own)) return "other_phone";
    return key;
  }
  return other ? "other_email" : key;
}

// A phone EXTENSION box ("Phone Extension", "Ext.", Workday's
// "phone-extension", autocomplete "tel-extension"): never the phone number
// itself (spec 029: Workday got the whole number in its Extension box).
// A name or id ENDING in an ext/extension part ("phoneNumber--extension",
// "phone_ext"), never one that only starts so (ExtJS's "ext-comp-1023").
const EXT_NAME = /(^|[-_.])ext(ension)?$/i;
// "ext" or "extension" as a word in the label…
const EXT_WORD = /\bext\b|\bextension\b/i;
// …unless the number's box says it takes one: "Phone (incl. ext.)",
// "Phone number (with extension)".
const EXT_INCLUDED = /(?:\b(?:incl\.?|includ(?:es|ing)|with|plus|and|or)|[+&])\s*(?:an?\s+|any\s+)?(?:ext|extension)\b/i;
export function isPhoneExtension(field) {
  const h = field.hints || {};
  if (/\btel-extension\b/i.test(h.autocomplete || "")) return true;
  if ([h.name, h.id].some((v) => v && EXT_NAME.test(v))) return true;
  const asks = [field.question, h.placeholder].filter(Boolean).join(" ");
  return EXT_WORD.test(asks) && !EXT_INCLUDED.test(asks);
}

// "Preferred contact method" is one choice; a list of ticks ("Contact
// preferences": marketing opt-ins) is never it (spec 040 review).
const CONTACT_KINDS = new Set(["radio", "select", "buttons", "combobox", "text"]);

// A link's box (spec 053): one you type the link in — never a list of
// choices — and, when worded as a question, one that asks for the link
// ("Can you share your GitHub profile?", "Do you have a LinkedIn profile? If
// so, please share the link"), never one that only mentions the site
// ("Have you built CI/CD pipelines (e.g. GitHub Actions)?").
const LINK_KEYS_ALL = new Set(["linkedin_url", "github_url", "portfolio_url"]);
const NOT_LINK_BOX = new Set(["radio", "select", "buttons", "checkbox", "checkbox_list"]);
const ASKS_YES_NO = /^\W*(have|has|do|does|did|are|is|was|were|can|could|will|would|should|may|shall)\b/i;
const ASKS_LINK = /\b(link|url|profile|share|website|site|page|handle|user ?name|address)\b/i;

// A question that asks for several things, or for examples of work (085-E
// round 3, Hugging Face: "Share 2–3 of your open-source contributions with
// links (GitHub PRs, issues, or ...)" got only the GitHub profile link):
// one profile link never answers it.
const SEVERAL_THINGS = /\b(contributions|pull requests|prs|merge requests|commits)\b|\b(?:a|an|one|your best|a recent)\s+(?:open[- ]source\s+)?(?:pr|pull request|merge request|contribution|commit)\b/i;
const SEVERAL_COUNT = /\b(\d+\s*(?:[-–—]|to|or)\s*\d+|two|three|four|five|several|multiple|a few|some of|any of|list)\b[^.?!]{0,40}\b(contributions?|projects?|prs|pull requests?|issues|examples?|samples?|links|repos|repositories|pieces|items|apps|articles|papers|publications)\b/i;

/** Does this question ask for several things or examples of work, not one profile link? */
export function asksForSeveral(question) {
  const q = String(question || "");
  return SEVERAL_THINGS.test(q) || SEVERAL_COUNT.test(q);
}

/** Is this box no place for a link, whatever site its words name? */
function notLinkBox(field) {
  if (NOT_LINK_BOX.has(field.kind) || (field.kind === "combobox" && field.el?.tagName !== "INPUT")) return true;
  const q = String(field.question || "");
  if (asksForSeveral(q)) return true;
  return ASKS_YES_NO.test(q) && !ASKS_LINK.test(q);
}

export function profileKeyFor(field) {
  const key = profileKeyOf(field);
  if (LINK_KEYS_ALL.has(key) && notLinkBox(field)) return null;
  if (key === "contact_method" && field.kind && !CONTACT_KINDS.has(field.kind)) return null;
  // A list beside the number ("Phone Number" over Oracle's code picker):
  // its country code, never the number itself (spec 044).
  if (key === "phone" && (field.kind === "combobox" || field.kind === "select")) return "phone_country";
  const own = CONTACT_KEYS.has(key) ? contactKey(key, field) : key;
  return /^(phone|work_phone|other_phone)$/.test(own || "") && isPhoneExtension(field) ? null : own;
}

function profileKeyOf(field) {
  // The question as asked: no "4)" in front, no "Note: …" after (spec 057).
  const q = cleanQuestion(field.question || "");
  // Someone else's details (a reference, an emergency contact) aren't yours,
  // and "How did you hear about us (LinkedIn, …)?" isn't your LinkedIn link.
  // (Its own key: the profile's answer, else the one learned for it, spec 044.)
  if (HEARD_ABOUT.test(q)) return "how_heard";
  if (OTHER_PERSON.test(q)) return null;
  // A common question, by its meaning (spec 057: the meaning library, its
  // wordings and their negations): the profile fact that answers it.
  const meaning = q ? readMeaning(q, field.kind, field.options) : null;
  if (meaning?.key) return meaning.key;
  // A look-alike the library knows isn't that fact ("Have you ever renounced
  // your citizenship?", "Any restrictions on your authorization?"): no older
  // word rule may answer it either.
  if (meaning?.stop) return null;
  // 18 or older is the profile's; 21 or older never follows from it.
  const age = questionKind(q, field.kind);
  if (age === "over_18") return "over_18";
  if (age === "over_21" || meaning?.id === "over_21") return null;
  // A bare "Type" under the phone's heading (iCIMS' "Phones"): its kind.
  if (/^\W*(phone\s+)?(type|kind)\W*$/i.test(q) && /\b(phones?|telephones?|mobile)\b/i.test(field.hints?.group || "")) return "phone_type";
  const ac = String(field.hints?.autocomplete || "").toLowerCase();
  for (const token of ac.split(/\s+/)) if (AUTOCOMPLETE[token]) return AUTOCOMPLETE[token];
  if (field.hints?.type === "email") {
    return /(confirm|re-?enter|verify|repeat)/i.test(field.question) ? "email_confirm" : "email";
  }
  if (field.hints?.type === "tel") return "phone";
  const text = [q, field.hints?.name, field.hints?.id].filter(Boolean).join(" ");
  // Sponsorship, from the asking part only (spec 036): undefined when the
  // question isn't about it (work authorization goes on below).
  const sponsor = q ? sponsorshipKey(q) : undefined;
  if (sponsor !== undefined) return sponsor;
  const lives = residenceKey(q);
  if (lives) return lives;
  for (const { key, re, nameOnly } of RULES) {
    if (!((!nameOnly && re.test(q)) || (!q && re.test(text)))) continue;
    // (The email's and the phone's help in brackets doesn't count: "Phone number (include the area code)".)
    const asked = CONTACT_KEYS.has(key) ? q.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim() : q;
    if (SHORT_ONLY.has(key) && asked.length > 45) continue;
    return inPreferredBlock(field, key);
  }
  return labelAtEnd(q, field);
}

/**
 * A short label read after the words of its section's note (085 E: Rippling's
 * "Please provide the information below for your current mailing address" +
 * "Street Address" read as one question): the label's own key, by its last
 * words only — a typed box, never a question asked in a sentence (a "?",
 * "Is your mailing address the same as…").
 */
// Only these whole labels, capitalised as a label is, after a note's last (lower-case) word.
const END_LABELS = [
  [/^Street Address$/, "address_line1"],
  [/^Address Line 1$/i, "address_line1"],
  [/^(Zip|Postal) Code$/, "postal_code"],
];
function labelAtEnd(q, field) {
  if (!q || (field.kind && field.kind !== "text") || /\?/.test(q) || YES_NO_START.test(q) || q.length <= 45) return null;
  const words = q.trim().split(/\s+/);
  for (let n = 2; n <= 3 && n < words.length; n++) {
    if (!/^[a-z]/.test(words[words.length - n - 1])) continue;
    const tail = words.slice(-n).join(" ");
    const hit = END_LABELS.find(([re]) => re.test(tail));
    // A note about somewhere else (an employer, a school, an office): never the user's home.
    if (hit) return NOT_RESIDENCE.test(words.slice(0, -n).join(" ")) ? null : hit[1];
  }
  return null;
}

// "Where do you live?" asked as a whole sentence (053, real Greenhouse
// questions): "Which state or province do you currently live in?", "Please
// indicate your current city, state, and country." — longer than the short
// address labels allow, so said here. Never a yes/no question ("Are you
// currently located within 50 mi of…?") or one about moving or commuting.
const YES_NO_START = /^\W*(are|do|does|will|would|have|has|can|could|is|did)\b/i;
// Nor where someone or something else is (an employer, the job, a school).
const NOT_RESIDENCE = /relocat|commut|\bwithin\b|\bmiles?\b|\bmi\b|willing|hub|office|travel|work (from|in)|authori[sz]|licen[cs]|employer|company|position|role|\bjob\b|school|universit|college|organi[sz]ation/i;
const RESIDE = /\b(live|living|reside|residing|residence|located|based)\b/i;
const RESIDE_STATE = /\b(which|what)\s+(u\.?\s?s\.?\s+)?(state|province|state\s*(or|\/)\s*province)\b/i;
const RESIDE_PLACE = /\bcurrent\s+(city|location)\b|\bcity,?\s*(and\s+|&\s*|\/\s*)?state\b|\b(which|what)\s+city\b/i;
function residenceKey(q) {
  if (!q || YES_NO_START.test(q) || NOT_RESIDENCE.test(q)) return null;
  if (RESIDE_STATE.test(q) && RESIDE.test(q)) return "state";
  if (RESIDE_PLACE.test(q) && (RESIDE.test(q) || /\b(indicate|provide|enter|share|list|tell us)\b/i.test(q))) return /\bcountry\b/i.test(q) ? "location_country" : "location";
  return null;
}

// Workday's "Preferred Name" block labels its boxes plainly "First Name" and
// "Last Name" (spec 020): there they're the preferred name, never the legal
// one. Only the box's OWN group counts (scan.js groupTitle), and only a
// preferred NAME — never "Preferred Qualifications" or "Preferred contact".
const PREFERRED_BLOCK = /preferred\s*name|nick\s*name|name you (go|prefer)|\bgo(es)? by\b/i;
// Workday's own ids for the preferred name's boxes ("name--preferredName--firstName",
// spec 052): the preferred name's even when no heading over them says so.
const PREFERRED_ID = /preferred[\s_-]*name/i;
function inPreferredBlock(field, key) {
  const ids = [field.hints?.id, field.hints?.name].filter(Boolean).join(" ");
  if (!PREFERRED_BLOCK.test(field.hints?.group || "") && !PREFERRED_ID.test(ids)) return key;
  if (key === "first_name" || key === "full_name") return "preferred_name";
  if (key === "last_name") return "preferred_last_name";
  return key;
}

// ---- Values ---------------------------------------------------------------

const US_STATES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky",
  LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont",
  VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

export function stateForms(v) {
  if (!v) return [];
  const s = String(v).trim();
  const code = s.length === 2 ? s.toUpperCase() : Object.keys(US_STATES).find((k) => US_STATES[k].toLowerCase() === s.toLowerCase());
  return code && US_STATES[code] ? [US_STATES[code], code] : [s];
}

// US state codes that are also countries' codes (CA Canada, IN India, DE
// Germany…), and a state name that is also a country's (Georgia): they never
// say a place is in the United States (spec 040 review).
const SHARED_CODES = new Set(["AL", "AR", "AZ", "CA", "CO", "DE", "GA", "ID", "IL", "IN", "KY", "LA", "MA", "MD", "ME", "MN", "MO", "MS", "MT", "NC", "NE", "PA", "SC", "SD", "TN", "VA"]);
const SHARED_NAMES = new Set(["georgia"]);

/** Is this surely a US state ("OR", "Oregon")? Never one that could be a country ("CA", "Georgia"). */
export function isUsState(v) {
  const s = String(v ?? "").trim();
  if (!s) return false;
  if (s.length === 2) return !!US_STATES[s.toUpperCase()] && !SHARED_CODES.has(s.toUpperCase());
  return !SHARED_NAMES.has(s.toLowerCase()) && Object.values(US_STATES).some((n) => n.toLowerCase() === s.toLowerCase());
}

/** Does this say the United States ("USA", "U.S.", "United States of America")? */
export function isUsCountry(v) {
  return /^(us|usa|u\.s\.a?\.?|united states( of america)?|america)$/i.test(String(v ?? "").trim());
}

// The ways a country-code list words the United States (spec 040): Workday's
// "United States of America (+1)", "United States (+1)", "USA +1", "+1 United
// States", a bare "+1". Searched in this order (Workday's prompt tries the
// first few); a list is checked for an exact one before a close one, so
// Canada's "+1" is never taken. The bare "+1" comes last, and counts only
// where one option alone has it (matchOption).
const US_DIAL = [
  "United States of America (+1)",
  "United States of America",
  "United States",
  "United States (+1)",
  "United States +1",
  "USA (+1)",
  "US (+1)",
  "USA +1",
  "+1 United States",
  "+1",
];

// A link box takes only a link, and LinkedIn's only a LinkedIn one (spec 040:
// Dayforce's "LinkedIn Profile" got a saved "LinkedIn").
const LINK = /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i;
const LINK_KEYS = { linkedin_url: /linkedin\./i, github_url: /github\./i, portfolio_url: /./ };

/** Does this answer fit the box's kind (a link box, a link)? */
export function fitsKey(key, value) {
  const want = LINK_KEYS[key];
  if (!want) return true;
  const v = String(value ?? "").trim();
  return LINK.test(v) && want.test(v);
}

export function countryForms(v) {
  if (!v) return [];
  const s = String(v).trim();
  if (/^(us|usa|u\.s\.a?\.?|united states( of america)?|america)$/i.test(s)) {
    return ["United States", "United States of America", "USA", "US"];
  }
  return [s];
}

const yn = (v) => (v === true ? "Yes" : v === false ? "No" : null);

/** The ways forms word a degree ("Associate of Science" → "Associate's Degree"…). */
export function degreeForms(degree) {
  const d = String(degree || "").trim();
  if (!d) return [];
  const forms = [d];
  const add = (...xs) => forms.push(...xs);
  // The level words only where they name a degree ("Associate of…",
  // "Master's", "Associate Degree"): never "Associate Engineer" or "Master
  // Electrician" (spec 050).
  const named = (w) => new RegExp(`\\b${w}(s|'s|’s)?\\b(?=\\s*(of\\b|degree\\b|$|[,(]))`, "i").test(d) || new RegExp(`\\b${w}(s|'s|’s)\\b`, "i").test(d);
  if (named("associate") || /^\s*a\.?\s?[as]\.?\b/i.test(d) || /\baas\b/i.test(d)) add("Associate's Degree", "Associate Degree", "Associates", "Associate");
  else if (named("bachelor") || /\bb\.?\s?[as]\.?\b|\bbs\b|\bba\b|\bbsc\b/i.test(d)) add("Bachelor's Degree", "Bachelor Degree", "Bachelors", "Bachelor");
  else if (named("master") || /\bm\.?\s?[as]\.?\b|\bmba\b|\bmsc\b/i.test(d)) add("Master's Degree", "Master Degree", "Masters", "Master");
  else if (/\bdoctor(ate|al)\b|\bdoctor of\b|ph\.?\s?d/i.test(d)) add("Doctorate", "Doctoral Degree", "PhD");
  // GED only when the résumé says GED: a diploma is never a GED (spec 050).
  else if (/\bged\b/i.test(d)) add("GED", "High School Diploma", "High School");
  else if (/\bhigh school\b|^\s*secondary\b|\bdiploma\b/i.test(d) && !/post-?\s?secondary/i.test(d)) add("High School Diploma", "High School");
  else if (/certificat/i.test(d) && !/post-?\s?secondary/i.test(d)) add("Certificate", "Certification");
  return forms;
}

/**
 * Every profile key's answer(s): the first is what's typed into a text box;
 * the rest are other ways a dropdown may word it ("OR" / "Oregon").
 * @returns {Record<string, string[]>}
 */
/**
 * Other ways a form may word a value of this kind ("Washington" → "WA"), so a
 * dropdown still finds it — from the value itself, never another value.
 */
export function valueForms(key, value) {
  const v = String(value ?? "").trim();
  if (!v) return [];
  const forms = key === "state" ? stateForms(v) : key === "country" ? countryForms(v) : key === "degree" ? degreeForms(v) : [v];
  return [v, ...forms.filter((f) => f !== v)];
}

/** Based in the profile's country: the user's answer, else their address's country says so. */
function basedIn(p) {
  if (p.based_in_country === true || p.based_in_country === false) return p.based_in_country;
  return String(p.country || "").trim() ? true : null;
}

/**
 * How a code picker words the profile's phone country (087 T502): a US
 * profile as before (US_DIAL); any other the profile's own code, from its
 * phone country, its number's "+44", else its home country ("Pick your
 * phone's country code first" only when none can be told).
 */
function phoneCountry(p) {
  if (p.phone_country) {
    if (/^us$/i.test(p.phone_country)) return US_DIAL;
    const code = dialOf(p.phone_country);
    return code && code !== "1" ? [...dialForms(code, countryIso(p.phone_country)), String(p.phone_country)] : [p.phone_country];
  }
  // A number written with another country's "+code" says its own country,
  // whatever the home country: its code when known, else none (never the US one).
  const phone = String(p.phone || "").trim();
  if (phone.startsWith("+") && !phone.replace(/\D/g, "").startsWith("1")) {
    const own = numberDial(phone);
    return own ? dialForms(own, countryIso(p.country)) : [];
  }
  if (usPhone(p)) return US_DIAL;
  const code = phone ? profileDial(p) : "";
  return code ? dialForms(code, countryIso(p.country)) : [];
}

/** A US phone: the profile's country is the United States, or none is set
 * and the number doesn't start with another country's code ("+44 …"). */
function usPhone(p) {
  const phone = String(p.phone || "").trim();
  if (!phone) return false;
  if (p.country) return /^(us|usa|u\.s\.|united states)/i.test(p.country);
  return !phone.startsWith("+") || phone.startsWith("+1");
}

// ---- Sensitive answers (spec 044) -------------------------------------------
// Self-identification and text-message consent stay the user's ("Only you
// answer this") unless the user turned one on in Autofill memory, with an
// ordered list of choices: the first the site offers is picked.

export const SENSITIVE_KINDS = ["gender", "hispanic", "race", "veteran", "disability", "sms_consent"];

/** Which sensitive question this is (its words, its heading), or "". */
export function sensitiveKind(field) {
  const own = String(field?.question || "");
  const around = [own, field?.hints?.group, field?.hints?.section].filter(Boolean).join(" ");
  const test = (re) => re.test(own) || (!/\w{3}/.test(own.replace(/please|select|choose|one|an option/gi, "")) && re.test(around));
  if (/sexual orientation|lgbtq?|transgender|pronoun|date of birth|birth ?date|\bdob\b|marital|religio|pregnan/i.test(own)) return "";
  if (test(/hispanic|latin[ox]/i)) return "hispanic";
  if (test(/\bgender\b|\bsex\b/i)) return "gender";
  if (test(/\brace\b|racial|ethnic/i)) return "race";
  if (test(/veteran|military|armed forces/i)) return "veteran";
  if (test(/disab(?:led|ilit)|handicap/i)) return "disability";
  if (/\b(text|sms)\b[\s\S]*\b(messages?|me|updates|alerts|notifications)\b|\breceive (text|sms)\b/i.test(own)) return "sms_consent";
  return "";
}

/** A choice that declines to answer ("Decline to self-identify", "I don't wish to answer"). */
// (Workday's "Not Declared" / "I do not wish to self-identify", spec 052.)
export const DECLINE = /\bdecline\b|\b(do not|don['’]?t) wish\b|\bprefer not\b|\bchoose not\b|\bnot (to )?(disclose|answer|say|self[- ]?identify)\b|\bwish not\b|\brather not\b|\bnot declared\b|\bundeclared\b|\b(do not|don['’]?t) want to (answer|say|disclose|self[- ]?identify)\b/i;

/** Ways a site words "I'd rather not say", for a list whose choices aren't known yet. */
export const DECLINE_FORMS = ["Decline to answer", "Decline to self-identify", "I don't wish to answer", "I do not wish to answer", "I do not wish to self-identify", "Prefer not to say", "I prefer not to answer", "Not Declared"];

/** A profile key whose value is only a stand-in (the legal first name for a
 * preferred one): a learned answer for it is better (spec 044). */
function fallbackKeys(p) {
  const soft = new Set(["phone_type", "contact_method"]);
  // Where they live, read from the address only: an answer they gave is better.
  if (p.based_in_country == null) soft.add("based_in_country").add("not_based_in_country");
  if (!p.preferred_name) soft.add("preferred_name");
  if (!p.preferred_last_name) soft.add("preferred_last_name");
  if (!p.phone_country) soft.add("phone_country");
  return soft;
}

// A unit at the end of a street line: "Unit 4", "Apt. 2B", "Suite 300",
// "Ste 5", "#12" (spec 052). Its word is kept as the user wrote it.
// The unit itself has a digit ("4", "2B", "300") or is one letter ("Bldg C").
const UNIT_AT_END = /[\s,]+((?:unit|apt\.?|apartment|suite|ste\.?|bldg\.?|building|floor|fl\.?|room|rm\.?|lot|space)\s*#?\s*(?:[\w-]*\d[\w-]*|[a-z])|#\s*[\w-]+)\s*$/i;

/**
 * The profile's address as each kind of box takes it (spec 052): the street
 * line exactly as written (`full`, with line 2 after it, for a page with no
 * line 2 box); the street without its unit (`street`, for a page that has
 * one); the unit on its own (`unit`: line 2, else a unit ending line 1).
 * Never re-cased, never a unit word dropped.
 * @returns {{street: string, unit: string, full: string}}
 */
export function addressParts(line1, line2) {
  const l1 = String(line1 ?? "").trim().replace(/\s+/g, " ");
  const l2 = String(line2 ?? "").trim().replace(/\s+/g, " ");
  if (l2) return { street: l1, unit: l2, full: l1 ? `${l1}, ${l2}` : "" };
  const m = UNIT_AT_END.exec(l1);
  const street = m ? l1.slice(0, m.index).replace(/[\s,]+$/, "") : l1;
  if (!m || !street) return { street: l1, unit: "", full: l1 };
  return { street, unit: m[1].trim(), full: l1 };
}

/**
 * A LinkedIn profile link the way LinkedIn writes it (spec 052: a site
 * refused "linkedin.com/in/…"): https://www.linkedin.com/in/<name>. Anything
 * that isn't a LinkedIn link is left as it is.
 */
export function linkedinUrl(raw) {
  const s = String(raw ?? "").trim();
  const m = /^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.)?linkedin\.com(\/[^?#\s]*)?([?#]\S*)?$/i.exec(s);
  if (!m) return s;
  const path = (m[1] || "").replace(/\/+$/, "");
  return `https://www.linkedin.com${path}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Today on the user's own clock: ["MM/DD/YYYY", "YYYY-MM-DD"] (never toISOString's UTC day). */
export function localDay(date = new Date()) {
  const y = String(date.getFullYear());
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return [`${mo}/${d}/${y}`, `${y}-${mo}-${d}`];
}

/**
 * A day ("MM/DD/YYYY" or "YYYY-MM-DD") in the layout a box asks for (085 E
 * W3): a date box (type=date) takes "YYYY-MM-DD"; a box whose label,
 * placeholder or help shows a layout ("DD/MM/YYYY", "yyyy-mm-dd") takes that
 * one; anything else takes the US "MM/DD/YYYY". Null for a value that isn't a day.
 */
export function dateForBox(field, value) {
  const s = String(value ?? "").trim();
  let m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  const parts = m ? { mo: m[1], d: m[2], y: m[3] } : (m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)) ? { y: m[1], mo: m[2], d: m[3] } : null;
  if (!parts) return null;
  const { y, mo, d } = parts;
  if (field?.hints?.type === "date") return `${y}-${mo}-${d}`;
  const shown = [field?.question, field?.hints?.placeholder, field?.hints?.help].filter(Boolean).join(" ");
  const fmt = /\b(yyyy|mm|dd)\s*([/.-])\s*(mm|dd|yyyy)\s*\2\s*(yyyy|mm|dd)\b/i.exec(shown);
  if (fmt) {
    const order = [fmt[1], fmt[3], fmt[4]].map((x) => x.toLowerCase());
    if (new Set(order).size === 3) return order.map((x) => (x === "yyyy" ? y : x === "mm" ? mo : d)).join(fmt[2]);
  }
  return `${mo}/${d}/${y}`;
}

/** A start date as boxes take it: "12/15/2026" (and the ISO date), its parts. */
function startDate(raw) {
  const s = String(raw ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return { text: s ? [s] : [], month: [], day: [], year: [] };
  const [, y, mo, d] = m;
  const name = MONTHS[Number(mo) - 1] || "";
  return {
    text: [`${mo}/${d}/${y}`, s],
    month: [mo, String(Number(mo)), name, name.slice(0, 3)].filter(Boolean),
    day: [d, String(Number(d))],
    year: [y],
  };
}

export function profileValues(profile, email, today = new Date(), history = null) {
  const p = profile || {};
  const edu = history?.education?.[0] || {};
  const job = history?.work?.[0] || {};
  const list = (...vals) => vals.filter((x) => x != null && String(x).trim() !== "").map(String);
  const city = p.city || "";
  const stateFull = stateForms(p.state)[0] || "";
  // The application email (spec 044): the profile's, else the account's.
  const mail = String(p.email || "").trim() || email;
  const start = startDate(p.start_date);
  const addr = addressParts(p.address_line1, p.address_line2);
  const sensitive = {};
  for (const kind of SENSITIVE_KINDS) {
    const s = p.sensitive_answers?.[kind];
    sensitive[`sensitive_${kind}`] = s?.on ? list(...(s.choices || [])).slice(0, 5) : [];
  }
  const out = {
    first_name: list(p.first_name),
    // One name rule (spec 044): each name to its own box; the preferred name
    // is the legal first name only when the profile has none.
    preferred_name: list(p.preferred_name || p.first_name),
    preferred_last_name: list(p.preferred_last_name || p.last_name),
    last_name: list(p.last_name),
    middle_name: list(p.middle_name),
    name_prefix: [],
    name_suffix: [],
    // How the name is said: the profile keeps none (085 E W7).
    name_pronunciation: [],
    full_name: list([p.first_name, p.last_name].filter(Boolean).join(" ")),
    email: list(mail),
    email_confirm: list(mail),
    phone: list(p.phone),
    // Nobody's work line: the profile has none.
    work_phone: [],
    // A second number or address (071 A): the profile keeps only the main one.
    other_phone: [],
    other_email: [],
    // The profile's phone type (spec 056): mobile unless it says home or work.
    phone_type: p.phone ? PHONE_TYPE_WORDS[String(p.phone_type || "").toLowerCase()] || PHONE_TYPE_WORDS.mobile : [],
    phone_country: list(...phoneCountry(p)),
    how_heard: list(p.how_heard),
    over_18: list(yn(p.over_18)),
    start_date: list(...start.text, ...(start.text.length ? [] : [p.notice_period])),
    start_date_month: start.month,
    start_date_day: start.day,
    start_date_year: start.year,
    // A yearly salary (the profile keeps it per year): "per year" beside it.
    salary_period: list(...(p.desired_salary ? ["Yearly", "Year", "Yr.", "Annually", "Annual", "Per year", "Salary"] : [])),
    ...sensitive,
    contact_method: list(email ? "Email" : null, email ? "E-mail" : null),
    // The street line exactly as the profile has it (spec 052); on a page
    // resolve.js picks `address_street` (it has a line 2 box, which takes
    // the unit) or `address_full` (it has none: the unit stays on this line).
    address_line1: list(p.address_line1),
    address_line2: list(addr.unit),
    address_street: list(addr.street),
    address_full: list(addr.full),
    // The profile has two address lines: a third stays empty.
    address_line3: [],
    city: list(city),
    state: stateForms(p.state),
    postal_code: list(p.postal_code),
    country: countryForms(p.country),
    location: list(
      [city, p.state].filter(Boolean).join(", "),
      [city, stateFull].filter(Boolean).join(", "),
      city,
    ),
    // "Your current city, state, and country" (053): the place with its country.
    location_country: list([city, p.state, p.country].filter(Boolean).join(", ")),
    linkedin_url: list(linkedinUrl(p.linkedin_url)).filter((v) => fitsKey("linkedin_url", v)),
    github_url: list(p.github_url).filter((v) => fitsKey("github_url", v)),
    portfolio_url: list(p.portfolio_url).filter((v) => fitsKey("portfolio_url", v)),
    authorized_to_work: list(yn(p.authorized_to_work)),
    // A citizen of the profile's country; where the user lives (spec 057).
    // With no answer saved, the profile's own address says where they live.
    citizen: list(yn(p.citizen)),
    based_in_country: list(yn(basedIn(p))),
    // "A citizen OR a permanent resident…?": Yes for a citizen; anyone else's to answer.
    citizen_or_resident: list(p.citizen === true ? "Yes" : null),
    // "…for any employer without restriction?" (spec 057 review): authorized
    // and needing no sponsorship is Yes; not authorized, or needing it, is No.
    work_unrestricted: list(yn(p.authorized_to_work === false || p.requires_sponsorship === true ? false : p.authorized_to_work === true && p.requires_sponsorship === false ? true : null)),
    citizenship_country: p.citizen === true ? countryForms(p.country) : [],
    requires_sponsorship: list(yn(p.requires_sponsorship)),
    // "Able to work without sponsorship?": the other way round (spec 036).
    no_sponsorship_needed: list(yn(p.requires_sponsorship == null ? null : !p.requires_sponsorship)),
    willing_to_relocate: list(yn(p.willing_to_relocate)),
    desired_salary: list(p.desired_salary),
    notice_period: list(p.notice_period),
    // The user's own day (never the UTC one), as US forms take it first
    // (085 E W3); resolve.js puts it in the box's own layout (dateForBox).
    today_date: list(...localDay(today)),
    // The chosen résumé's skills, as a comma list (spec 020).
    skills: list((history?.skills || []).slice(0, 30).join(", ")),
    school: list(edu.school),
    degree: degreeForms(edu.degree),
    field_of_study: list(edu.field_of_study),
    graduation_year: list(edu.end_year),
    // Only while that job is the current one.
    current_company: list(job.current ? job.company : null),
    current_title: list(job.current ? job.title : null),
  };
  // Each yes/no fact asked the other way round: the opposite answer.
  for (const k of FLIPPABLE) {
    const v = (out[k] || [])[0];
    out[`not_${k}`] = v === "Yes" ? ["No"] : v === "No" ? ["Yes"] : [];
  }
  Object.defineProperty(out, "fallback", { value: fallbackKeys(p), enumerable: false });
  return out;
}
