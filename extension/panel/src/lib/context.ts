// What the user is doing in the tab the panel is beside. Pure (URL + title in,
// a context out) so it's unit-tested: test/panel-context.spec.js.
import { applicantHost, postingKey, siteKey } from "../../../src/autofill/hosts.js";
import { pageOf, postingLevelId, sameApplication } from "../../../src/tabJob.js";
import { workdayAddress } from "../../../src/autofill/track.js";
import { refIds, reqIdsOf, shareRef, urlRefIds } from "../../../src/jobRefs.js";

export type PageContext =
  | { kind: "none" }
  | { kind: "indeed-myjobs" }
  | { kind: "application"; site: string; autoTracked: boolean; indeed: boolean }
  | { kind: "page"; site: string };

export interface SavedJob {
  id: string;
  job_listing_id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  applied: boolean;
  /** The résumé chosen for this job (spec 020); null = the usual one. */
  resume_id?: string | null;
  /** The company's own application, when it isn't `url` (spec 040). */
  company_url?: string | null;
  /** The cover letter that goes with this job (spec 031); null = none. */
  cover_letter_id?: string | null;
  /** The posting's own ids the server read from its text (spec 053): "req:12345", "id:48213". */
  refs?: string[];
}

/** A friendly site name from a host: "www.amazon.jobs" → "Amazon". */
export function siteLabel(host: string): string {
  const skip = new Set(["www", "jobs", "careers", "career", "boards", "job-boards", "apply", "account", "my"]);
  const name =
    host
      .replace(/^www\./, "")
      .split(".")
      .find((p) => !skip.has(p) && p.length > 1) || host;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function detectContext(url: string, appUrl = ""): PageContext {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { kind: "none" };
  }
  if (!/^https?:$/.test(u.protocol)) return { kind: "none" };
  // Job Enhancer's own pages (its /apply/… page included) are never a job
  // application or a posting (spec 023).
  try {
    if (appUrl && u.origin === new URL(appUrl).origin) return { kind: "none" };
  } catch {
    /* no app address set */
  }
  const host = u.hostname;
  const path = u.pathname;
  // Indeed "My jobs": a whole list of applications to sync.
  if (/(^|\.)myjobs\.indeed\.com$/i.test(host) || (/indeed\./i.test(host) && /\/myjobs/.test(path)))
    return { kind: "indeed-myjobs" };
  if (/smartapply\.indeed\.com$/i.test(host) || (/indeed\./i.test(host) && /\bapply\b/i.test(url)))
    return { kind: "application", site: "Indeed", autoTracked: false, indeed: true };
  if (/greenhouse\.io$/i.test(host))
    return { kind: "application", site: "Greenhouse", autoTracked: true, indeed: false };
  if (/(^|\.)lever\.co$/i.test(host))
    return { kind: "application", site: "Lever", autoTracked: true, indeed: false };
  // Workday: only its apply steps (…/apply, …/apply/applyManually) are an
  // application; a job page is a job, even one called "Applications
  // Developer" (spec 034).
  if (/\.(myworkdayjobs|myworkdaysite)\.com$/i.test(host)) {
    return /\/(apply|application)(\/|$)/i.test(path)
      ? { kind: "application", site: "Workday", autoTracked: true, indeed: false }
      : { kind: "page", site: siteLabel(host) };
  }
  // The other applicant systems (Paycom, Paylocity, UKG, ADP…): one list,
  // shared with the page (src/autofill/hosts.js). Workday's job listings
  // aren't applications: only its apply path (above) is.
  const system = applicantHost(url);
  if (system && system.name !== "Workday")
    return { kind: "application", site: system.name, autoTracked: !!system.autoTracked, indeed: false };
  // Any other site whose PATH is an application form (Amazon Jobs, company
  // careers pages). Path only, so job listings don't count.
  if (/\b(apply|application)/i.test(path))
    return { kind: "application", site: siteLabel(host), autoTracked: false, indeed: false };
  return { kind: "page", site: siteLabel(host) };
}

const norm = (s: string) =>
  (s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** `needle` as whole words in `hay`: "Software Engineer I" is not in "Software Engineer II". */
const hasWords = (hay: string, needle: string) => {
  const n = norm(needle);
  return !!n && ` ${norm(hay)} `.includes(` ${n} `);
};

const companyCore = (c: string) => norm(c).replace(/\s+(inc|llc|ltd|corp|corporation|co|company|plc|gmbh|lp)$/, "");

/** The company named in the tab's title, or in its address (affirm.wd5…, /affirm/jobs/…). */
function companyOnPage(page: { url: string; title: string }, company: string): boolean {
  const core = companyCore(company);
  if (!core || COMMON.has(core)) return false;
  let host = "";
  let parts: string[] = [];
  try {
    const u = new URL(page.url);
    host = u.hostname.toLowerCase();
    parts = [...host.split("."), ...u.pathname.split("/")].map((p) => p.toLowerCase().replace(/[^a-z0-9]/g, ""));
  } catch {
    return false;
  }
  // A job site's own name on that site ("Indeed" on indeed.com, "Greenhouse
  // Software" on greenhouse.io) is its branding, not proof of the employer:
  // drop the site's name off the tab title's end and don't read the address.
  const first = core.split(" ")[0];
  const own = !!SITES[first]?.test(host);
  const title = own ? page.title.replace(new RegExp(`\\s*[|\\-\u2013\u2014]\\s*${first}(\\.com)?\\s*$`, "i"), "") : page.title;
  if (hasWords(title, core)) return true;
  if (own) return false;
  const flat = core.replace(/ /g, "");
  if (flat.length < 4) return false;
  // "Vellacor Robotics" on vellacor.wd5.myworkdayjobs.com: its distinctive first word.
  const firstOk = core.includes(" ") && first.length >= 5 && !COMMON.has(first);
  return parts.some((p) => p === flat || (flat.length >= 5 && p.startsWith(flat)) || (firstOk && p === first));
}

// Job sites, by the name they brand their pages with.
const SITES: Record<string, RegExp> = {
  indeed: /(^|\.)indeed\.com$/,
  linkedin: /(^|\.)linkedin\.com$/,
  greenhouse: /(^|\.)greenhouse\.io$/,
  lever: /(^|\.)lever\.co$/,
  ashby: /(^|\.)ashbyhq\.com$/,
  workday: /\.(myworkdayjobs|myworkdaysite)\.com$/,
  glassdoor: /(^|\.)glassdoor\.com$/,
  ziprecruiter: /(^|\.)ziprecruiter\.com$/,
  smartrecruiters: /(^|\.)smartrecruiters\.com$/,
  workable: /(^|\.)workable\.com$/,
};

// Words that are on job pages whatever the company: never proof of one.
const COMMON = new Set(["remote", "hybrid", "onsite", "jobs", "job", "hiring", "global", "united", "american", "national", "first", "general", "international", "north", "south", "pacific", "atlantic", "health", "group", "services", "solutions", "systems", "careers", "digital", "premier", "advanced", "western", "eastern", "central", "southern", "northern"]);

/**
 * The saved job this tab is about — or null. Never a guess on a shared
 * applicant system: the same posting (same address, or the same job id on
 * Greenhouse, Lever, Workday…) wins; otherwise the saved job's whole title AND
 * its company must be on the page, and a saved job that is a different posting
 * on the same system never counts. `notThis`: saved jobs the user said aren't
 * this page. `pinned`: the job the user saved from this very page, which wins.
 */
export function bestJobMatch(
  page: { url: string; title: string },
  jobs: SavedJob[],
  notThis: string[] = [],
  pinned?: string,
  more: { facts?: PageFacts | null; confirmed?: string } = {},
): SavedJob | null {
  let pool = jobs.filter((j) => !notThis.includes(j.id));
  // The user said which saved job this very page is (spec 053): it is.
  const told = more.confirmed ? pool.find((j) => j.id === more.confirmed) : undefined;
  if (told) return told;
  const here = postingKey(page.url);
  // Only an address that is surely one posting can hold a pin: a careers page
  // listing many jobs, or #/job/42 vs #/job/43, can't.
  const mine = pinned && here?.sure ? pool.find((j) => j.id === pinned) : undefined;
  if (mine) return mine;
  // The saved job's own address with an application step on its end
  // (…/job/oAbCd123 → …/job/oAbCd123/apply, spec 053): that job.
  const under = pool.filter((j) => underAddress(j.url, page.url) || underAddress(j.company_url, page.url));
  if (under.length === 1) return under[0];
  let sameSure: SavedJob[] = [];
  if (here) {
    // Its listing, or the company's own application (spec 040) when that
    // names one posting (never a careers home page or a sign-in).
    // (Its own listing on the company's site names the same posting the way
    // its application step does — SuccessFactors' career_job_req_id, spec
    // 052 — so the job's own résumé is the one used there.)
    const same = pool.filter(
      (j) => postingKey(j.url)?.key === here.key || ownLink(j.company_url, here.key) || sameApplication(j.company_url, page.url) || sameApplication(j.url, page.url),
    );
    if (same.length === 1) return same[0];
    if (here.sure) sameSure = same;
    // Several saved from one address (a careers page listing many jobs): the
    // title and company decide between them.
    if (same.length > 1) pool = same;
  } else {
    // An address with no posting key of its own (SuccessFactors' /careers?…
    // &career_job_req_id=…, spec 052): one saved job whose own listing or
    // company link names this same posting is this page.
    const same = pool.filter((j) => sameApplication(j.company_url, page.url) || sameApplication(j.url, page.url));
    if (same.length === 1) return same[0];
  }
  // A saved job whose listing, or whose learned company link (spec 041),
  // surely names another posting at the same company is never this page.
  const another = (k: ReturnType<typeof postingKey>) => !!here?.sure && !!k?.sure && k.scope === here.scope && k.key !== here.key;
  const fair = pool.filter((j) => j.title && j.company && !another(postingKey(j.url)) && !another(j.company_url ? postingKey(j.company_url) : null));
  // The saved title as the tab's own title (never "Senior …" or "… Manager"),
  // the company on the page, and no requisition of the page's own that isn't the job's.
  const own = pageRefs(page, more.facts);
  const where = workdayAddress(page.url)?.location || more.facts?.location || "";
  // Only the host and the tab title name the company here (companyFits does
  // the same): a path's route word ("/oneclick-ui/company/…") is never the
  // employer "Compa" (085 W4).
  const onHost = { url: hostOnly(page.url), title: page.title };
  const fits = fair.filter((j) => titleInTab(page.title, j.title) && companyOnPage(onHost, j.company) && !otherReq(own, j) && (!where || placeFits(j.location, where)));
  // One posting saved more than once: any of them is this page. Two
  // postings (one title in two places): asked about, never a guess.
  const best = new Set(fits.map(postingOf)).size === 1 ? fits[0] : sameSure[0];
  if (best) return best;
  // A Workday page whose tab title doesn't name the job (spec 052): its
  // address does (…/job/Portland-OR/Applications-Developer-II_JR-1001/apply).
  // The saved job (from a board) with that very title, extras aside, at a
  // company the Workday SITE's name could be (never a place or another part
  // of the address: "Boston" in /job/Boston/… is no company), in the place
  // the address names when both say one, is this page; two different ones never.
  const wd = workdayAddress(page.url);
  if (wd?.title && wd.tenant) {
    const want = titleCore(wd.title);
    const same = fair.filter((j) => titleCore(j.title) === want && siteCouldBe(wd.tenant, j.company) && placeFits(j.location, wd.location) && !otherReq(own, j));
    const postings = new Set(same.map((j) => `${companyCore(j.company)}|${norm(j.location)}`));
    if (same.length && postings.size === 1) return same[0];
  }
  // What the page itself says (spec 053): its requisition id, its own title
  // and company, read off the page. Only a sure, unambiguous one.
  return decideJob(rankJobs(page, fair, more.facts)).job;
}

// --- Which saved job is this page? (spec 053) --------------------------------

/** What an application page says about its job (src/pageFacts.js). */
export interface PageFacts {
  titles?: string[];
  company?: string;
  location?: string;
  refs?: string[];
}

export interface Ranked {
  job: SavedJob;
  /** 100: the same requisition id at a company that fits; 90: the same title
   * at the same company; lower: a likely one, to ask about. */
  score: number;
  sure: boolean;
  why: "ref" | "title+company" | "title" | "company";
}

// Words a company's name ends with that say nothing about which company
// ("LARKFIELD, Inc." is Larkfield; "Acme Holdings LLC" is Acme).
const LEGAL = new Set(["inc", "incorporated", "llc", "llp", "pllc", "ltd", "limited", "corp", "corporation", "co", "company", "plc", "gmbh", "lp", "pc", "sa", "ag", "bv", "nv", "pty", "the"]);
// Words a company often adds or drops ("Brightfen Health" / "Brightfen
// Health Solutions", "Harbor Freightways" / "Harbor Freightways North America").
const NAME_EXTRA = new Set(["corp", "corporation", "inc", "incorporated", "llc", "ltd", "limited", "co", "company", "labs", "group", "holdings", "technologies", "technology", "international", "usa", "us", "plc", "solutions", "services", "systems", "north", "america", "americas", "global", "worldwide"]);

/**
 * A company's name with what doesn't tell companies apart taken off (spec
 * 053): "LARKFIELD, Inc. – XYZ" → "larkfield", "The Acme Company, LLC" → "acme",
 * "Juniper & Jasper" → "juniper and jasper". A unit or region after a dash
 * and anything in brackets go too.
 */
export function companyKey(name: string): string {
  let s = (name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  s = s.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/\s+[-–—|]\s+.*$/, "").replace(/&/g, " and ");
  const words = s.split(/[^a-z0-9]+/).filter(Boolean);
  while (words.length > 1 && LEGAL.has(words[words.length - 1])) words.pop();
  while (words.length > 1 && words[0] === "the") words.shift();
  return words.join(" ");
}

/** The same company, however each side writes it (spec 053). */
export function sameCompany(a: string, b: string): boolean {
  const ka = companyKey(a);
  const kb = companyKey(b);
  if (!ka || !kb) return false;
  if (ka === kb || ka.replace(/ /g, "") === kb.replace(/ /g, "")) return true;
  const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  const sw = short.split(" ");
  const lw = long.split(" ");
  // One is the other with words like Group or Solutions on its end.
  if (sw.every((w, i) => lw[i] === w) && lw.slice(sw.length).every((w) => NAME_EXTRA.has(w)) && !COMMON.has(short)) return true;
  // Squashed: "brightfenhealth" / "Brightfen Health Solutions".
  const flat = short.replace(/ /g, "");
  if (COMMON.has(flat)) return false;
  for (let n = 1; n < lw.length; n++) {
    if (lw.slice(0, n).join("") === flat && lw.slice(n).every((w) => NAME_EXTRA.has(w))) return true;
  }
  return false;
}

// Level words: "Software Engineer I" and "Software Engineer II" are two jobs.
const LEVEL = /^(i|ii|iii|iv|v|1|2|3|4|5|jr|junior|sr|senior|lead|principal|staff|associate|entry|intern)$/;

/**
 * Do two job titles name the same job (spec 053)? "same": the same words,
 * extras like "(Hybrid)" or "- R12345" aside; "close": one is the other with
 * more words, the same level; "no": otherwise.
 */
export function titleFit(a: string, b: string): "same" | "close" | "no" {
  const ca = titleCore(a);
  const cb = titleCore(b);
  if (!ca || !cb) return "no";
  if (ca === cb) return "same";
  const wa = ca.split(" ");
  const wb = cb.split(" ");
  const levels = (w: string[]) => w.filter((x) => LEVEL.test(x)).sort().join(" ");
  if (levels(wa) !== levels(wb)) return "no";
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  const rest = new Set(long);
  return short.length >= 2 && short.every((w) => rest.has(w)) ? "close" : "no";
}

/** The ids a saved job carries: the server's (its own text) and its addresses' own. */
function jobRefs(j: SavedJob): string[] {
  return [...(j.refs || []), ...refIds(j.title), ...urlRefIds(j.url), ...(j.company_url ? urlRefIds(j.company_url) : [])];
}

/** The page's OWN ids: its address's posting id, its tab title's, and the labelled ids in its header. */
function pageRefs(page: { url: string; title: string }, facts?: PageFacts | null): string[] {
  return [...urlRefIds(page.url), ...refIds(page.title), ...(facts?.refs || [])];
}

/**
 * The page names its own requisition and it isn't the job's (spec 053): a
 * different posting, whatever else fits. Only requisition ids count both
 * ways ("req:…"); a job with none of its own says nothing either way.
 */
function otherReq(here: string[], job: SavedJob): boolean {
  const mine = reqIdsOf(here);
  const theirs = reqIdsOf(jobRefs(job));
  return mine.length > 0 && theirs.length > 0 && !shareRef(mine, theirs);
}

/** The saved job and this page share a posting id (a requisition id), at a company that fits. */
export function sharedRef(page: { url: string; title: string }, job: SavedJob, facts?: PageFacts | null): boolean {
  const here = pageRefs(page, facts);
  return shareRef(jobRefs(job), here) && !otherReq(here, job) && companyFits(page, job, facts) !== "no";
}

/**
 * The page's ADDRESS names this saved job's posting (spec 053): its posting
 * id there is one the job carries. Enough to teach the job its application
 * link by itself; words on the page never are.
 */
export function addressNamesJob(url: string, job: SavedJob): boolean {
  const here = urlRefIds(url);
  return here.length > 0 && shareRef(jobRefs(job), here) && !otherReq(here, job);
}

/**
 * The saved job's whole title is the title a tab title gives (spec 053):
 * "Software Engineer" in "Software Engineer at Acme" or "Acme - Apply for
 * Software Engineer", never in "Senior Software Engineer | Acme" or
 * "Software Engineer Manager - Acme" (each part read as a title of its own).
 */
export function titleInTab(tabTitle: string, title: string): boolean {
  return (tabTitle || "")
    .split(/\s[|\-–—:@]\s|\s+at\s+/i)
    .map((part) => part.replace(/^\s*(job application for|application for|apply for|apply|careers?|jobs?)\b[\s:-]*/i, ""))
    .some((part) => titleFit(part, title) === "same");
}

/** Does the page's company fit the saved job's? "yes", "no" (it names another), or "unknown". */
function companyFits(page: { url: string; title: string }, job: SavedJob, facts?: PageFacts | null): "yes" | "no" | "unknown" {
  if (!job.company) return "unknown";
  if (facts?.company && sameCompany(facts.company, job.company)) return "yes";
  // The tab title, or the company's own part of the host (acme.applytojob.com,
  // acme.wd5.myworkdayjobs.com) — never the path, where a place can be
  // ("/job/Boston/…" is no company).
  const wd = workdayAddress(page.url);
  if (wd) {
    if (wd.tenant && siteCouldBe(wd.tenant, job.company)) return "yes";
  } else if (companyOnPage({ url: hostOnly(page.url), title: page.title }, job.company)) return "yes";
  if (wd && companyOnPage({ url: "about:blank", title: page.title }, job.company)) return "yes";
  return facts?.company ? "no" : "unknown";
}

/** An address without its path: only its host is read for a company. */
function hostOnly(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "about:blank";
  }
}

/** How well each saved job fits this page, best first; jobs that don't fit at all left out. */
export function rankJobs(page: { url: string; title: string }, jobs: SavedJob[], facts?: PageFacts | null): Ranked[] {
  const here = pageRefs(page, facts);
  const wd = workdayAddress(page.url);
  const titles = [...(facts?.titles || []), wd?.title || ""].filter(Boolean);
  // Where the page says the job is, when it says (its address on Workday, its JSON-LD).
  const where = wd?.location || facts?.location || "";
  const out: Ranked[] = [];
  for (const job of jobs) {
    if (!job.title) continue;
    const company = companyFits(page, job, facts);
    // Another company, or the page's own requisition isn't this job's: never it.
    if (company === "no" || otherReq(here, job)) continue;
    const place = !where || placeFits(job.location, where);
    if (here.length && shareRef(jobRefs(job), here) && company === "yes" && place) {
      out.push({ job, score: 100, sure: true, why: "ref" });
      continue;
    }
    const fits = titles.map((t) => titleFit(t, job.title));
    const title = fits.includes("same") || titleInTab(page.title, job.title) ? "same" : fits.includes("close") ? "close" : "no";
    if (title === "same" && company === "yes") out.push({ job, score: place ? 90 : 60, sure: place, why: "title+company" });
    else if (title === "same") out.push({ job, score: 55, sure: false, why: "title" });
    else if (title === "close" && company === "yes") out.push({ job, score: 50, sure: false, why: "title+company" });
    else if (company === "yes") out.push({ job, score: 20, sure: false, why: "company" });
  }
  return out.sort((a, b) => b.score - a.score || norm(b.job.title).length - norm(a.job.title).length);
}

const ASK_MAX = 3;

/**
 * The job to use (`job`: sure, and the only posting that is), else the few to
 * ask about ("Is this <job>?"). Never a guess: two sure ones that are
 * different postings are asked about too. One posting saved twice is one.
 */
export function decideJob(ranked: Ranked[]): { job: SavedJob | null; ask: SavedJob[] } {
  const sure = ranked.filter((r) => r.sure);
  if (sure.length && new Set(sure.map((r) => postingOf(r.job))).size === 1) return { job: sure[0].job, ask: [] };
  if (sure.length) return { job: null, ask: sure.slice(0, ASK_MAX).map((r) => r.job) };
  const likely = ranked.filter((r) => r.score >= 50);
  const pool = likely.length ? likely : ranked.filter((r) => r.score >= 20);
  // Many at one company and no title to tell them apart: too many to ask about.
  return { job: null, ask: pool.length <= ASK_MAX * 2 ? pool.slice(0, ASK_MAX).map((r) => r.job) : [] };
}

/** One posting: one company, one title and one place (two cities are two jobs). */
function postingOf(j: SavedJob): string {
  return `${companyKey(j.company)}|${titleCore(j.title)}|${placeKey(j.location)}`;
}

/** A saved place for telling postings apart: its first place word group, "" when unknown. */
function placeKey(s: string): string {
  if (!s || /^not specified$/i.test(s.trim())) return "";
  const first = s
    .split(/,|\/|\s-\s/)
    .map(norm)
    .find((p) => p && !/^\d/.test(p) && !/^[a-z]{2}( \d{5})?$/.test(p) && !COUNTRY.test(p));
  return first || "";
}

/**
 * Is "this page is <job>" kept for the page from now on (spec 053)? Only when
 * its address names one posting; a careers home or a step with no id keeps
 * the answer for that tab's visit only.
 */
export function answerLasts(url: string): boolean {
  return !!postingKey(url)?.sure || !!postingLevelId(url);
}

/** Saved jobs to ask about on a page no saved job is surely (spec 053). */
export function jobChoices(page: { url: string; title: string }, jobs: SavedJob[], notThis: string[] = [], facts?: PageFacts | null): SavedJob[] {
  // Never one that surely names another posting on this same system.
  const here = postingKey(page.url);
  const another = (u: string | null | undefined) => {
    const k = u ? postingKey(u) : null;
    return !!here?.sure && !!k?.sure && k.scope === here.scope && k.key !== here.key;
  };
  const pool = jobs.filter((j) => !notThis.includes(j.id) && !another(j.url) && !another(j.company_url));
  return decideJob(rankJobs(page, pool, facts)).ask;
}

// Steps an application adds to its posting's own address.
// Never a sign-in, a sign-up or a search: those are no one job's.
const STEP = /^(apply|application|applications|form|questions|step\d*)$/i;

/**
 * This page is the saved job's own address with an application step on its
 * end (spec 053): Jobvite's …/job/oAbCd123/apply, Lever's …/<id>/apply. The
 * saved address must name something below a site's root (2+ parts).
 */
export function underAddress(saved: string | null | undefined, url: string): boolean {
  if (!saved) return false;
  let a: URL;
  let b: URL;
  try {
    a = new URL(saved);
    b = new URL(url);
  } catch {
    return false;
  }
  if (a.hostname.toLowerCase() !== b.hostname.toLowerCase()) return false;
  const pa = a.pathname.toLowerCase().replace(/\/+$/, "");
  const pb = b.pathname.toLowerCase().replace(/\/+$/, "");
  if (pa.split("/").filter(Boolean).length < 2 || !pb.startsWith(`${pa}/`)) return false;
  return STEP.test(pb.slice(pa.length + 1).split("/")[0]);
}

// Words a company's name ends with that a Workday site's name leaves out
// (the server's _NAME_TAIL).
const NAME_TAIL = new Set(["corp", "corporation", "inc", "incorporated", "llc", "ltd", "limited", "co", "company", "labs", "group", "holdings", "technologies", "international", "usa", "us", "plc"]);

/**
 * Could a Workday site's name be this company's (spec 052, the server's
 * site_could_be)? The company squashed ("acmecorp"), its initials ("jj" /
 * "Juniper & Jasper"), its start then only words like Inc or Labs
 * ("northwind" / "Northwind Labs"), or its whole first word of 4+ letters
 * ("northwind" / "Northwind Traders"). Never a mere prefix ("nova" / "Novaline").
 */
export function siteCouldBe(siteName: string, company: string): boolean {
  const site = (siteName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const words = (company || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && w !== "and");
  if (site.length < 2 || !words.length) return false;
  if (words.join("") === site) return true;
  if (words.map((w) => w[0]).join("") === site && !words.some((w) => w.startsWith(site))) return true;
  for (let n = 1; n < words.length; n++) {
    if (words.slice(0, n).join("") === site && words.slice(n).every((w) => NAME_TAIL.has(w))) return true;
  }
  return site.length >= 4 && words[0] === site;
}

/** A saved job's place and the address's: unknown on either side fits; else the same city, or both remote. */
export function placeFits(saved: string, address: string): boolean {
  const known = (s: string) => !!norm(s) && !/^not specified$/i.test((s || "").trim());
  if (!known(saved) || !known(address)) return true;
  const remote = (s: string) => /\bremote\b/i.test(s);
  if (remote(saved) && remote(address)) return true;
  // Each side's places ("12 Example Way, Lakemont, ZZ 00000" → "lakemont"):
  // a street, a lone state code or a country tells no city apart (spec 053).
  const places = (s: string) =>
    s
      .split(/,|\/|\s-\s/)
      .map(norm)
      .filter((p) => p && !/^\d/.test(p) && !/^[a-z]{2}( \d{5})?$/.test(p) && !COUNTRY.test(p));
  const words = (s: string) => new Set(norm(s).split(" "));
  const inside = (p: string, w: Set<string>) => p.split(" ").every((x) => w.has(x));
  const a = words(address);
  const b = words(saved);
  return places(saved).some((p) => inside(p, a)) || places(address).some((p) => inside(p, b));
}

const COUNTRY = /^(united states( of america)?|usa|us|america|canada|united kingdom|uk)$/;

/** A title without its extras (spec 052): "(Hybrid)", "(JR-1001)", "- R12345". */
export function titleCore(title: string): string {
  return norm(
    (title || "")
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/(?<![a-z0-9])(?:jr|req|r)[-_]?\d{2,}(?:-\d{1,3})?(?![a-z0-9])/gi, " "),
  );
}

/** The company's own application names this same posting by its system's own id (spec 041). */
function ownLink(companyUrl: string | null | undefined, key: string): boolean {
  const theirs = companyUrl ? postingKey(companyUrl) : null;
  return !!theirs?.sure && theirs.key === key;
}

/** A saved job that looks like this one: same company, same or contained title (whole words). */
// The posting ids the app knows the SAME way (app/services/scout_dedupe.py
// sure_posting_key ports postingKey for exactly these scopes; keep the two in
// step): a save of one of these is the saved job brought up to date.
const RESAVE_SCOPES = /^(linkedin|greenhouse|ashby|lever|google-careers|icims:.+|workday:.+)$/;

/**
 * Is `url` the very posting `job` was saved from (spec 056)? Then saving it
 * again updates that job in the app, never a second copy. Only a posting id
 * both sides know for sure; a link many jobs share never counts.
 */
export function samePosting(job: Pick<SavedJob, "url"> | null | undefined, url: string): boolean {
  const a = job?.url ? postingKey(job.url) : null;
  const b = postingKey(url);
  return !!a?.sure && !!b?.sure && RESAVE_SCOPES.test(b.scope) && a.key === b.key;
}

export function findDuplicate(job: { title: string; company: string }, jobs: SavedJob[]): SavedJob | null {
  const t = norm(job.title);
  const c = norm(job.company);
  if (!t || !c) return null;
  return (
    jobs.find((j) => {
      if (norm(j.company) !== c) return false;
      return hasWords(j.title, t) || hasWords(t, j.title);
    }) || null
  );
}

/**
 * The file name employers see for a document: built from the user's own résumé
 * file name ("Wren_Calloway_Resume.pdf" → "Wren_Calloway_Cover_Letter.pdf").
 */
export function downloadFilename(resumeFilename: string, docType: "cover_letter" | "resume"): string {
  let base = (resumeFilename || "").replace(/\.[^.]+$/, "");
  base = base.replace(/[\\/:*?"<>|]+/g, "").trim();
  const person = base.replace(/[_\-\s]*(resume|cv|c\.v\.)$/i, "").trim() || base;
  const label = docType === "resume" ? "Resume" : "Cover_Letter";
  if (person) return `${person.replace(/\s+/g, "_")}_${label}.pdf`;
  return docType === "resume" ? "Resume.pdf" : "Cover_Letter.pdf";
}

/**
 * What "Use <job>'s…" uses (spec 040): only what the job has of its own (a
 * tailored résumé, a cover letter). Null: nothing of its own to offer.
 */
export function filesLabel(s: { title: string; hasResume: boolean; hasLetter: boolean }): string | null {
  if (s.hasResume && s.hasLetter) return `Use ${s.title}'s résumé and letter`;
  if (s.hasResume) return `Use ${s.title}'s résumé`;
  if (s.hasLetter) return `Use ${s.title}'s cover letter`;
  return null;
}

// --- The job a tab knew, across a site's sign-in (spec 054) ------------------

/** The last saved job a tab's page was surely about (kept per tab, for this browser session). */
export interface TabJobMemory {
  url: string;
  jobId: string;
  at: number;
}

/** How long a tab keeps the job it knew while the site signs the user in. */
export const CARRY_MS = 30 * 60_000;

/**
 * The job this tab knew a moment ago, still known after a hop on the SAME
 * site (ADP's code check landing on postLogin.html, Workday's sign-in
 * redirect): the same host and, on a host many companies share (ADP's cid,
 * Paycom's client key), never another company; an application step that
 * names no posting of its own other than the one before (a shared host's
 * address is never "sure" of one, so any other posting key is another job);
 * not long after the job was last matched directly; never a job the user
 * said this page isn't. Only when nothing else matched (bestJobMatch first).
 * Null otherwise.
 */
export function carriedJob(memo: TabJobMemory | null | undefined, url: string, jobs: SavedJob[], notThis: string[] = [], now = Date.now()): SavedJob | null {
  if (!memo?.jobId || !memo.url || now - (memo.at || 0) > CARRY_MS || now < (memo.at || 0)) return null;
  let before: URL;
  let here: URL;
  try {
    before = new URL(memo.url);
    here = new URL(url);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(here.protocol) || before.hostname.toLowerCase() !== here.hostname.toLowerCase()) return null;
  // Only onto an application's steps: never a listing of other jobs.
  if (detectContext(url).kind !== "application") return null;
  // Another company on a shared host (both addresses name theirs).
  const host = here.hostname.toLowerCase();
  const was = siteKey(memo.url).toLowerCase();
  const is = siteKey(url).toLowerCase();
  if (was !== host && is !== host && was !== is) return null;
  // A page naming another posting is another job, sure or not (postLogin.html names none).
  const a = postingKey(memo.url);
  const b = postingKey(url);
  if (b && (b.sure || a) && b.key !== a?.key) return null;
  if (notThis.includes(memo.jobId)) return null;
  return jobs.find((j) => j.id === memo.jobId) || null;
}

/**
 * What the tab remembers after this page (spec 054): only a DIRECT match
 * (bestJobMatch) is written; a carried one never refreshes the memory, so
 * the carry window ends CARRY_MS after the job was last surely seen. Null:
 * nothing to write.
 */
export function memoAfter(memo: TabJobMemory | null | undefined, url: string, direct: SavedJob | null, now = Date.now()): TabJobMemory | null {
  if (!direct || (memo?.jobId === direct.id && memo.url === url)) return null;
  return { url, jobId: direct.id, at: now };
}

/**
 * Does the tab still remember its job on this page (spec 054 review)? A
 * page the carry refuses (another company, another posting, not an
 * application step, too late) ends it, so a later sign-in page (Company Y's
 * postLogin after Y's own posting) never inherits Company X's job. A direct
 * match keeps the memory (memoAfter then writes it).
 */
export function memoLasts(memo: TabJobMemory | null | undefined, url: string, direct: SavedJob | null, now = Date.now()): boolean {
  if (!memo?.jobId) return false;
  if (direct) return true;
  return !!carriedJob(memo, url, [{ id: memo.jobId } as SavedJob], [], now);
}

/**
 * Where "this page is <job>" is kept and looked up (090 FR-505): a page whose
 * address names one posting keeps it under the posting (`pageId`), so a step
 * whose query changes (SmartRecruiters' oneclick `?step=2`, Jobvite's apply
 * steps) still knows it; the full page address is read too (older answers).
 */
export function confirmKeys(url: string): string[] {
  const page = pageOf(url);
  if (!answerLasts(url)) return [page];
  const posting = postingKey(url)?.key || "";
  return posting && posting !== page ? [posting, page] : [page];
}

/** The job the user said this page is, from the kept answers (090 FR-505). */
export function confirmedJob(held: Record<string, string>, url: string): string | undefined {
  for (const k of confirmKeys(url)) if (held?.[k]) return held[k];
  return undefined;
}
