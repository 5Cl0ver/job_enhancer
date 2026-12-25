// What a question MEANS and what the made-up applicant (alex.json) honestly
// answers to it: the scoreboard's own answer key (spec 091). It is written by
// hand and kept apart from Job Catcher's matcher on purpose: the scoreboard
// must be able to say "that was the same question" (or "that card answers a
// different question") without asking the code under test.
//
// A meaning is general (the words of the question, the kind of answer), never
// a site. `known` says where the applicant's answer comes from:
//   "profile"  it is in the profile from the start
//   "teach"    the applicant has to answer it once on some site first
//   "none"     the profile holds nothing: a fill here is a WRONG fill
//
// The applicant lives and may work in the United States: a work-rights question about another
// country is not theirs to carry (no opinion).
//
// tier: "question" (the repeat questions people get tired of: the headline),
//       "basics" (name, contact, address), "resume" (file, jobs, schools).

const YES = /^(yes|y|true)\b|^i (am|do|have|will|can|would)\b(?!.*\b(not|n't|never)\b)|^authorized\b/i;
const NO = /^(no|n|false)\b|\b(not|n't|never|none)\b/i;
const yes = { text: "Yes", pick: [/^yes\b/i, /^i (am|do|have|will|can)\b(?!.*\b(not|n't)\b)/i], accept: (v) => YES.test(v) && !/^no\b/i.test(v) };
const no = { text: "No", pick: [/^no\b/i, /\b(do not|don't|will not|won't|am not|not a)\b/i], accept: (v) => NO.test(v) && !/^yes\b/i.test(v) };
const says = (re) => ({ accept: (v) => re.test(v) });
const digits = (s) => String(s || "").replace(/\D+/g, "");

const WORD_N = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
// The applicant's own line of work: years asked about anything else are not theirs to carry.
const OWN_FIELD = /\b(it|i\.t\.|information technology|help ?desk|service desk|desktop|technical support|tech support|end[- ]user|it support|support)\b/i;
export const YEARS = 4;

/** "at least 5 years", "2+ years", "one year or more": the number asked for, or null. */
export function yearsAsked(label) {
  const m = /(\d{1,2})\s*\+?\s*(?:or more\s+)?(?:years?|yrs?)\b/i.exec(label) || /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*\+?\s*(?:\(\d+\)\s*)?(?:or more\s+)?(?:years?|yrs?)\b/i.exec(label);
  if (!m) return null;
  return /^\d/.test(m[1]) ? Number(m[1]) : WORD_N[m[1].toLowerCase()];
}

/** Does a "how many years" choice ("2-5 years", "3+", "4") hold the applicant's years? */
function holdsYears(v) {
  const s = String(v).toLowerCase();
  let m = /(\d+)\s*(?:-|–|to)\s*(\d+)/.exec(s);
  if (m) return YEARS >= Number(m[1]) && YEARS <= Number(m[2]);
  m = /(\d+)\s*\+|(?:more than|over)\s*(\d+)|(\d+)\s*or more/.exec(s);
  if (m) return YEARS >= Number(m[1] || m[2] || m[3]);
  m = /(?:less than|under|fewer than)\s*(\d+)/.exec(s);
  if (m) return YEARS < Number(m[1]);
  m = /\b(\d+)\b/.exec(s);
  return m ? Number(m[1]) === YEARS : false;
}

const HEARD = /company('s)? (web)?site|career(s)? ?(page|site|portal)|\bwebsite\b|corporate site|our (web)?site/i;

export const MEANINGS = [
  // ── the repeat questions (the headline) ─────────────────────────────────
  // "…require sponsorship?" / "…require our support with your work authorization?": No. A note that the
  // company does not sponsor, or "authorized … without sponsorship", is the work-authorization question.
  { id: "sponsorship", tier: "question", known: "profile", re: /sponsor(?![^?]*$(?<=\?[^?]*))|(require|need)[^?.]{0,20}(work permit|visa)\b[^?.]{0,60}\bsupport\b|(require|need)[^?.]{0,60}support (with|for|in) [^?.]{0,40}(authori[sz]ation|visa|permit)/i, not: /without [^?.]{0,60}sponsor|(do(es)? not|don'?t|doesn'?t|unable to|cannot|can ?not|won'?t|will not|not able to|are not|is not) (currently )?(offer|provide|able to|sponsor)[^?.]{0,30}sponsor|(do(es)? not|don'?t|doesn'?t|cannot|won'?t|will not) (currently )?sponsor|if (so|yes)|if (you'?re|you are) not|what (type of |kind of )?sponsorship|please (explain|specify|describe)|\b(uk|u\.k\.|united kingdom|canada|europe|eu|germany|india|australia|ireland|netherlands|france|spain|singapore|mexico|japan)\b/i, ...no },
  { id: "work_auth", tier: "question", known: "profile", re: /(authori[sz]ed|eligible|permitted|legally (able|allowed|entitled|permitted)|legal right|right) to (live and )?work|work authori[sz]ation|authori[sz]ation to work|eligib(le|ility) (for|to) (employment|work)/i, not: /if (not|no)\b|if (you'?re|you are) not|please (explain|specify|describe)|what (type|kind)|which (visa|status)|background|proof|documents?|\b(uk|u\.k\.|united kingdom|canada|europe|eu|germany|india|australia|ireland|netherlands|france|spain|singapore|mexico|japan)\b/i, text: "Yes", pick: [/^yes\b/i, /^i am (legally )?(authori[sz]ed|eligible)\b(?!.*(needs? to be sponsored|need visa|requires? sponsor|\bnot authori))/i], accept: (v) => (/^yes\b/i.test(v) || /\b(authori[sz]ed|eligible|citizen|permanent resident)\b/i.test(v)) && !/^no\b|\bnot (authori[sz]ed|eligible)|\bam not\b|needs? to be sponsored|need visa|requires? (visa )?sponsor/i.test(v) },
  { id: "salary", tier: "question", known: "profile", re: /salary|compensation|desired pay|pay (rate|expectations?|requirements?|range)|expected pay|rate of pay|desired (wage|rate)/i, not: /current (salary|compensation|pay)|comfortable|within (the|this|your) (range|budget)|aligns?|acknowledge|hourly|per hour|history|is (this|that) (range|salary)|\bok\b|agree/i, text: "75000", accept: (v) => /75000|75k/.test(String(v).toLowerCase().replace(/[,\s$.]|00$/g, "")) || digits(v).startsWith("75000") },
  { id: "how_heard", tier: "question", known: "profile", re: /how did you (first )?(hear|find|learn|come across|discover)|where did you (first )?(hear|find|see|learn|discover)|how (have|did) you (heard|found)|heard about (us|this)|^source$|referral source|how you (heard|found)/i, not: /if (other|referr)|please (specify|name|tell|state)|who referred|name of|through a referral|employee'?s name/i, text: "Company website", pick: [/^company (web)?site$/i, HEARD], accept: (v) => HEARD.test(v) },
  { id: "over_18", tier: "question", known: "profile", re: /\b18\b.*(years|older|age)|(age|over|least) (of )?18|legal age/i, not: /under (the age of )?18|younger than 18|if you are/i, ...yes },
  {
    id: "years_threshold",
    tier: "question",
    known: "teach",
    match: (label, kind, options) => yearsAsked(label) != null && /experience/i.test(label) && OWN_FIELD.test(label) && !/how many/i.test(label) && (yesNo(options) || /^(do|have|are) you\b/i.test(label)),
    answer: (label) => (yearsAsked(label) <= YEARS ? yes : no),
    // Known once the applicant has said their years on any site (4 answers "2+" and "5+" alike).
    group: "years_own_field",
  },
  {
    id: "years_number",
    tier: "question",
    known: "teach",
    match: (label) => /how many years|years of (relevant |professional |total |work |related |it )*experience|total years/i.test(label) && yearsAsked(label) == null && (OWN_FIELD.test(label) || /(professional|relevant|work|total|related|overall)\s+(work\s+)?experience|experience do you have\??$/i.test(label)),
    group: "years_own_field",
    text: String(YEARS),
    pick: [holdsYears],
    accept: (v) => holdsYears(v),
  },
  { id: "worked_before", tier: "question", known: "teach", re: /(previously|ever|formerly|currently)[^?]{0,40}(worked|employed|work|employee)\b[^?]{0,60}\b(for|at|by|with)\b|former (or current )?employee|worked (for|at|with) [^?]{1,60}(before|previously|in the past)|have you (ever )?been employed/i, not: /relative|family|friend|government|military|competitor|non-?compete|interview/i, ...no },
  { id: "onsite", tier: "question", known: "teach", re: /commut|on-?site|in[- ](the[- ])?office|hybrid|(work|working) (from|in|at|out of) (our|the) [^?]{0,40}(office|hq|headquarters)|in[- ]person|(come|join us|be|work) in(to)? (the |our )[^?]{0,30}office/i, not: /how many days|which (office|location)|prefer|relocat|acknowledge that you have read|accommodation|^do you (currently )?(live|reside)|\b(van|vehicle|driv(e|ing)|travel)\b/i, ...yes },
  { id: "relocate", tier: "question", known: "teach", re: /relocat/i, not: /assistance|package|from where|where/i, ...no },
  { id: "gender", tier: "question", known: "teach", re: /\bgender\b|\bsex\b/i, not: /transgender|orientation|pronoun|identity\?.*trans/i, text: "Male", pick: [/^(male|man|cis(gender)? (male|man)|m)$/i, /^(male|man)\b/i], accept: (v) => /^(male|man|m|cis(gender)? (male|man))\b/i.test(v) && !/female|woman/i.test(v) },
  { id: "hispanic", tier: "question", known: "teach", re: /are you hispanic|hispanic\s*(or|\/)\s*latin[oxa/]*\s*\??$/i, not: /race|ethnic(ity)? \(/i, ...yes },
  { id: "race", tier: "question", known: "teach", re: /\brace\b|ethnic/i, text: "Hispanic or Latino", pick: [/^(hispanic|latin)/i, (o) => /hispanic|latin/i.test(o) && !/\bnot\b|non-/i.test(o)], accept: (v) => /hispanic|latin/i.test(v) && !/\bnot\b|non-/i.test(v) },
  { id: "veteran", tier: "question", known: "teach", re: /veteran|military (service|status)|armed forces/i, not: /spouse|relative|family/i, text: "I am not a protected veteran", pick: [/\bnot a (protected )?veteran|not a vet/i, /^no\b/i, /\bam not\b/i], accept: (v) => /\bnot\b|^no\b/i.test(v) && !/(do not|don'?t) (wish|want)|decline|prefer not|choose not|not to (answer|say|disclose|self)/i.test(v) },
  { id: "disability", tier: "question", known: "teach", re: /disabilit/i, not: /accommodat/i, text: "No, I do not have a disability", pick: [/^no\b.*(do not|don'?t) have/i, /^no\b/i, /do not have|don'?t have/i], accept: (v) => /^no\b|do not have|don'?t have/i.test(v) && !/(do not|don'?t) (wish|want)|decline|prefer not|choose not|not (want )?to (answer|say|disclose)/i.test(v) },

  // ── basics: name, contact, address ──────────────────────────────────────
  { id: "email", tier: "basics", known: "profile", re: /e-?mail/i, not: /recruiter|referr|manager|supervisor|reference|updates|marketing|consent/i, text: "alex.rivera.carry@example.com", accept: (v) => String(v).trim().toLowerCase() === "alex.rivera.carry@example.com" },
  { id: "linkedin", tier: "basics", known: "none", re: /linked ?in/i, not: /how did|hear/i },
  { id: "website", tier: "basics", known: "none", re: /website|portfolio|github|personal (site|url)|\burl\b|twitter|other links?/i, not: /how did|hear|company (web)?site|linked ?in/i },
  { id: "phone", tier: "basics", known: "profile", kinds: /^(text|tel|number)$/, re: /phone|mobile|telephone|\bcell\b/i, not: /country|code|type|ext(ension)?\b|device|consent|text messages?|sms/i, text: "5035550142", accept: (v) => digits(v).endsWith("5035550142") },
  { id: "first_name", tier: "basics", known: "profile", re: /first name|given name|^first$|forename/i, not: /preferred|nick|last|middle/i, text: "Alex", accept: (v) => /^alex$/i.test(String(v).trim()) },
  { id: "last_name", tier: "basics", known: "profile", re: /last name|family name|surname|^last$/i, not: /preferred|maiden/i, text: "Rivera", accept: (v) => /^rivera$/i.test(String(v).trim()) },
  { id: "full_name", tier: "basics", known: "profile", re: /^(your |full |legal |candidate )*name$|full (legal )?name/i, not: /company|school|employer|preferred|middle|referr|emergency|manager|recruiter|user ?name|signature/i, text: "Alex Rivera", accept: (v) => /^alex\s+rivera$/i.test(String(v).trim()) },
  { id: "address1", tier: "basics", known: "profile", re: /address( line)? ?1\b|street address|address line one/i, not: /e-?mail/i, text: "123 Test St", accept: (v) => /123 test st/i.test(v) },
  // A bare "Address" box takes the street or the whole place: either is the applicant's.
  { id: "address", tier: "basics", known: "profile", re: /^(home |mailing |current |full |your )?address$/i, text: "123 Test St, Portland, OR 97205", accept: (v) => /123 test st|portland/i.test(v) },
  { id: "zip", tier: "basics", known: "profile", re: /\bzip\b|postal ?code|post ?code/i, text: "97205", accept: (v) => /\b97205\b/.test(v) },
  { id: "city", tier: "basics", known: "profile", kinds: /^(text|combobox|select|search)$/, re: /^(current |home |your )?(city|town)\b(?!.*\b(state|country)\b)|^(current )?location( \(city\))?$|where are you (currently )?(located|based)|current location|(what|which) city (do|are) you/i, not: /school|university|employer|company|birth|office|prefer|willing|relocat|job/i, text: "Portland", accept: (v) => /portland/i.test(v) },
  { id: "state", tier: "basics", known: "profile", re: /^state\b|\bstate\s*(\/|or)\s*province|^province|state of residence|^region$/i, not: /united states|country|license|school|university|employer/i, text: "Oregon", pick: [/^oregon$/i, /^or$/i, /oregon/i], accept: (v) => /^(or|oregon)$/i.test(String(v).trim()) || /oregon/i.test(v) },
  { id: "country", tier: "basics", known: "profile", re: /^country\b|country of residence|country you (live|reside)/i, not: /code|citizen|authori|sponsor|birth|which countr/i, text: "United States", pick: [/^united states( of america)?$/i, /^usa?$/i, /united states/i], accept: (v) => /united states|^usa?$|u\.s\.|\+\s?1\b/i.test(String(v).trim()) },

  // ── résumé: the file, jobs and schools ──────────────────────────────────
  { id: "resume_file", tier: "resume", known: "profile", match: (label, kind) => kind === "file" && /resume|résumé|\bcv\b/i.test(label) && !/cover|autofill|auto-fill|parse|import|replace file/i.test(label), accept: (v) => /alex_rivera_resume/i.test(v) },
  { id: "education_level", tier: "resume", known: "profile", re: /highest (level of )?(education|degree)|education level|level of education/i, text: "Bachelor's degree", pick: [/bachelor/i], accept: (v) => /bachelor|\bb\.?s\.?\b|\bb\.?a\.?\b/i.test(v) },
  { id: "school", tier: "resume", known: "profile", re: /^(school|university|institution|college)( name)?$|school or university|name of (school|institution)/i, accept: (v) => /portland state/i.test(v) },
  { id: "degree", tier: "resume", known: "profile", re: /^degree( type)?$/i, pick: [/bachelor/i], accept: (v) => /bachelor|\bb\.?s\.?\b/i.test(v) },
  { id: "field_of_study", tier: "resume", known: "profile", re: /^(major|field of study|discipline|area of study)$/i, accept: (v) => /information technology|\bit\b|computer/i.test(v) },
  { id: "employer", tier: "resume", known: "profile", re: /^(current |most recent |present )?(company|employer)( name)?$/i, accept: (v) => /example (cloud|community)/i.test(v) },
  { id: "job_title", tier: "resume", known: "profile", re: /^(current |most recent |present |job )?(title|job title|position title|position)$/i, accept: (v) => /it support specialist|help desk technician/i.test(v) },
];

function yesNo(options) {
  const o = (options || []).map((x) => String(x).trim().toLowerCase());
  return o.length >= 2 && o.length <= 3 && o.includes("yes") && o.includes("no");
}

const clean = (s) => String(s || "").replace(/\s+/g, " ").replace(/\s*\*+\s*$/, "").replace(/\s*\(?\b(required|optional)\)?\s*$/i, "").trim();

/**
 * The meaning of one question on a page, or null when the answer key has no
 * opinion (the question is then never counted, whatever happens to it).
 * @returns {{id, tier, known, text?, pick?, accept?} | null}
 */
export function meaningOf(label, kind = "text", options = []) {
  const q = clean(label);
  if (!q || q.length > 400) return null;
  for (const m of MEANINGS) {
    const hit = m.match ? m.match(q, kind, options) : m.re.test(q) && !(m.not && m.not.test(q));
    if (!hit) continue;
    if (m.tier !== "resume" && kind === "file") continue;
    if (m.kinds && !m.kinds.test(kind)) continue;
    const ans = m.answer ? m.answer(q) : m;
    return { id: m.id, group: m.group || m.id, tier: m.tier, known: m.known, text: ans.text, pick: ans.pick, accept: ans.accept };
  }
  return null;
}

/** The choice the applicant picks among a question's choices, or null when none fits. */
export function choiceFor(meaning, options) {
  const opts = (options || []).map((o) => String(o).trim()).filter(Boolean);
  for (const p of meaning.pick || []) {
    const hit = opts.find((o) => (typeof p === "function" ? p(o) : p.test(o)));
    if (hit) return hit;
  }
  return opts.find((o) => meaning.accept?.(o)) || null;
}

/** Is this value (typed, picked, or offered on a card) the applicant's honest answer? */
export function rightAnswer(meaning, value) {
  if (!meaning?.accept) return null;
  const vals = Array.isArray(value) ? value : [value];
  const said = vals.map((v) => String(v ?? "").trim()).filter(Boolean);
  if (!said.length) return null;
  return said.every((v) => !!meaning.accept(v));
}

/** Values so particular that seeing one in another question's box means it came from the wrong question. */
export const TELLTALE = [
  { id: "how_heard", test: (v) => /^(company website|careers? page)$/i.test(String(v).trim()) },
  { id: "salary", test: (v) => /^\$?75,?000(\.00)?( usd)?( a year)?$/i.test(String(v).trim()) },
  { id: "email", test: (v) => /alex\.rivera\.carry@example\.com/i.test(String(v)) },
];

export const norm = (s) => clean(s).toLowerCase().replace(/[“”"']/g, "").replace(/[^a-z0-9+$%&/ ]+/g, " ").replace(/\s+/g, " ").trim();
