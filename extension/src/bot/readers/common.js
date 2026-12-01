// What every board reader shares (spec 046, FR-013/014). PURE (DOM only).
import { extractJob } from "../../extract/index.js";
import { clean } from "../../extract/util.js";

// "312 Platform Engineer Jobs in Fernwick, QX", "1,204 jobs", "63 It jobs",
// "312 results": a results count a page shows.
const COUNT = /(?:^|\s)(\d[\d,.]*)\+?\s+(?:[^\s]+\s+){0,6}?(?:jobs?|results?|openings?)\b/i;

/** The results count in a text, or null. */
export function countIn(text) {
  const m = COUNT.exec(clean(text));
  if (!m) return null;
  const n = Number(m[1].replace(/[,.]/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** The first count shown in any of these elements. */
export function countFrom(doc, selectors) {
  for (const sel of selectors) {
    for (const el of doc.querySelectorAll(sel)) {
      const n = countIn(el.textContent);
      if (n != null) return n;
    }
  }
  return null;
}

/** A row with every field the server takes, each cut to its size. */
export function row({ title, company, url, place, pay, posted, level }) {
  const cut = (s, n) => (clean(s) || "").slice(0, n) || null;
  return {
    title: cut(title, 500) || "",
    company: cut(company, 255) || "",
    url: (url || "").slice(0, 2000),
    place: cut(place, 255),
    pay: cut(pay, 200),
    posted: cut(posted, 60),
    level: cut(level, 60),
  };
}

/** The same rows with repeats (same link) left out, in page order. */
export function unique(rows) {
  const seen = new Set();
  return rows.filter((r) => r.url && r.title && !seen.has(r.url) && seen.add(r.url));
}

/** `url` with one search parameter changed. */
export function withParam(url, key, value) {
  try {
    const u = new URL(url);
    u.searchParams.set(key, String(value));
    return u.href;
  } catch {
    return null;
  }
}

export function intParam(url, key) {
  try {
    const n = Number(new URL(url).searchParams.get(key));
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** A text that reads as pay ("$28 - $32/hr", "€45.000 a year", "From £30k"). */
export const PAY = /(?:[$€£¥₹]|\b(?:usd|eur|gbp|cad|aud)\b)\s?\d|\d\s?(?:k|K)\b.*(?:year|yr|hour|hr)|\b(?:per|an?|\/)\s?(?:hour|hr|year|yr|month|mo)\b/i;
/** A text that reads as when it was posted ("Posted today", "3 days ago", "Just posted"). */
export const POSTED = /\b(?:posted|just posted|today|yesterday|ago|reposted|active \d+ days?)\b/i;
/** A level a card shows ("Entry level", "Mid-Senior level", "Internship"). */
export const LEVEL = /^(?:internship|entry[\s-]level|associate|mid[\s-]senior level|senior level|director|executive)$/i;

/**
 * The page's structure only, for a "not reading right" report (FR-014): how
 * many of each tag, the most used class names and test hooks. Never a word of
 * the page's text, never a link or an id that could name a job or a person.
 */
export function pageShape(doc, extra = {}) {
  const tags = ["a", "li", "ul", "ol", "article", "section", "h1", "h2", "h3", "button", "iframe", "form", "table"];
  const out = {};
  for (const t of tags) out[`n_${t}`] = doc.querySelectorAll(t).length;
  out.n_jsonld = doc.querySelectorAll('script[type="application/ld+json"]').length;
  const tally = (attr, split) => {
    const n = new Map();
    for (const el of doc.querySelectorAll(`[${attr}]`)) {
      const raw = el.getAttribute(attr) || "";
      for (const token of split ? raw.split(/\s+/) : [raw]) {
        // Names only: no digits runs (keys, ids), short, no spaces.
        if (!token || token.length > 60 || /\d{3,}/.test(token) || !/^[A-Za-z_-][\w-]*$/.test(token)) continue;
        n.set(token, (n.get(token) || 0) + 1);
      }
    }
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k]) => k);
  };
  out.classes = tally("class", true);
  out.testids = tally("data-testid", false);
  for (const [k, v] of Object.entries(extra)) {
    if (typeof v === "number" || typeof v === "boolean") out[k] = v;
  }
  return out;
}

/**
 * The posting capture the server takes (contracts/bot-api.md, /posting):
 * Job Catcher's own tested extractJob, nothing new. Null when the page shows
 * no job title.
 */
export function postingCapture(doc, url) {
  const job = extractJob(doc, url);
  if (!job?.title) return null;
  const s = (v, n) => (v == null ? null : String(v).slice(0, n) || null);
  const int = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.round(Number(v)) : null);
  const period = job.salary_period === "hourly" || job.salary_period === "yearly" ? job.salary_period : null;
  return {
    url: job.url || url,
    capture: {
      title: String(job.title).slice(0, 500),
      company: String(job.company || "").slice(0, 255),
      location: s(job.location, 255),
      description: String(job.description || "").slice(0, 100_000),
      salary_min: int(job.salary_min),
      salary_max: int(job.salary_max),
      salary_period: period,
      is_remote: !!job.is_remote,
      job_type: s(job.job_type, 50),
      pay: null,
      posted: null,
    },
  };
}
