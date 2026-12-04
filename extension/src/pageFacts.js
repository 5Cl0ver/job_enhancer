// What an application or job page says about its job (spec 053): the job's
// title, the company, and the posting's own ids — read from the page itself,
// so a job saved from a board (another address, another way of writing the
// company) is still known on the company's own application. PURE over a
// document: unit-tested in test/job-match-053.spec.js on real saved pages.
import { refIds } from "./jobRefs.js";

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const MAX_TEXT = 20_000;
const SITE_NAME = /^(greenhouse|lever|workday|jobvite|jazzhr|linkedin|indeed|glassdoor|ziprecruiter|smartrecruiters|icims|ashby|workable|dayforce|paylocity|paycom|bamboohr|breezy|recruitee|teamtailor)\b/i;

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

/**
 * { titles, company, refs } for the page. `titles`: what the page heads
 * itself with (JSON-LD, Workday's header, Greenhouse's "Job Application for
 * <title> at <company>", the first heading); `company`: the hiring company
 * when the page names it; `refs`: requisition and job ids in its words.
 */
export function pageFacts(doc) {
  const titles = [];
  let company = "";
  const idText = [];
  for (const n of postings(doc)) {
    titles.push(clean(n.title));
    const org = n.hiringOrganization;
    company ||= clean(typeof org === "string" ? org : org?.name);
    const id = n.identifier;
    const value = typeof id === "object" ? id?.value : id;
    if (value != null && value !== "") idText.push(`Job ID: ${value}`);
  }
  titles.push(clean(doc.querySelector('[data-automation-id="jobPostingHeader"]')?.textContent));
  const gh = /job application for (.+) at (.+)/i.exec(doc.title || "");
  if (gh) {
    titles.push(clean(gh[1]));
    company ||= clean(gh[2]);
  }
  titles.push(clean(doc.querySelector("h1")?.textContent));
  company ||= clean(doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content"));
  const body = doc.body ? (doc.body.innerText ?? doc.body.textContent ?? "") : "";
  idText.push(String(body).slice(0, MAX_TEXT));
  // A job site's own name is its branding, never the employer.
  if (SITE_NAME.test(company)) company = "";
  return {
    titles: [...new Set(titles.filter((t) => t && t.length <= 200))].slice(0, 4),
    company: company.slice(0, 200),
    refs: refIds(idText.join("\n")).slice(0, 20),
  };
}
