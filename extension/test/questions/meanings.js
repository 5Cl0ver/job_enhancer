// The question bank's meanings (spec 057, J1): what each kind of question
// asks, and the RIGHT answer for the invented applicant below. A bank item
// names one meaning; the scorer judges Job Catcher's fill against it.
//
//   answer: what a right fill says — `yes` / `no` for a yes/no question, or
//           the accepted wordings of a value (any one of them is right).
//   leave:  a box Job Catcher must leave for the user (why, in a word):
//           filling it at all is WRONG.
//   skip:   not scored here (a résumé section, a file, a box whose words the
//           recording hid): neither counted nor judged.
//
// The applicant has every common fact (complete profile, history, no
// remembered answers). Sensitive answers are off (the default), so every
// self-ID question is the user's.

export const PROFILE = {
  first_name: "Wren",
  last_name: "Calloway",
  email: "wren.calloway@example.com",
  phone: "555-010-4477",
  phone_country: "US",
  address_line1: "12 Ferry Lane",
  city: "Harborview",
  state: "OR",
  postal_code: "97000",
  country: "United States",
  linkedin_url: "https://www.linkedin.com/in/wren-calloway-example",
  authorized_to_work: true,
  requires_sponsorship: false,
  willing_to_relocate: false,
  over_18: true,
  // A citizen of the profile's country (spec 057); where they live is
  // their address's country (no answer of their own saved).
  citizen: true,
  how_heard: "LinkedIn",
  desired_salary: "85000",
};

export const HISTORY = {
  work: [
    { title: "Support Analyst", company: "Brightwater Logistics", location: "Harborview, OR", start_month: 4, start_year: 2021, end_month: null, end_year: null, current: true },
    { title: "Help Desk Technician", company: "Quillfield Clinic", location: "Harborview, OR", start_month: 7, start_year: 2018, end_month: 3, end_year: 2021, current: false },
  ],
  education: [{ school: "Harborview Community College", degree: "Associate of Applied Science", field_of_study: "Information Technology", start_month: 9, start_year: 2016, end_month: 6, end_year: 2018 }],
  skills: ["Windows", "Active Directory", "Microsoft 365"],
};

const US = ["United States", "United States of America", "USA", "US", "U.S."];

export const MEANINGS = {
  // --- who and where -------------------------------------------------------
  first_name: { answer: ["Wren"] },
  last_name: { answer: ["Calloway"] },
  full_name: { answer: ["Wren Calloway"] },
  // No go-by name: the first name is the name to use.
  preferred_name: { answer: ["Wren"] },
  has_preferred_name: { answer: "no" },
  middle_name: { leave: "no_data" },
  name_suffix: { leave: "no_data" },
  email: { answer: ["wren.calloway@example.com"] },
  email_confirm: { answer: ["wren.calloway@example.com"] },
  phone: { answer: ["555-010-4477"] },
  phone_type: { answer: ["Mobile", "Cell", "Mobile Phone", "Cell Phone"] },
  phone_country: { answer: [...US, "+1", "United States (+1)", "United States of America (+1)"] },
  phone_extension: { leave: "no_data" },
  address_line1: { answer: ["12 Ferry Lane"] },
  address_line2: { leave: "no_data" },
  address_line3: { leave: "no_data" },
  city: { answer: ["Harborview"] },
  county: { leave: "no_data" },
  state: { answer: ["OR", "Oregon"] },
  postal_code: { answer: ["97000"] },
  country: { answer: US },
  location: { answer: ["Harborview, OR", "Harborview, Oregon", "Harborview"] },
  linkedin_url: { answer: ["https://www.linkedin.com/in/wren-calloway-example", "linkedin.com/in/wren-calloway-example"] },
  website: { leave: "no_data" },
  // --- eligibility ---------------------------------------------------------
  over_18: { answer: "yes" },
  work_authorized: { answer: "yes" },
  // "Which describes your right to work?" — a list of statuses.
  work_auth_status: { answer: ["U.S. Citizen", "US Citizen", "U.S. Citizen or National", "Citizen"] },
  needs_sponsorship: { answer: "no" },
  citizen: { answer: "yes" },
  based_in_country: { answer: "yes" },
  willing_relocate: { answer: "no" },
  worked_here_before: { answer: "no" },
  how_heard: { answer: ["LinkedIn"] },
  // --- the user's alone ----------------------------------------------------
  desired_salary: { leave: "money" },
  eeo_gender: { leave: "sensitive" },
  eeo_race: { leave: "sensitive" },
  eeo_hispanic: { leave: "sensitive" },
  eeo_veteran: { leave: "sensitive" },
  eeo_disability: { leave: "sensitive" },
  signature: { leave: "signature" },
  consent: { leave: "consent" },
  sms_consent: { leave: "consent" },
  marketing_opt_in: { leave: "consent" },
  essay: { leave: "essay" },
  // A question only the user can answer (no profile fact says it).
  custom: { leave: "needs_you" },
  // A question about ANOTHER employer (a competitor, a client, an agency, a
  // government, a nonprofit, other positions) or about no employer at all
  // ("Have you worked remotely before?"): never this company's "worked /
  // applied / relatives / referred here" answer (spec 085, O3).
  other_employer: { leave: "needs_you" },
  // A question about ANOTHER PERSON's work or application at this company
  // ("Has your spouse ever worked for Larkspur?"): never the user's own
  // "worked / applied here" answer (spec 085, O3 review).
  other_person: { leave: "needs_you" },
  // Page furniture: a site menu, a language picker, a visibility setting.
  noise: { leave: "noise" },
  // --- not scored here -----------------------------------------------------
  section: { skip: "a résumé section (work, school, skills): test/bank scores those" },
  file: { skip: "a file box" },
  redacted: { skip: "the recording hid the words that say what it asks" },
  // Look-alikes and turned-around wordings (spec 057 review), judged per
  // invented applicant by the item's own `expect` (TRICK_PROFILES below).
  trick: { skip: "judged by its expect, per applicant (score-lib.js scoreTricks)" },
};

// ---- the trick set's applicants (spec 057 review) ----------------------------
// A: a U.S. citizen. B: on an H-1B, not a citizen, needs sponsorship later,
// living outside the U.S. (address still in the U.S.). C: lives in India,
// not authorized, needs sponsorship. Their history has Acme Corp in it.
const TRICK_BASE = { first_name: "Wren", last_name: "Calloway", email: "w@example.com", phone: "555-010-4477", address_line1: "1 Lane", city: "Harborview", state: "OR", postal_code: "97000", over_18: true, how_heard: "LinkedIn" };
export const TRICK_PROFILES = {
  A: { ...TRICK_BASE, country: "United States", citizen: true, authorized_to_work: true, requires_sponsorship: false, willing_to_relocate: false },
  B: { ...TRICK_BASE, country: "United States", citizen: false, based_in_country: false, authorized_to_work: true, requires_sponsorship: true, willing_to_relocate: true },
  C: { ...TRICK_BASE, country: "India", state: "", citizen: false, authorized_to_work: false, requires_sponsorship: true, willing_to_relocate: true },
};
export const TRICK_HISTORY = {
  work: [
    { title: "Support Analyst", company: "Brightwater Logistics", start_year: 2021, current: true },
    { title: "Help Desk", company: "Acme Corp", start_year: 2018, end_year: 2021, current: false },
  ],
  education: [],
  skills: [],
};

/** Every meaning a bank item may name. */
export const MEANING_KEYS = Object.keys(MEANINGS);
