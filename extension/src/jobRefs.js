// A posting's own ids (spec 053): requisition ids ("R-97300", "JR-1001",
// "REQ-2231") and labelled ids ("Job ID: 48213", "Requisition #A1234"),
// found in a saved job's text and in an application page's address or words.
// The same posting on a job board and on the company's own site shares them,
// whatever each calls the company. PURE, and read the same way as the
// server's app/services/posting_refs.py (keep them in step): unit-tested in
// test/job-match-053.spec.js.

// A requisition id: R / JR / REQ, then 4+ digits (a repost's "-2" kept).
const REQ = /(?<![a-z0-9])(?:jr|req|r)[-_]?(\d{4,})(?:-(\d{1,3}))?(?![a-z0-9])/gi;
// "Job ID: 48213", "Requisition # A1234", "Req. No. 77812", "Posting ID 9921-3".
const LABELLED = /\b(?:job|requisition|req|posting|position|vacancy|opening)\.?\s*(?:id|#|no\.?|number|code|ref(?:erence)?)\s*[:#.]?\s*([a-z0-9][a-z0-9_-]{3,24})/gi;
const MAX_TEXT = 20_000; // a posting's ids are near its top

const req = (digits, suffix) => `req:${digits.replace(/^0+(?=\d)/, "")}${suffix ? `-${suffix}` : ""}`;

/** The ids in some text (a description, a page's words, a tab title). */
export function refIds(text) {
  const s = String(text || "").slice(0, MAX_TEXT);
  const out = new Set();
  for (const m of s.matchAll(REQ)) out.add(req(m[1], m[2]));
  for (const m of s.matchAll(LABELLED)) {
    const v = m[1].toLowerCase();
    if (!/\d/.test(v)) continue;
    const r = /^(?:jr|req|r)[-_]?(\d{4,})(?:-(\d{1,3}))?$/.exec(v);
    if (r) out.add(req(r[1], r[2]));
    else if (/^\d+$/.test(v) ? v.length >= 5 : v.replace(/[-_]/g, "").length >= 5) out.add(`id:${v.replace(/[-_]/g, "")}`);
  }
  return [...out];
}

/**
 * The ids in an address: requisition ids in its path or query, and its own
 * long numbers (5+ digits: "/jobs/4493215537", "?jobId=88213") as plain ids.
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
  const take = (s) => {
    const rest = String(s).replace(REQ, (_m, d, suf) => {
      out.add(req(d, suf));
      return " ";
    });
    for (const n of rest.match(/(?<![0-9a-z])\d{5,}(?![0-9a-z])/gi) || []) out.add(`id:${n.replace(/^0+(?=\d)/, "")}`);
  };
  take(path.replace(/[/_]/g, " "));
  for (const [, v] of u.searchParams) take(v);
  return [...out];
}

/** Do two lists of ids share one? */
export function shareRef(a, b) {
  const set = new Set(a || []);
  return (b || []).some((x) => set.has(x));
}
