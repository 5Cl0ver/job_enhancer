// What the user is doing in the tab the panel is beside. Pure (URL + title in,
// a context out) so it's unit-tested: test/panel-context.spec.js.
import { applicantHost, postingKey } from "../../../src/autofill/hosts.js";
import { sameApplication } from "../../../src/tabJob.js";
import { workdayAddress } from "../../../src/autofill/track.js";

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
): SavedJob | null {
  let pool = jobs.filter((j) => !notThis.includes(j.id));
  const here = postingKey(page.url);
  // Only an address that is surely one posting can hold a pin: a careers page
  // listing many jobs, or #/job/42 vs #/job/43, can't.
  const mine = pinned && here?.sure ? pool.find((j) => j.id === pinned) : undefined;
  if (mine) return mine;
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
  const fits = fair.filter((j) => hasWords(page.title, j.title) && companyOnPage(page, j.company));
  // The most specific title wins ("Software Engineer II" over "Software Engineer").
  // One posting saved more than once: any of them is this page.
  const best = fits.sort((a, b) => norm(b.title).length - norm(a.title).length)[0] || sameSure[0];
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
    const same = fair.filter((j) => titleCore(j.title) === want && siteCouldBe(wd.tenant, j.company) && placeFits(j.location, wd.location));
    const postings = new Set(same.map((j) => `${companyCore(j.company)}|${norm(j.location)}`));
    if (same.length && postings.size === 1) return same[0];
  }
  return null;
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
  const city = (s: string) => norm(s.split(",")[0]);
  const a = city(address);
  const b = city(saved);
  return !!a && !!b && (` ${norm(saved)} `.includes(` ${a} `) || ` ${norm(address)} `.includes(` ${b} `));
}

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
