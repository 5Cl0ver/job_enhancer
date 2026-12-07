// The meaning library (spec 057): what a common application question ASKS,
// however a site words it. PURE (no DOM): unit-tested in
// test/meanings-057.spec.js and scored by `npm run score` over the question
// banks (test/questions).
//
// Data, not code: each meaning lists the ways it's asked (`ask`) and the ways
// it's asked the other way round (`flip`: "Are you UNDER 18?"), read from the
// question's asking part only (classify/question.js cleanQuestion, then
// sponsorship.js askingPart: no number, no "Note:", no brackets, no help).
//
//   fact     the profile fact that answers it (profileKeys.js profileValues);
//            a flipped wording answers with `not_<fact>` (the opposite).
//   oneWay   "yes": only a Yes follows from the fact ("a citizen OR permanent
//            resident?" is Yes for a citizen; for anyone else, the user's).
//   country  the question must name a country (the gate checks it's the
//            profile's: precedence.js otherCountry).
//   choice   only a box with choices (never a text box with these words).
//   unless   words that make it some other question.
//   user     no profile fact: the user's to answer (kept by meaning so the
//            panel can say what it is, and learning can key on it).
//
// Order matters only where two meanings share words: the first match wins.
// Sponsorship is read by sponsorship.js (its own careful parser, spec 036)
// and how-heard by kinds.js HEARD_ABOUT; both are listed here for the panel.
import { askingPart, sponsorshipKey } from "./sponsorship.js";
import { cleanQuestion } from "./question.js";
import { HEARD_ABOUT } from "./kinds.js";
import { countriesIn } from "./choiceSafety.js";

const CHOICE_BOXES = new Set(["radio", "select", "combobox", "buttons", "checkbox"]);

// A yes/no ask, or a short label ("U.S. Citizen?", "Citizenship status").
const YES_NO_ASK = /^\W*(are|do|does|did|have|has|had|is|was|were|will|would|can|could|may|i)\b/i;

const COUNTRY_WORD = "(?:the\\s+)?(?:u\\.?\\s?s\\.?(?:a\\.?)?|united states(?: of america)?|america|canada|united kingdom|uk|u\\.k\\.|india|germany|france|ireland|australia|mexico|[A-Z][a-z]+)";

/** @typedef {{id: string, fact?: string, ask: RegExp[], flip?: RegExp[], unless?: RegExp, oneWay?: "yes", country?: boolean, choice?: boolean, user?: boolean, yesNo?: boolean}} Meaning */

/** @type {Meaning[]} */
export const LIBRARY = [
  // ---- age -------------------------------------------------------------------
  {
    id: "over_18",
    fact: "over_18",
    ask: [
      /\b(18|eighteen)\s*(\+|years?)?\s*(of age|old|of age or older)?\s*(or|and|&)\s*(older|over|above|up)\b/i,
      /\bat least (18|eighteen)\b/i,
      /\bolder than (18|eighteen)\b/i,
      /\bover (the age of )?(18|eighteen)\b/i,
      /\bage of (18|eighteen)\b(?!\s*(or|and)\s*(under|younger|less))/i,
      /\b(legal|minimum|lawful) (working |employment )?age\b/i,
      /\b(18|eighteen)\+/i,
      /\bminimum age (requirement|of 18)\b/i,
    ],
    flip: [/\b(under|younger than|less than|below) (the age of )?(18|eighteen)\b/i, /\bnot (yet )?(18|eighteen)\b/i, /\b(are|is) (you |the applicant )?a minor\b/i],
    unless: /\b(21|twenty[\s-]?one)\b/i,
  },
  // 21 or older never follows from 18 or older.
  { id: "over_21", user: true, ask: [/\b(21|twenty[\s-]?one)\s*(years)?\s*(of age|old)?\s*(or|and)\s*(older|over|above)|at least (21|twenty[\s-]?one)\b|over (the age of )?(21|twenty[\s-]?one)\b|age of (21|twenty[\s-]?one)\b/i] },

  // ---- where the user may work -----------------------------------------------
  // Visa sponsorship, first: "employer support to obtain authorization to
  // work" is sponsorship, never authorization. sponsorship.js decides the key
  // (and which way round).
  { id: "needs_sponsorship", via: "sponsorship", ask: [] },
  // A list of statuses ("U.S. Citizen", "Permanent Resident", "Visa holder").
  {
    id: "work_auth_status",
    // Answered by resolve.js statusAnswer (statusPick below), not a value.
    fact: "work_auth_status",
    choice: true,
    ask: [
      /\b(work|employment) (authori[sz]ation|eligibility) (status|type)\b/i,
      /\b(citizenship|immigration|residency|residence|legal|work) status\b/i,
      /\bdescribes? your (current )?(right to work|work authori[sz]ation|citizenship|immigration|legal|employment eligibility)\b/i,
      /\b(which|what) (best )?(describes|applies to) (your )?(right|eligibility|authori[sz]ation)\b/i,
    ],
  },
  // "Country of citizenship": the profile's country, for a citizen.
  {
    id: "citizenship_country",
    fact: "citizenship_country",
    ask: [/\bcountry of (citizenship|nationality)\b|^\W*(citizenship|nationality)( country)?\W*$|\b(which|what) country (are you a citizen|do you hold citizenship)\b/i],
    unless: /\bdual\b|\bother\b|\badditional\b|\b(all|list)\b/i,
  },
  // Export control: a citizen OR a permanent resident / national / refugee…
  {
    id: "citizen_or_resident",
    fact: "citizen_or_resident",
    oneWay: "yes",
    country: true,
    ask: [
      /\bcitizen(ship)?\b[^?]{0,80}\bor\b[^?]{0,80}\b(permanent resident|green card|national|refugee|asylee|asylum|protected (individual|person))\b/i,
      /\b(permanent resident|green card holder)\b[^?]{0,40}\bor\b[^?]{0,20}\bcitizen(ship)?\b/i,
      /\b(u\.?\s?s\.?|united states) person\b/i,
    ],
  },
  {
    id: "citizen",
    fact: "citizen",
    country: true,
    yesNo: true,
    ask: [/\bcitizen\b/i, /\bcitizenship\b/i],
    flip: [/\bnon[- ]?(u\.?\s?s\.?\s+|[a-z]+\s+)?citizen\b/i, /\bnot an? (u\.?\s?s\.?\s+|[a-z]+\s+)?citizen\b/i],
    // Never "a citizen of a country under sanctions" or "of any other country".
    unless: /\b(permanent resident|green card|refugee|asylee|national\b|dual|other|another|additional|which country|what country|country of|status|(a|any) country|sanction\w*|embargo\w*)\b/i,
  },
  {
    id: "based_in_country",
    fact: "based_in_country",
    country: true,
    yesNo: true,
    // Asked of the user straight out ("Do you live in…?", "Is your primary
    // residence in…?"), never "Do you have experience living in…?".
    ask: [
      new RegExp(`^\\W*(are|do|is|were)\\s+you\\s+(currently\\s+|presently\\s+|now\\s+|still\\s+)?(a\\s+(current\\s+)?resident\\s+of|(based|located|living|residing|reside|live)\\s+(in|within|inside))\\s+${COUNTRY_WORD}`, "i"),
      new RegExp(`^\\W*is\\s+your\\s+(primary\\s+|current\\s+|permanent\\s+)?(residence|home)\\s+(located\\s+)?in\\s+${COUNTRY_WORD}`, "i"),
      new RegExp(`^\\W*(currently\\s+)?(based|located|living|residing)\\s+in\\s+${COUNTRY_WORD}\\W*$`, "i"),
    ],
    flip: [new RegExp(`^\\W*(are|do|is)\\s+you\\s+(currently\\s+|presently\\s+|now\\s+)?(based|located|living|residing|reside|live)\\s+outside(\\s+of)?\\s+${COUNTRY_WORD}`, "i")],
    unless: /\bpermanent resident\b|\brelocat|\bcommut|\bwithin \d|\bmiles?\b|\bkm\b|\b(state|city|county|province|area|region|metro|time ?zone|office|hub)\b|\bwork (from|in)\b|\bwilling\b|\btravel\b|\bvisa\b|\bauthori[sz]|\bexperience\b/i,
  },
  {
    id: "work_authorized",
    fact: "authorized_to_work",
    ask: [
      /\bauthori[sz](ed|ation)\b[^?]{0,40}\b(to )?(work|be employed|employment)\b/i,
      /\b(work|employment) authori[sz]ation\b/i,
      /\blegally (authori[sz]ed|eligible|permitted|allowed|able|entitled|work)\b/i,
      /\blawfully (authori[sz]ed|eligible|permitted|work|employ|able)\w*/i,
      /\beligib(le|ility)\b[^?]{0,30}\b(to )?(work|be employed|employment)\b/i,
      /\bright to work\b/i,
      /\b(permitted|allowed|entitled) to (legally |lawfully )?work\b/i,
      /\b(can|could|may) you (legally|lawfully) work\b/i,
      /\b(have|hold) (the )?(legal )?(permission|right) to work\b/i,
    ],
    flip: [/\b(not|un)\s*(legally\s+)?(authori[sz]ed|eligible|permitted|allowed)\b[^?]{0,30}\bwork\b/i],
    unless: /\bsponsor|\bvisa\b|\bstatus\b|\bbackground\b|\bdrug\b|\bcredit\b/i,
  },
  { id: "willing_relocate", fact: "willing_to_relocate", ask: [/\brelocat/i], flip: [/\b(unwilling|not willing|unable|not able) to relocate\b/i], unless: /\bassistance\b|\bpackage\b|\bbenefit|\breimburse|\bexpenses?\b|\bbonus\b/i },

  // ---- where the job was found ------------------------------------------------
  { id: "how_heard", via: "heard", ask: [HEARD_ABOUT] },

  // ---- the user's own (no profile fact): classified, never answered ------------
  { id: "background_check", user: true, ask: [/background (check|screen(ing)?|investigation)/i] },
  { id: "drug_test", user: true, ask: [/drug (test|screen)/i] },
  { id: "drivers_license", user: true, ask: [/driver'?s?\s*licen[cs]e/i] },
  { id: "security_clearance", user: true, ask: [/security clearance|\bclearance\b[^?]{0,20}\b(level|active|hold|eligible)|\b(secret|top secret|ts\/sci)\b/i] },
  { id: "relatives_here", user: true, ask: [/\b(relatives?|family( members?)?|related to|spouse|in-laws?|household member)\b[^?]{0,120}\b(work|works|working|employ\w*|here|company)\b/i] },
  { id: "conflict_of_interest", user: true, ask: [/conflicts? of interest|\boutside (business|employment|activit)|\bsecondary (employment|business)|\bboard of directors\b/i] },
  { id: "government_employee", user: true, ask: [/\b(government|federal|state|local|public) (employee|official|officer|agency)\b|\bpolitically exposed\b|\bdepartment of defen[cs]e\b|\bdod\b/i] },
  { id: "non_compete", user: true, ask: [/non[- ]?compet|non[- ]?solicit|restrictive covenant|\bagreements?\b[^?]{0,40}\b(prevent|restrict|limit)/i] },
  { id: "criminal_record", user: true, ask: [/\bconvict(ed|ion)|\bfelony\b|\bmisdemeanor\b|\bcriminal (record|history|offen[cs]e)\b/i] },
  { id: "applied_before", user: true, ask: [/\b(previously|ever|already|before|in the past)\b[^?]{0,60}\b(applied|interviewed)\b|\b(applied|interviewed)\b[^?]{0,60}\b(before|previously|in the past)\b/i] },
  { id: "referred_by_employee", user: true, ask: [/\b(were|was|are) you referred\b|\breferr(al|ed) by\b|\bemployee referral\b|\bwho referred you\b/i] },
  { id: "willing_travel", user: true, ask: [/\b(willing|able|available|open) to travel\b|\btravel (requirement|up to|\d+\s*%)|\b\d+\s*% travel\b/i] },
  { id: "shift_work", user: true, ask: [/\b(night|evening|overnight|rotating|weekend|graveyard|on-?call|split) (shifts?|work|hours)\b|\bwork (weekends|nights|holidays|overtime|on-?call)\b|\bovertime\b|\b(shifts?|schedule) (available|availability|preference)\b/i] },
  { id: "on_site", user: true, ask: [/\b(on-?site|in[- ]office|in[- ]person|hybrid|commut(e|able|ing))\b/i] },
  { id: "remote_preference", user: true, ask: [/\bremote\b|\bwork from home\b|\bwfh\b/i] },
  { id: "lift_weight", user: true, ask: [/\blift\b[^?]{0,30}\b(\d+|fifty|twenty|thirty|forty)\s*(lbs?|pounds|kg)\b|\b(\d+)\s*(lbs?|pounds|kg)\b[^?]{0,20}\blift/i] },
  { id: "physical_requirements", user: true, ask: [/\bessential functions\b|\bphysical (requirements|demands)\b|\bwith or without (reasonable )?accommodation\b/i] },
  { id: "years_experience", user: true, ask: [/\byears of (relevant |professional |total |work |industry )?experience\b|\bhow many years\b/i] },
  { id: "education_level", user: true, ask: [/highest (level of )?(education|schooling)|education(al)? level|level of education|highest degree/i] },
  { id: "degree_completed", user: true, ask: [/\b(bachelor'?s?|master'?s?|associate'?s?|doctoral|phd|high school)\b[^?]{0,40}\b(degree|diploma|equivalent)\b/i] },
  { id: "certification", user: true, ask: [/\bcertifi(ed|cation|cate)\b|\blicensed\b|\bcomptia\b|\bccna\b|\bpmp\b|\bcissp\b/i] },
  { id: "languages", user: true, ask: [/what languages?|languages? (do you|you) (speak|know)|languages? spoken|which languages?|\bfluent\b|\bbilingual\b|\bproficien(t|cy) in (english|spanish|french|german|mandarin)/i] },
  { id: "start_date", user: true, ask: [/\b(earliest|available|desired|possible) (start|availab)|start date|when (can|could|would) you (start|begin)|\bnotice period\b/i] },
  { id: "salary", user: true, ask: [/\b(salary|compensation|pay|wage|rate)\b[^?]{0,20}\b(expect|desire|require|range|current)|\b(desired|expected|current|minimum) (salary|pay|compensation|rate)\b/i] },
  { id: "employment_type", user: true, ask: [/\b(full[- ]time|part[- ]time|contract|temporary|seasonal|internship)\b[^?]{0,30}\b(position|role|work|employment|interested|seeking|available)\b/i] },
  { id: "worked_here_before", via: "former", user: true, ask: [/\b(previously|formerly|ever|before|in the past|prior)\b[^?]*\b(employed|worked|contractor|contracted|intern(ed)?)\b|\bcurrent or former\b|\bformer (employee|contractor|intern)\b/i] },
  { id: "pronouns", user: true, ask: [/\bpronouns?\b/i] },
  { id: "eeo", user: true, ask: [/\bgender\b|\bsex\b|\brace\b|\bethnic|\bhispanic|\blatin[ox]\b|\bveteran\b|\bdisab(led|ility)\b|\bsexual orientation\b|\btransgender\b/i] },
  { id: "agreement", user: true, ask: [/\bi (agree|accept|acknowledge|certify|attest|consent)\b|\bterms (and|&) conditions\b|\bprivacy (policy|notice)\b|\bsignature\b/i] },
  { id: "sms_consent", user: true, ask: [/\b(text|sms)\b[^?]{0,40}\b(messages?|updates|alerts|notifications|communications?)\b/i] },
];

const BY_ID = new Map(LIBRARY.map((m) => [m.id, m]));

/** A meaning by its id (or undefined). */
export const meaningById = (id) => BY_ID.get(id);

/**
 * What a question means: the library's first meaning whose wording it
 * matches, read from its asking part. `key`: the profile key that answers it
 * (`not_<fact>` for a flipped wording), absent for the user's own.
 * @param {string} question
 * @param {string} [kind] the box's kind ("select", "checkbox"…)
 * @param {Array<{label: string}>|null} [options] its choices, when known
 * @returns {{id: string, key?: string, flip?: boolean, oneWay?: "yes", user?: boolean, source: "library", confidence: number} | null}
 */
export function readMeaning(question, kind = "", options = null) {
  const clean = cleanQuestion(question);
  if (!clean) return null;
  const ask = askingPart(clean) || clean;
  for (const m of LIBRARY) {
    if (m.via === "sponsorship") {
      const key = sponsorshipKey(clean);
      if (key === undefined) continue;
      return key ? { id: m.id, key, flip: key === "no_sponsorship_needed", source: "library", confidence: 0.95 } : { id: m.id, user: true, source: "library", confidence: 0.5 };
    }
    if (m.choice && kind && !CHOICE_BOXES.has(kind)) continue;
    // A status question whose choices aren't statuses (a plain Yes / No): another meaning.
    if (m.id === "work_auth_status" && options?.length && !isStatusList(options)) continue;
    if (m.unless?.test(ask)) continue;
    const flipped = (m.flip || []).some((re) => re.test(ask));
    if (!flipped && !m.ask.some((re) => re.test(ask))) continue;
    if (m.yesNo && !(YES_NO_ASK.test(ask) || ask.length <= 40)) continue;
    if (m.country && !countriesIn(ask).length) continue;
    if (m.user || !m.fact) return { id: m.id, user: true, source: "library", confidence: 0.9 };
    // A flipped one-way question ("not a citizen or resident?"): the user's.
    if (flipped && m.oneWay) return { id: m.id, user: true, source: "library", confidence: 0.6 };
    return { id: m.id, key: flipped ? `not_${m.fact}` : m.fact, ...(flipped ? { flip: true } : {}), ...(m.oneWay ? { oneWay: m.oneWay } : {}), source: "library", confidence: flipped ? 0.85 : 0.95 };
  }
  return null;
}

// ---- Picking a choice by meaning -------------------------------------------

const NOT_CITIZEN = /\bnon[- ]?(u\.?\s?s\.?\s+)?citizen\b|\bnot an? (u\.?\s?s\.?\s+)?citizen\b|\bother than\b/i;

/**
 * The one work-authorization status that says the profile's (spec 057): a
 * citizen's "U.S. Citizen" / "Citizen or National" — never "Non-citizen", a
 * citizen of another country, or one of several. Anyone else: -1 (the user's
 * to pick: a permanent resident, a visa holder…).
 * @param {Record<string, string[]>} values the profile's values
 * @param {Array<{label: string}>} options
 */
export function statusPick(values, options) {
  if (String((values?.citizen || [])[0] || "").toLowerCase() !== "yes") return -1;
  const mine = countriesIn((values?.country || [])[0] || "")[0] || "";
  const hits = (options || [])
    .map((o, i) => ({ i, l: String(o?.label ?? "") }))
    .filter(({ l }) => /\bcitizen(ship)?\b/i.test(l) && !NOT_CITIZEN.test(l))
    .filter(({ l }) => {
      const named = countriesIn(l);
      return !named.length || (mine && named.includes(mine) && named.length === 1);
    });
  return hits.length === 1 ? hits[0].i : -1;
}

/** Does this list read like work-authorization statuses (not a plain Yes / No)? */
export function isStatusList(options) {
  const labels = (options || []).map((o) => String(o?.label ?? ""));
  return labels.some((l) => /\bcitizen|\bpermanent resident|\bgreen card|\bvisa\b|\bh-?1b\b|\bead\b/i.test(l)) && !labels.every((l) => !l.trim() || /^\W*(yes|no)\b/i.test(l) || /^(select|choose)/i.test(l));
}

// Job boards, and the words a "How did you hear" list uses for them.
const BOARD = /^(linkedin|indeed|ziprecruiter|glassdoor|monster|dice|simplyhired|careerbuilder|wellfound|built ?in|handshake|google( jobs)?|snagajob|idealist|usajobs|hired)$/i;
const BOARD_OPTION = /\b(job ?boards?|job (search )?(sites?|websites?|engines?)|online (job )?(boards?|postings?|ads?|advertisements?|sites?)|internet( job)?( posting| search| ad)?|job posting sites?|career websites?)\b/i;
const SOCIAL_OPTION = /\bsocial (media|network(ing)?)\b/i;
const NOT_BOARD_OPTION = /\bcompany|\bour\b|\bcareers? (site|page|website)|\bemployee|\breferr|\bagency|\brecruiter/i;

/**
 * "How did you hear about us?" by meaning (spec 057): the source itself when
 * the list has it; else, for a job board, the list's one "Job Board" /
 * "Internet" choice; else, for LinkedIn and the like, its one "Social Media"
 * choice. -1 when none, or several, fit.
 * @param {string} source "LinkedIn", "Indeed"…
 * @param {Array<{label: string}>} options
 * @param {(answer: string, options: Array, opts?: object) => number} matchOption
 */
export function heardPick(source, options, matchOption) {
  const s = String(source ?? "").trim();
  if (!s || !options?.length) return -1;
  let i = matchOption(s, options, { strict: true });
  if (i < 0) i = matchOption(s, options);
  if (i >= 0) return i;
  if (!BOARD.test(s)) return -1;
  const one = (re) => {
    const hits = options.map((o, k) => (re.test(String(o?.label ?? "")) && !NOT_BOARD_OPTION.test(String(o?.label ?? "")) ? k : -1)).filter((k) => k >= 0);
    return hits.length === 1 ? hits[0] : -1;
  };
  i = one(BOARD_OPTION);
  if (i >= 0) return i;
  return /^linkedin$/i.test(s) ? one(SOCIAL_OPTION) : -1;
}
