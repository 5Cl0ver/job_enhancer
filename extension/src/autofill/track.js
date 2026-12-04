// Auto-track: when the user submits an application on an applicant system,
// tell the app so the matching saved job moves to Applied by itself. On
// Workday a job never saved is saved from the page first (spec 034): the user
// did apply, so it's tracked. Nothing is ever submitted for the user.

import { isOnScreen } from "./visible.js";

const WORKDAY_HOST = /\.(myworkdayjobs|myworkdaysite)\.com$/i;

/** Which applicant system rents this page its form (for reading the job). */
export function detectAts(url) {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  if (/(^|\.)greenhouse\.io$/i.test(host)) return "greenhouse";
  if (/(^|\.)lever\.co$/i.test(host)) return "lever";
  if (WORKDAY_HOST.test(host)) return "workday";
  return null;
}

const words = (s) =>
  decodeURIComponent(String(s || ""))
    .replace(/[-_+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * A Workday address, read (spec 034): the company's Workday site name
 * ("northwind" in northwind.wd5.myworkdayjobs.com, or /recruiting/<name>/ on
 * myworkdaysite.com), and for a job's own pages the posting's address (the
 * apply steps' "/apply…" taken off), its title and place from the address
 * (…/job/Portland-OR/Applications-Developer-II_JR-1001). Null off Workday.
 * @returns {{tenant: string, posting: string, title: string, location: string, apply: boolean} | null}
 */
export function workdayAddress(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!WORKDAY_HOST.test(u.hostname)) return null;
  const shared = /myworkdaysite\.com$/i.test(u.hostname);
  const tenant = (shared ? /\/recruiting\/([^/]+)/i.exec(u.pathname)?.[1] : u.hostname.split(".")[0]) || "";
  const path = u.pathname.replace(/\/+$/, "");
  const apply = /\/(apply|application)(\/|$)/i.test(path);
  const jobPath = path.replace(/\/(apply|application)(\/.*)?$/i, "");
  const m = /\/job\/(.+)$/i.exec(jobPath);
  if (!m) return { tenant: tenant === "www" ? "" : tenant, posting: "", title: "", location: "", apply };
  const parts = m[1].split("/").filter(Boolean);
  const last = parts.pop() || "";
  // "Applications-Developer-II_JR-1001": the title, then the requisition id.
  const title = words(last.includes("_") ? last.slice(0, last.lastIndexOf("_")) : last);
  // "Portland-OR" → "Portland, OR"; "Remote-USA" → "Remote USA".
  const place = parts.length ? decodeURIComponent(parts[parts.length - 1]) : "";
  const location = /-[A-Z]{2}$/.test(place) ? `${words(place.slice(0, -3))}, ${place.slice(-2)}` : words(place);
  return { tenant: tenant === "www" ? "" : tenant, posting: `${u.origin}${jobPath}`, title, location, apply };
}

/** A Workday site's name as a company: "northwind" → "Northwind". */
export function tenantCompany(tenant) {
  const t = words(tenant).replace(/\d+$/, "").trim();
  return t ? t.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : "";
}

/** The job being applied to, read off the page. */
export function jobInfo(doc, ats, loc) {
  if (ats === "workday") {
    const where = workdayAddress(loc.href) || { tenant: "", posting: "", title: "", location: "" };
    const header = doc.querySelector('[data-automation-id="jobPostingHeader"]')?.textContent?.trim() || "";
    const title =
      header ||
      where.title ||
      doc.querySelector("h1")?.textContent?.trim() ||
      (doc.title || "")
        .split(/[|–-]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .pop() ||
      "";
    return { title, company: tenantCompany(where.tenant), url: where.posting, location: where.location };
  }
  if (ats === "greenhouse") {
    const m = /job application for (.+) at (.+)/i.exec(doc.title);
    return {
      title: doc.querySelector(".app-title, h1")?.textContent?.trim() || m?.[1] || "",
      company: doc.querySelector(".company-name")?.textContent?.replace(/^\s*at\s+/i, "").trim() || m?.[2] || "",
    };
  }
  // Lever's tab title, "<Company> - <Title>" (also the fallback elsewhere: the
  // app only moves a saved job whose title and company match).
  const [company, ...rest] = (doc.title || "").split(" - ");
  return {
    title: doc.querySelector(".posting-headline h2")?.textContent?.trim() || rest.join(" - ").trim(),
    company: (company || "").trim(),
  };
}

/** A password box showing: a sign-in or Create Account step, never the application's Submit. */
function passwordShowing(doc) {
  return [...doc.querySelectorAll('input[type="password"]')].some((el) => isOnScreen(el));
}

/**
 * Workday's own final Submit (spec 034 review): a button whose words (its
 * text, else its aria-label — Workday lays a "click_filter" over its buttons)
 * are "Submit" or start with it ("Submit Application"), on an application
 * step (…/apply…), with no password box showing. "Save and Continue",
 * "Next", "Back", a sign-in or a search box on the job page are never it.
 */
export function isWorkdayFinalSubmit(button, doc, loc) {
  if (!button) return false;
  const words = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const label = words(button.textContent) || words(button.value) || words(button.getAttribute?.("aria-label"));
  if (!/^submit\b/i.test(label)) return false;
  return !!workdayAddress(loc.href)?.apply && !passwordShowing(doc);
}

/**
 * Call `onSubmit(job)` once when the application is submitted: on Workday
 * only, at its own final Submit button (a single-page app whose sign-in and
 * search forms submit too). The job carries `create`: what to save it as
 * when it isn't saved yet.
 *
 * Every other site (spec 053) is tracked by the site's own confirmation
 * after the user's Submit (submitWatch.js), never at the press itself: a
 * form's submit on Greenhouse marked the job before the site said a word —
 * an error too — and, when no saved job matched, used up the confirmation
 * that would have offered Mark applied.
 */
export function watchForSubmit({ doc = document, loc = location, isCurrent, onSubmit }) {
  const ats = detectAts(loc.href);
  if (ats !== "workday") return;
  let sent = false;
  const fire = () => {
    if (sent || !isCurrent()) return;
    const job = jobInfo(doc, ats, loc);
    if (!job.title) return;
    sent = true;
    // The job is surely the page's own, read from its address (spec 034).
    if (job.url && job.company) {
      job.create = { url: job.url, title: job.title, company: job.company, location: job.location || "Not specified" };
    }
    onSubmit(job);
  };
  doc.addEventListener(
    "click",
    (e) => {
      const b = e.target?.closest?.('button, [role="button"], input[type="submit"]');
      if (isWorkdayFinalSubmit(b, doc, loc)) fire();
    },
    true,
  );
}
