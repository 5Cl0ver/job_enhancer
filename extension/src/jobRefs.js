// A posting's own ids (spec 053): requisition ids ("R-12345", "JR-1001",
// "REQ-2231") and labelled ids ("Job ID: 48213", "Requisition #A1234"),
// found in a saved job's text and in an application page's address or
// header. The same posting on a job board and on the company's own site
// shares them, whatever each calls the company. PURE, and read the same way
// as the server's app/services/posting_refs.py (keep them in step):
// unit-tested in test/job-match-053.spec.js.
import { postingLevelId } from "./tabJob.js";

// A requisition id: R / JR / REQ, then 4+ digits (a repost's "-2" kept).
const REQ = /(?<![a-z0-9])(?:jr|req|r)[-_]?(\d{4,})(?:-(\d{1,3}))?(?![a-z0-9])/gi;
// "Job ID: 48213", "Requisition # A1234", "Req. No. 77812", "Posting ID 9921-3".
const LABELLED = /\b(?:job|requisition|req|posting|position|vacancy|opening)\.?\s*(?:id|#|no\.?|number|code|ref(?:erence)?)\s*[:#.]?\s*([a-z0-9][a-z0-9_-]{3,24})/gi;
const WHOLE_REQ = /^(?:jr|req|r)[-_]?(\d{4,})(?:-(\d{1,3}))?$/;
const MAX_TEXT = 20_000; // a posting's ids are near its top

const req = (digits, suffix) => `req:${digits.replace(/^0+(?=\d)/, "")}${suffix ? `-${suffix}` : ""}`;

/** The labelled ids in some text: "Job ID: 48213" → "id:48213", "Requisition ID: R-1001" → "req:1001". */
export function labelledIds(text) {
  const out = new Set();
  for (const m of String(text || "").slice(0, MAX_TEXT).matchAll(LABELLED)) {
    const v = m[1].toLowerCase();
    if (!/\d/.test(v)) continue;
    const r = WHOLE_REQ.exec(v);
    if (r) out.add(req(r[1], r[2]));
    else if (v.replace(/[-_]/g, "").length >= 5) out.add(`id:${v.replace(/[-_]/g, "")}`);
  }
  return [...out];
}

/** The ids in some text (a saved job's title and description): requisition ids and labelled ids. */
export function refIds(text) {
  const s = String(text || "").slice(0, MAX_TEXT);
  const out = new Set();
  for (const m of s.matchAll(REQ)) out.add(req(m[1], m[2]));
  for (const id of labelledIds(s)) out.add(id);
  return [...out];
}

/**
 * The ids an address names its posting by (spec 053): a requisition id in
 * its path ("…/Data-Analyst_R-12345/apply"), and the applicant system's own
 * posting id (`postingLevelId`: Greenhouse's /jobs/<n>, Jobvite's /job/<id>,
 * a `gh_jid` or `jobId` query part…). Never any other number: a zip, a date,
 * a company or session id in the query (`location=`, `posted=`, `ccId=`) is
 * no posting.
 */
export function urlRefIds(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return [];
  }
  let path = u.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep it as it is */
  }
  const out = new Set();
  for (const m of path.replace(/[/_]/g, " ").matchAll(REQ)) out.add(req(m[1], m[2]));
  const own = postingLevelId(url);
  if (own) {
    const r = WHOLE_REQ.exec(own);
    out.add(r ? req(r[1], r[2]) : `post:${own}`);
  }
  return [...out];
}

/** Requisition ids only ("req:…"): two different ones are two postings. */
export const reqIdsOf = (ids) => (ids || []).filter((x) => x.startsWith("req:"));

/** Do two lists of ids share one? */
export function shareRef(a, b) {
  const set = new Set(a || []);
  return (b || []).some((x) => set.has(x));
}
