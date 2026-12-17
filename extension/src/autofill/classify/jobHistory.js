// "Retype your résumé" sections (spec 018, US5). A box labelled "Address",
// "City" or "Phone" inside an Employment / Work history / Education /
// References section is about a past job, a school or another person — never
// the user's own details. Inside employment blocks, the company, title, dates
// and the job's city/state come from the résumé's work history, one block per
// job, in order.
//
// A heading alone never makes a section (a job description above the form
// says "Experience"; a question says "experience with Salesforce"): a group of
// boxes under one heading is a past-job section only when it HAS a company /
// employer box, education only with a school or degree box, references only
// with a name box plus a phone or email box. PURE: unit-tested in
// test/autofill-memory.spec.js.

import { countryForms, degreeForms, isUsCountry, isUsState, stateForms } from "./profileKeys.js";

const JOB = /\b(employment|employer|work (history|experience)|experience|previous (jobs?|positions?|employers?)|job history|positions? held|prior employment)\b/i;
const EDUCATION = /\b(education|schools?|universit(y|ies)|colleges?|academic)\b/i;
const REFERENCE = /\breferences?\b/i;
// A page title like "Employment Application" is the whole form, not a section.
const WHOLE_FORM = /\b(application|apply|applicant|personal|contact|about you|your information|authori[sz]ation|eligibility)\b/i;
// A box's own name that says it's about a past job (employer_city, job1_address).
const NAME_HINT = /employer|\bjob_?\d|work_?hist|prev(ious)?_?(job|employer)|workexp|emp_?\d/i;

/** The user's own details: never written into a past job's, a school's or a reference's box. */
export const PERSONAL = new Set([
  "first_name", "last_name", "full_name", "preferred_name", "middle_name", "email", "email_confirm",
  "phone", "phone_type", "phone_country", "contact_method", "address_line1", "address_line2", "address_line3", "city", "state", "postal_code",
  "country", "location", "location_country", "linkedin_url", "github_url", "portfolio_url",
]);

/** What a heading alone suggests: "job", "education", "reference" or "". */
function headingKind(section) {
  if (!section || WHOLE_FORM.test(section)) return "";
  if (REFERENCE.test(section)) return "reference";
  if (JOB.test(section)) return "job";
  if (EDUCATION.test(section)) return "education";
  return "";
}

/**
 * Which part of a past job a box asks for, or "". The job's own description
 * box, its location and "I currently work here" first (spec 020); then dates;
 * an address, phone, supervisor or reason for leaving is never one.
 */
export function jobPart(field) {
  const q = `${field.question || ""} ${field.hints?.name || ""}`;
  const label = String(field.question || "").trim();
  // Only the box that says exactly that — never a declaration that mentions it
  // ("I certify that I am not currently employed by a competitor").
  if (field.kind === "checkbox" && (/^(i )?(currently|still) work here\??$|^current(ly)? (job|position|employer|role)\??$/i.test(label) || /currentlyWorkHere/i.test(`${field.hints?.name || ""} ${field.hints?.id || ""}`))) return "current";
  if ((field.kind === "textarea" || field.kind === "text") && /^(job |role |position )?(description|duties|responsibilities)\b|^(role|job|position) description|^describe your (role|duties|responsibilities|position)\b/i.test(label)) return "description";
  if (/supervisor|manager|reason|duties|responsibilit|describe|description|summary|salary|wage|pay\b|contact|address|street|phone|zip|postal|email|fax/i.test(q)) return "";
  if (/^(job |work )?location\b/i.test(label)) return "location";
  if (/\b(start(ing)?( date| month| year)?|date started|began|hire date|date of hire|from date)\b/i.test(q)) return "start";
  if (/^(dates? (employed |of employment )?)?from\W*$/i.test(label)) return "start";
  if (/\b(end( date| month| year)?|date ended|leaving date|to date|until|date left)\b/i.test(q)) return "end";
  if (/^(dates? (employed |of employment )?)?to\W*$/i.test(label)) return "end";
  // "Employer City" is the job's city, not the employer's name.
  if (/\bcity\b/i.test(q)) return "city";
  if (/\b(state|province)\b/i.test(q)) return "state";
  if (/\bcountry\b/i.test(q)) return "country";
  if (/\b(company|employer|organi[sz]ation|business)( name)?\b/i.test(q)) return "company";
  if (/\b(job title|title|position( title| held)?|role)\b/i.test(q)) return "title";
  return "";
}

const SCHOOLISH = /\b(school|universit|college|institution|degree|major|field of study|gpa)\b/i;
const NAMEISH = /\bname\b/i;
const REACHISH = /\b(phone|email|e-mail|telephone)\b/i;

// A block with no heading the scan reads, named by its own container
// (Greenhouse's job boards: <div class="employment-form"> under a plain
// <p>Employment</p>; Workable's data-ui="experience"). Only past jobs and
// schools; a reference is never guessed from a class name.
const BLOCK_JOB = /(^|[\s_-])(employment|work-?history|work-?experience|experiences?|positions?)([\s_-]|$)/i;
const BLOCK_EDU = /(^|[\s_-])(education|schools?)([\s_-]|$)/i;

/** The nearest container (12 levels at most: a drawn list sits deep) named for a past job or a school: [kind, element] or null. */
function blockContainer(el) {
  for (let n = el?.parentElement, hop = 0; n && hop < 12; n = n.parentElement, hop++) {
    const name = `${typeof n.className === "string" ? n.className : ""} ${n.getAttribute?.("data-ui") || ""} ${n.id || ""}`;
    if (BLOCK_EDU.test(name)) return ["education", n];
    if (BLOCK_JOB.test(name)) return ["job", n];
  }
  return null;
}

/**
 * Which boxes sit in a past-job / education / references section (Map field
 * id → kind). Boxes are grouped by the heading above them; a group counts
 * only when its boxes prove it (see the top of this file). A box whose own
 * name says it's about a past job (employer_city) always counts.
 * `byClass` (spec 085 E, the work_experience switch on): a box with no
 * section heading is grouped by a container named for past jobs or schools,
 * under the same proof and a little more.
 */
export function classifySections(fields, { byClass = false } = {}) {
  const groups = new Map();
  const kindOf = new Map(); // group → the kind its container names
  for (const f of fields) {
    let s = f.hints?.section || "";
    // (Also under a heading that names no section: Greenhouse's "Apply for this job".)
    if (byClass && !headingKind(s)) {
      const box = blockContainer(f.el);
      if (box) {
        s = box[1];
        kindOf.set(s, box[0]);
      }
    }
    if (!s) continue;
    if (!groups.has(s)) groups.set(s, []);
    groups.get(s).push(f);
  }
  const out = new Map();
  for (const [heading, members] of groups) {
    const kind = kindOf.get(heading) || headingKind(heading);
    if (!kind) continue;
    const proven =
      kind === "job"
        ? // A "Current employer" box among your own details proves nothing.
          members.some((f) => jobPart(f) === "company" && !/\b(current|present)\b/i.test(f.question || ""))
        : kind === "education"
          ? members.some((f) => SCHOOLISH.test(f.question || ""))
          : members.some((f) => NAMEISH.test(f.question || "")) && members.some((f) => REACHISH.test(f.question || ""));
    // A container's name alone asks for a little more: a past job's title
    // or dates beside its company, a school's dates or degree beside it.
    const byName = kindOf.has(heading);
    const more = !byName || (kind === "job" ? members.some((f) => ["title", "start", "end"].includes(jobPart(f))) : members.some((f) => ["degree", "field", "start", "end"].includes(eduPart(f))));
    if (proven && more) for (const f of members) out.set(f.id, kind);
  }
  for (const f of fields) {
    if (!out.has(f.id) && NAME_HINT.test(`${f.hints?.name || ""} ${f.hints?.id || ""}`)) out.set(f.id, /reference/i.test(f.hints?.name || "") ? "reference" : "job");
  }
  return out;
}

/**
 * A past job's country from its location (spec 040): "…, USA" or a surely-US
 * state last ("Harborview, OR") is the United States; three parts or more
 * end in the country ("Toronto, ON, Canada"). Nothing when it doesn't say
 * ("Toronto, CA", "Tbilisi, Georgia", "Remote").
 */
function jobCountry(location) {
  const parts = String(location || "").split(",").map((s) => s.trim()).filter(Boolean);
  const last = parts[parts.length - 1] || "";
  if (isUsCountry(last) || (parts.length >= 2 && isUsState(last))) return countryForms("United States");
  if (parts.length >= 3 && !isUsState(last)) return countryForms(last);
  return [];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n) => String(n).padStart(2, "0");

/** What goes in one part of one past job (from the résumé), in the forms the box may take. */
export function jobValues(part, job, field) {
  if (!job) return [];
  const [city, state] = String(job.location || "").split(",").map((s) => s.trim());
  if (part === "company") return job.company ? [job.company] : [];
  if (part === "title") return job.title ? [job.title] : [];
  if (part === "description") return job.description ? [job.description] : [];
  if (part === "location") return job.location ? [job.location] : [];
  if (part === "current") return job.current ? ["Yes"] : [];
  if (part === "city") return city ? [city] : [];
  // As the résumé says it first, then its other name: a list may name the
  // state either way ("OR" / "Oregon", spec 041).
  if (part === "state") return state ? [state, ...stateForms(state).filter((f) => f !== state)] : [];
  if (part === "country") return jobCountry(job.location);
  const m = part === "start" ? job.start_month : job.end_month;
  const y = part === "start" ? job.start_year : job.end_year;
  if (part === "end" && job.current) return /\b(present|current)\b/i.test(field.options?.map((o) => o.label).join(" ") || "") ? ["Present", "Current"] : [];
  if (!y) return [];
  const q = field.question || "";
  if (field.kind === "date") return [`${y}-${pad(m || 1)}-01`];
  if (field.kind === "month") return [`${y}-${pad(m || 1)}`];
  // A day box beside the month and year (iCIMS' Day list, spec 054): the
  // résumé names a month, so its first day — never the month and year typed in.
  if (/\bday\b/i.test(q) && !/\b(month|year)\b/i.test(q)) return m ? ["1", "01"] : [];
  if (/\byear\b/i.test(q) && !/\bmonth\b/i.test(q)) return [String(y)];
  if (/\bmonth\b/i.test(q) && !/\byear\b/i.test(q)) return m ? [MONTHS[m - 1], pad(m), String(m)] : [];
  return m ? [`${pad(m)}/${y}`] : [String(y)];
}

/**
 * Walks a form's past-job boxes in order and says which job each belongs to:
 * a new heading ("Employer 2"), or the very same question asked again, starts
 * the next job. "Start Month" and "Start Year" are one job's start.
 */
export function createJobBlocks() {
  let index = -1;
  let heading = null;
  const seen = new Set();
  return (part, field) => {
    const h = field?.hints?.section || "";
    const key = `${part}|${field?.key || ""}`;
    if (index < 0 || (heading !== null && h !== heading) || seen.has(key)) {
      index++;
      seen.clear();
    }
    heading = h;
    seen.add(key);
    return index;
  };
}

/**
 * Which part of a school a box in an education section asks for, or "".
 * Dates first ("Year of graduation from college" is the end, not the school).
 */
export function eduPart(field) {
  const q = `${field.question || ""} ${field.hints?.name || ""}`;
  const label = String(field.question || "").trim();
  if (/\bgpa\b|grade/i.test(q)) return "";
  // A box only for another choice ("If 'High School' or 'Other' selected,
  // Enter School/Institution name", 079 C4): never the résumé's school.
  if (/^\W*if\b[^?]*\b(selected|chosen|checked|picked)\b/i.test(label)) return "";
  if (/\b(start(ing)?( date| year)?|from date|year started|began|first year( attended)?|attended from)\b/i.test(q)) return "start";
  if (/^(dates? (attended )?)?from\W*$/i.test(label)) return "start";
  if (/\b(end( date| year)?|until|graduat\w*|completion|completed|last year( attended)?|year (completed|ended)|finish\w*)\b/i.test(q)) return "end";
  if (/^(dates? (attended )?)?to\W*$/i.test(label)) return "end";
  if (/\b(field of study|major|discipline|area of study|concentration|program of study)\b/i.test(q)) return "field";
  if (/\b(degree|qualification|diploma)\b/i.test(q)) return "degree";
  if (/\b(school|universit\w*|college|institution)\b/i.test(q)) return "school";
  return "";
}

/** What goes in one part of one school (from the résumé), in the forms the box may take. */
export function eduValues(part, school, field) {
  if (!school) return [];
  if (part === "school") return school.school ? [school.school] : [];
  if (part === "degree") return school.degree ? degreeForms(school.degree) : [];
  if (part === "field") return school.field_of_study ? [school.field_of_study] : [];
  const y = part === "start" ? school.start_year : school.end_year;
  // The school's own months when the résumé details have them (spec 044).
  const m = part === "start" ? school.start_month : school.end_month;
  if (!y) return [];
  const q = field.question || "";
  if (field.kind === "date") return [`${y}-${m ? pad(m) : part === "start" ? "09" : "06"}-01`];
  if (field.kind === "month") return [`${y}-${m ? pad(m) : part === "start" ? "09" : "06"}`];
  if (/\bmonth\b/i.test(q) && !/\byear\b/i.test(q)) return m ? [MONTHS[m - 1], pad(m), String(m)] : [];
  return [String(y)];
}
