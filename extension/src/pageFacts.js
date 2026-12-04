// What an application or job page says about its OWN job (spec 053): its
// title, the company, its place and the posting's own ids — read from the
// page itself, so a job saved from a board (another address, another way of
// writing the company) is still known on the company's own application.
// Only the page's own: its JSON-LD JobPosting, and labelled ids near its
// heading — never a "similar jobs" list further down. PURE over a document:
// unit-tested in test/job-match-053.spec.js on real saved pages.
import { labelledIds } from "./jobRefs.js";

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const SITE_NAME = /^(greenhouse|lever|workday|jobvite|jazzhr|linkedin|indeed|glassdoor|ziprecruiter|smartrecruiters|icims|ashby|workable|dayforce|paylocity|paycom|bamboohr|breezy|recruitee|teamtailor)\b/i;
// How much text around the heading counts as the posting's own header.
const HEADER_TEXT = 1500;

/** The JobPosting nodes in the page's JSON-LD. */
function postings(doc) {
  const out = [];
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try {
      data = JSON.parse(s.textContent || "");
    } catch {
      continue;
    }
    const nodes = Array.isArray(data) ? data : data?.["@graph"] || [data];
    for (const n of nodes) {
      const t = n?.["@type"];
      if ((Array.isArray(t) ? t : [t]).includes("JobPosting")) out.push(n);
    }
  }
  return out;
}

const textOf = (el) => String(el?.innerText ?? el?.textContent ?? "");

/**
 * The posting's own header: the heading and what's around it (the smallest
 * block holding the heading with some words besides), never the whole page.
 */
function headerText(doc) {
  const heading = doc.querySelector('[data-automation-id="jobPostingHeader"]') || doc.querySelector("h1");
  if (!heading) return "";
  let block = heading;
  for (let i = 0; i < 4 && block.parentElement && block.parentElement !== doc.body; i++) {
    const next = block.parentElement;
    if (textOf(next).length > HEADER_TEXT) break;
    block = next;
  }
  return textOf(block).slice(0, HEADER_TEXT);
}

/**
 * { titles, company, location, refs } for the page. `titles`: what the page
 * heads itself with (JSON-LD, Workday's header, Greenhouse's "Job
 * Application for <title> at <company>", the first heading); `company`: the
 * hiring company when the page names it; `refs`: its JSON-LD identifier and
 * the labelled ids in its header.
 */
export function pageFacts(doc) {
  const titles = [];
  let company = "";
  let location = "";
  const idText = [];
  for (const n of postings(doc)) {
    titles.push(clean(n.title));
    const org = n.hiringOrganization;
    company ||= clean(typeof org === "string" ? org : org?.name);
    const id = n.identifier;
    const value = typeof id === "object" ? id?.value : id;
    if (value != null && value !== "") idText.push(`Job ID: ${value}`);
    const place = (Array.isArray(n.jobLocation) ? n.jobLocation[0] : n.jobLocation)?.address;
    location ||= clean([place?.addressLocality, place?.addressRegion].filter(Boolean).join(", "));
  }
  titles.push(clean(doc.querySelector('[data-automation-id="jobPostingHeader"]')?.textContent));
  const gh = /job application for (.+) at (.+)/i.exec(doc.title || "");
  if (gh) {
    titles.push(clean(gh[1]));
    company ||= clean(gh[2]);
  }
  titles.push(clean(doc.querySelector("h1")?.textContent));
  company ||= clean(doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content"));
  // A job site's own name is its branding, never the employer.
  if (SITE_NAME.test(company)) company = "";
  idText.push(headerText(doc));
  return {
    titles: [...new Set(titles.filter((t) => t && t.length <= 200))].slice(0, 4),
    company: company.slice(0, 200),
    location: location.slice(0, 200),
    refs: labelledIds(idText.join("\n")).slice(0, 10),
  };
}
