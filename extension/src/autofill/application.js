// Which application a page belongs to (spec 044, research R3): Keep filling
// lasts one application — every step of it — and ends when the tab moves to
// another job's. PURE: unit-tested in test/trust-044.spec.js.
//
// An application is its saved job (when the page is linked to one), else its
// site plus the job's own id in the address: the most specific one — a job
// parameter in the query ("?job=12345", Greenhouse's "?token=…", the
// requisition id), else the last job-like number in the path ("/Apply/12345",
// "Title_R2041"). The steps of one application change the address after the
// job's part ("/apply/section/2"), never the job's id.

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

// Query parameters that name the job or its board (never a step, a language
// or a tracker): Greenhouse's embed (?for=acme&token=123), SuccessFactors'
// career_job_req_id, Taleo's ?job=…
const ID_PARAMS =
  /^(job|jobid|job_id|jid|gh_jid|id|req|reqid|reqno|requisition|requisitionid|jobreqid|posting|postingid|jobpostingid|vacancy|vacancyid|opening|openingid|token|career_job_req_id|for|company)$/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// A job's number in the path ("4567", "R12345", "JR-2031"), never a step's ("section/2").
const NUMBER = /(?:^|[^a-z0-9])([a-z]{0,4}[-_]?\d{3,})(?=$|[^0-9])/gi;
// Where the steps start: everything after is the step (the path compared
// when no side has an id).
const STEP = /\/(apply|application|candidate|flow|steps?|section|page)(\/.*|\.\w+)?$/i;

const tidy = (s) => String(s).toLowerCase().replace(/[-_]/g, "");

/** The application a page address belongs to: {site, id, path, query}. */
export function applicationOf(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { site: "", id: "", path: "", query: "" };
  }
  // The job's parameters, every one of them (the board and the job).
  const params = [...u.searchParams]
    .filter(([k, v]) => ID_PARAMS.test(k) && v)
    .map(([k, v]) => `${k.toLowerCase()}=${tidy(v)}`)
    .sort();
  // The last job-like id anywhere in the path — read before the step part is
  // dropped, so "/Jobs/Apply/12345" keeps its 12345.
  let last = "";
  for (const seg of u.pathname.split("/")) {
    const uuid = seg.match(UUID);
    if (uuid) {
      last = uuid[uuid.length - 1].toLowerCase();
      continue;
    }
    for (const m of seg.matchAll(NUMBER)) last = tidy(m[1]);
  }
  const id = params.length ? params.join("&") : last;
  const query = [...u.searchParams].map(([k, v]) => `${k}=${v}`).sort().join("&");
  return {
    site: siteOf(url),
    id,
    path: u.pathname.replace(STEP, "").replace(/\/+$/, ""),
    // The folder the page sits in ("/careersection/2" for ".../2/flow.jsf").
    dir: u.pathname.replace(/\/[^/]*$/, ""),
    query,
  };
}

/**
 * Are two pages the same application? `held`: {job, app, lastId} — the saved
 * job it's linked to, applicationOf() the last confirmed step, and the last id
 * that application showed; `now`: {job, app}. Two linked jobs decide; else
 * the job ids (an id-less step keeps the last one it saw); a step with no id
 * after one with an id (Taleo's flow.jsf) is the same application when it sits
 * in the same folder; with no ids at all, the same address.
 */
export function sameApplication(held, now) {
  if (!held || !now) return false;
  if (held.job && now.job) return held.job === now.job;
  const a = held.app || {};
  const b = now.app || {};
  if (!a.site || a.site !== b.site) return false;
  const before = a.id || held.lastId || "";
  if (before && b.id) return before === b.id;
  if (!a.id && !b.id) return a.path === b.path && (a.query || "") === (b.query || "");
  return (a.dir || "") === (b.dir || "");
}

/** What keep filling holds after a confirmed step: this step's address, the last id seen. */
export function followApplication(held, now) {
  return { ...held, job: held.job || now.job || null, app: now.app, lastId: now.app?.id || held.lastId || held.app?.id || "" };
}
