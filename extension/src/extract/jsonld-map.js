// Pure schema.org JobPosting helpers — NO DOM. Used by jsonld.js (which reads
// <script type="application/ld+json"> tags out of the open page's DOM).
import { clean, stripHtml, looksRemote } from "./util.js";

/** Walk arbitrary JSON-LD shapes (object, array, @graph) collecting JobPosting nodes. */
export function collectJobPostings(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const n of node) collectJobPostings(n, out);
    return;
  }
  const type = node["@type"];
  const isJob = Array.isArray(type) ? type.includes("JobPosting") : type === "JobPosting";
  if (isJob) out.push(node);
  if (Array.isArray(node["@graph"])) collectJobPostings(node["@graph"], out);
}

function orgName(hiringOrganization) {
  if (!hiringOrganization) return "";
  if (typeof hiringOrganization === "string") return clean(hiringOrganization);
  if (Array.isArray(hiringOrganization)) return orgName(hiringOrganization[0]);
  return clean(hiringOrganization.name);
}

function numOrNull(n) {
  const v = typeof n === "string" ? parseInt(n.replace(/[^0-9]/g, ""), 10) : n;
  return Number.isFinite(v) ? Math.round(v) : null;
}

// schema.org QuantitativeValue.unitText: "YEAR" | "HOUR" | "MONTH" | …
function periodFrom(unitText) {
  const u = (unitText || "").toLowerCase();
  if (u.startsWith("year")) return "yearly";
  if (u.startsWith("hour")) return "hourly";
  return null;
}

// schema.org baseSalary → { salary_min, salary_max, salary_period } (best effort).
function salaryFrom(job) {
  const b = job.baseSalary;
  const v = b?.value;
  if (v && typeof v === "object") {
    return {
      salary_min: numOrNull(v.minValue ?? v.value),
      salary_max: numOrNull(v.maxValue ?? v.value),
      salary_period: periodFrom(v.unitText || b?.unitText),
    };
  }
  return { salary_min: numOrNull(v), salary_max: null, salary_period: null };
}

function employmentType(job) {
  const t = job.employmentType;
  return clean(Array.isArray(t) ? t[0] : t);
}

function oneAddress(loc) {
  const addr = loc?.address;
  if (!addr) return "";
  if (typeof addr === "string") return clean(addr);
  const parts = [addr.addressLocality, addr.addressRegion, addr.addressCountry]
    .map((p) => (typeof p === "object" ? p?.name : p))
    .filter(Boolean);
  return clean(parts.join(", "));
}

// The app keeps up to 255 characters of place.
const MAX_PLACES = 255;

/**
 * Every place a posting lists, "; "-separated (spec 053): a job open in
 * three cities names all three, never only the first. Repeats once.
 */
export function addressText(jobLocation) {
  const all = (Array.isArray(jobLocation) ? jobLocation : [jobLocation]).map(oneAddress).filter(Boolean);
  let out = "";
  for (const place of [...new Set(all)]) {
    const next = out ? `${out}; ${place}` : place;
    if (next.length > MAX_PLACES) break;
    out = next;
  }
  return out;
}

/**
 * Map a schema.org JobPosting object to our job fields (pure).
 * @returns {null | {title,company,location,is_remote,url,description,job_type,salary_min,salary_max}}
 */
export function mapJobPosting(job, url) {
  const title = clean(job.title);
  if (!title) return null; // a JobPosting with no title isn't useful

  const location = addressText(job.jobLocation);
  const description = stripHtml(job.description);
  // Structured signals (schema.org TELECOMMUTE / location requirements) or the
  // title/location text — NOT the description, which too often says "remote"
  // in passing ("no remote work", "remote teams") and falsely flags jobs.
  const remoteFlag =
    job.jobLocationType === "TELECOMMUTE" ||
    !!job.applicantLocationRequirements ||
    looksRemote(title, location);
  const { salary_min, salary_max, salary_period } = salaryFrom(job);

  return {
    title,
    company: orgName(job.hiringOrganization),
    location,
    is_remote: remoteFlag,
    url: clean(job.url) || url,
    description,
    job_type: employmentType(job),
    salary_min,
    salary_max,
    salary_period,
  };
}
