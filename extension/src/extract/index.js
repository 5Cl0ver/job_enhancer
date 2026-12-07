// Orchestrator: turn a job page (Document + url) into a single CapturedJob.
//
// Strategy — try the most reliable source first, then fill gaps:
//   1. the site's own posting data (a reader per site: Greenhouse, Lever,
//      Ashby, iCIMS, Dayforce, ADP, Google Careers, LinkedIn, Indeed,
//      ZipRecruiter, Workday)
//   2. JSON-LD JobPosting  (standardized; also inside a same-site frame)
//   3. schema.org microdata (SmartRecruiters, many company sites)
//   4. generic visible heading + the careers site's name (any other site)
// Fields are merged first-non-empty-wins in that priority order, so a site
// parser can supply a company that JSON-LD omitted, etc. A title or company
// never comes from the tab title split at a separator, from a hidden heading
// or from the web address (spec 044).
//
// This module is PURE (no chrome.* / window globals) so it is unit-tested
// directly against saved HTML fixtures under test/fixtures/ and test/bank/.
import { extractFromJsonLd } from "./jsonld.js";
import { extractIndeedEmbedded, canonicalIndeedUrl } from "./indeed-embedded.js";
import { extractIndeed, extractIndeedApply } from "./indeed.js";
import { extractLinkedIn, selectedJobId } from "./linkedin.js";
import { extractZipRecruiter } from "./ziprecruiter.js";
import { extractGeneric } from "./generic.js";
import { extractWorkday, isWorkday, workdayCompany } from "./workday.js";
import { extractGreenhouse, isGreenhouse } from "./greenhouse.js";
import { extractLever, isLever } from "./lever.js";
import { extractAshby, isAshby } from "./ashby.js";
import { extractIcims, icimsUrl, isIcims } from "./icims.js";
import { extractDayforce, isDayforce } from "./dayforce.js";
import { extractMicrodata } from "./microdata.js";
import { extractAdp, isAdp } from "./adp.js";
import { extractGoogleCareers, googleCareersJobId } from "./google.js";
import { mergeJob, tidyJob } from "./util.js";
import { labeledWorkplace } from "./workplace.js";

/** @typedef {{title:string,company:string,location:string,is_remote:boolean,workplace:string,url:string,description?:string,_via:string}} CapturedJob */

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

// Sites whose own reader goes FIRST (its fields beat JSON-LD's).
function ownReader(host, url) {
  if (isGreenhouse(host)) return { via: "greenhouse", fn: extractGreenhouse };
  if (isLever(host)) return { via: "lever", fn: extractLever };
  if (isAshby(host)) return { via: "ashby", fn: extractAshby };
  if (isIcims(host)) return { via: "icims", fn: extractIcims };
  if (isDayforce(host)) return { via: "dayforce", fn: extractDayforce };
  if (isAdp(host)) return { via: "adp", fn: extractAdp };
  if (googleCareersJobId(url)) return { via: "google-careers", fn: extractGoogleCareers };
  return null;
}

// Sites whose reader fills gaps AFTER JSON-LD.
function siteExtractor(host, url) {
  if (host.includes("indeed.")) return { via: "indeed", fn: extractIndeed };
  if (host.includes("linkedin.")) return { via: "linkedin", fn: extractLinkedIn };
  if (host.includes("ziprecruiter.")) return { via: "ziprecruiter", fn: extractZipRecruiter };
  if (isWorkday(url)) return { via: "workday", fn: extractWorkday };
  return null;
}

/**
 * The posting's document when the page draws it in a frame from the same
 * site (iCIMS): the frame a person sees the job in. Null when there is none
 * or it can't be reached (another site's frame).
 */
function postingFrame(doc) {
  for (const frame of doc.querySelectorAll?.("iframe") || []) {
    let inner = null;
    try {
      inner = frame.contentDocument;
    } catch {
      inner = null;
    }
    if (!inner?.querySelector) continue;
    const isPosting =
      inner.querySelector('script[type="application/ld+json"]')?.textContent?.includes("JobPosting") ||
      inner.querySelector("h1.iCIMS_Header, [itemtype*='schema.org/JobPosting' i]");
    if (isPosting) return inner;
  }
  return null;
}

/**
 * @param {Document} doc
 * @param {string} url
 * @returns {CapturedJob}  (title may be "" if nothing usable was found)
 */
export function extractJob(doc, url, depth = 0) {
  const host = hostOf(url);
  const candidates = [];

  // A posting drawn in a same-site frame: read the frame, keep this page's address.
  const frame = depth === 0 && !doc.querySelector('script[type="application/ld+json"]') ? postingFrame(doc) : null;
  if (frame) {
    const inner = extractJob(frame, url, 1);
    if (inner.title) {
      if (isIcims(host)) inner.url = icimsUrl(url);
      return inner;
    }
  }

  // Indeed's embedded JSON is the most reliable source across its layouts
  // (search / viewjob / home feed) — try it first on Indeed.
  if (host.includes("indeed.")) {
    const embedded = extractIndeedEmbedded(doc, url);
    if (embedded) candidates.push({ via: "indeed-embedded", data: embedded });
    // The Quick-Apply flow has no embedded JSON / viewjob markup — read the
    // full posting off its apply-card. No-op (null) on normal Indeed pages.
    const apply = extractIndeedApply(doc, url);
    if (apply) candidates.push({ via: "indeed-apply", data: apply });
  }

  const own = ownReader(host, url);
  const ownData = own ? own.fn(doc, url) : null;
  if (ownData) candidates.push({ via: own.via, data: ownData });

  const jsonld = extractFromJsonLd(doc, url);
  if (jsonld) {
    // Workday's job data names a payroll entity ("2100 Acme USA"), not the employer.
    if (isWorkday(url)) jsonld.company = workdayCompany(jsonld.company, url);
    // iCIMS: its job data's own address carries the frame's switches.
    // Its place beats the header's "Location" field, which some districts use
    // for a department ("CUSTODIAL SERVICES").
    if (isIcims(host)) {
      jsonld.url = icimsUrl(url);
      if (jsonld.location && ownData) ownData.location = "";
    }
    candidates.push({ via: "jsonld", data: jsonld });
  }

  const micro = extractMicrodata(doc, url);
  if (micro) candidates.push({ via: "microdata", data: micro });

  const site = siteExtractor(host, url);
  if (site) candidates.push({ via: site.via, data: site.fn(doc, url) });

  // No guess from headings where they never name the job: a LinkedIn list
  // page's headings are the results' ("Top job picks for you"), and an iCIMS
  // page without its posting frame has only the careers shell.
  const linkedInList = host.includes("linkedin.") && selectedJobId(url);
  const icimsShell = isIcims(host) && !ownData;
  // A Google Careers or ADP page keeps its results' headings ("Search Jobs",
  // a heading inside the posting's text): only its own reader names the job.
  const appShell = !!own && (own.via === "google-careers" || own.via === "adp");
  if (!linkedInList && !icimsShell && !appShell) candidates.push({ via: "generic", data: extractGeneric(doc, url) });

  const result = mergeJob(candidates, url);
  // No reader read the workplace: the page's own labeled field (spec 055),
  // "Work Pattern: Hybrid" in a careers site's job header.
  if (!result.workplace && result.title) result.workplace = labeledWorkplace(doc);

  // Canonicalize Indeed links in ONE place, whatever extraction path won — a
  // home-feed ?vjk= url redirects to Indeed's front page instead of the job.
  if (host.includes("indeed.")) {
    result.url = canonicalIndeedUrl(result.url) || canonicalIndeedUrl(url) || result.url;
  }

  return result;
}

/**
 * A job read by the panel's own page reader (no content script there): the
 * same tidy-up extractJob gives, and a Workday payroll entity's code never
 * left in the company ("100 Acme Corporation" → "Acme Corporation", spec 054).
 */
export function tidyPageJob(job, url) {
  const out = tidyJob(job);
  if (out && isWorkday(url)) out.company = workdayCompany(out.company, url);
  return out;
}
