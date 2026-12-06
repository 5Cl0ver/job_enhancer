// Workday job pages (spec 034): the job page's own JSON-LD (extracted first
// by jsonld.js), then Workday's stable data-automation-id hooks — the
// posting header (title), the locations list, the description — and the
// company from the Workday site's name. Also the job a Workday APPLICATION
// belongs to, read from its address (…/job/Portland-OR/Title_JR-1/apply).
// PURE (DOM only): unit-tested in test/workday-034.spec.js.
import { tenantCompany, workdayAddress } from "../autofill/track.js";
import { clean, stripHtml } from "./util.js";

const AID = (id) => `[data-automation-id="${id}"]`;

/** Is this a Workday address? */
export function isWorkday(url) {
  return !!workdayAddress(url);
}

/**
 * The employer's name on a Workday site (spec 044). Workday's job data names
 * the hiring legal entity — "2100 Acme USA", "KR02 Acme HK Ltd. Korea Br" —
 * a payroll code, never what the person knows the employer as. A name
 * starting with such a code gives way to the site's own name: the word the
 * code's name shares with the site's address ("Acme", as written there), else
 * the site's name itself. A plain name ("Acme University") is kept, and so
 * is the employer's legal name once its code is gone ("100 Acme Corporation"
 * → "Acme Corporation", spec 054).
 */
export function workdayCompany(name, url) {
  const where = workdayAddress(url);
  const site = tenantCompany(where?.tenant || "");
  const n = clean(name);
  if (!n) return site;
  if (!ENTITY_CODE.test(n)) return n;
  const tenant = (where?.tenant || "").replace(/\d+$/, "").toLowerCase();
  const rest = n.replace(ENTITY_CODE, "");
  const words = rest.split(/[\s.,]+/).filter(Boolean);
  // "Acme Corporation", "Acme, Inc.": the employer and only a legal ending.
  if (tenant && words[0]?.toLowerCase() === tenant && words.slice(1).every((w) => LEGAL_ENDING.test(w))) return rest.replace(/[\s,]+$/, "");
  return words.find((w) => tenant && w.toLowerCase() === tenant) || site;
}

// A payroll entity's code before the name: "2100 ", "100 ", "KR02 ".
const ENTITY_CODE = /^\S*\d\S*\s+/;
const LEGAL_ENDING = /^(corporation|corp|incorporated|inc|llc|ltd|limited|company|co|plc)$/i;

/**
 * The job on a Workday page, from its own markup and address (JSON-LD is
 * read by the caller first). `guessed`: only a heading and the site's name
 * were there ("check this"). Null off Workday.
 */
export function extractWorkday(doc, url) {
  const where = workdayAddress(url);
  if (!where) return null;
  const header = clean(doc.querySelector(AID("jobPostingHeader"))?.textContent);
  const locs = doc.querySelector(AID("locations"));
  const location = clean(locs?.querySelector("dd")?.textContent || locs?.textContent?.replace(/^\s*locations?\s*/i, ""));
  const descEl = doc.querySelector(AID("jobPostingDescription"));
  return {
    title: header || where.title || clean(doc.querySelector("h1, h2")?.textContent),
    company: tenantCompany(where.tenant),
    location: location || where.location,
    description: descEl ? stripHtml(descEl.innerHTML) : "",
    url: where.posting || url,
    is_remote: /\bremote\b/i.test(`${header} ${location}`),
    guessed: !header,
  };
}
