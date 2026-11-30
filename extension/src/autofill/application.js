// Which application a page belongs to (spec 044, research R3): Keep filling
// lasts one application — every step of it — and ends when the tab moves to
// another job's. PURE: unit-tested in test/trust-044.spec.js.
//
// An application is its saved job (when the page is linked to one), else its
// site plus the job's own ids in the address: the steps of one application
// change the address after the job's part ("/apply/section/2", "?step=3"),
// never the job's id.

// Hosts that serve many companies' applications: the company is in the path.
const SHARED_HOSTS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|jobvite\.com)$/i;

/** The site a page is on: its host, plus the company's part on a shared host. */
export function siteOf(url) {
  try {
    const u = new URL(url);
    if (SHARED_HOSTS.test(u.hostname)) return `${u.hostname}/${u.pathname.split("/")[1] || ""}`;
    return u.hostname;
  } catch {
    return "";
  }
}

// Query parameters that name the job (never a step, a language or a tracker).
const ID_PARAMS = /^(job|jobid|job_id|jid|gh_jid|id|req|reqid|reqno|requisition|requisitionid|jobreqid|posting|postingid|jobpostingid|vacancy|vacancyid|opening|openingid)$/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// A job's number in the path ("4567", "R12345", "JR-2031"), never a step's ("section/2").
const NUMBER = /(?:^|[^a-z0-9])([a-z]{0,4}[-_]?\d{3,})(?=$|[^0-9])/gi;
// Where the steps start: everything after is the step, not the job.
const STEP = /\/(apply|application|candidate|flow|steps?|section|page)(\/.*|\.\w+)?$/i;

/** The application a page address belongs to: {site, ids, path}. */
export function applicationOf(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { site: "", ids: [], path: "" };
  }
  const ids = new Set();
  const path = u.pathname.replace(STEP, "").replace(/\/+$/, "");
  for (const m of path.match(UUID) || []) ids.add(m.toLowerCase());
  for (const seg of path.replace(UUID, "").split("/")) for (const m of seg.matchAll(NUMBER)) ids.add(m[1].toLowerCase().replace(/[-_]/g, ""));
  for (const [k, v] of u.searchParams) if (ID_PARAMS.test(k) && v) ids.add(v.toLowerCase().replace(/[-_]/g, ""));
  return { site: siteOf(url), ids: [...ids].slice(0, 8), path };
}

/**
 * Are two pages the same application? `held` and `now`: {job, app} — the
 * saved job each is linked to (if any) and applicationOf(its address). Two
 * linked jobs decide; else the job ids in the addresses; else the address
 * without its step part.
 */
export function sameApplication(held, now) {
  if (!held || !now) return false;
  if (held.job && now.job) return held.job === now.job;
  const a = held.app || {};
  const b = now.app || {};
  if (!a.site || a.site !== b.site) return false;
  if (a.ids?.length && b.ids?.length) return a.ids.some((x) => b.ids.includes(x));
  return a.path === b.path;
}
