// ADP Workforce Now career centers (workforcenow.adp.com/mascsr/…/
// recruitment.html?cid=…&jobId=…), spec 054. A single-page app with no job
// data and no og: tags: the open job is drawn in a "job description" view —
// its heading, place, "Salary Range", requisition id and the posting's own
// text, each in its own block. The page never names the employer in text:
// only the career center's header logo does, in its alt ("Acme, Inc. Logo",
// spec 056). No such logo, or ADP's own: the company is left for the person,
// never guessed.
// PURE (DOM only).
import { blockText, clean, parseSalaryText } from "./util.js";

export const isAdp = (host) => /^workforcenow\.adp\.com$/i.test(host);

/**
 * "$60,000.00 To $80,000.00 Yearly" → yearly 60000–80000. A pay in another
 * dollar ("CA$22.00 To CA$25.00 Hourly") is left out: a saved job's pay has
 * no currency, and a Canadian 22 is never shown as a US 22.
 */
export function adpPay(text) {
  const t = clean(text);
  if (/\b(?!US)[A-Z]{1,3}\$/.test(t)) return null;
  return parseSalaryText(t.replace(/\bto\b/gi, "-"));
}

/**
 * The employer, from the career center's header logo ("Acme, Inc. Logo"),
 * or "" when the logo names nobody (no alt, a bare "Logo", ADP's own).
 */
// A logo that names nobody: ADP's own, or the site's ("Careers", "Career Center").
const GENERIC_LOGO = /^(adp\b.*|company|employer|careers?|career (center|centre|site|page|portal)|jobs?|job (board|site)|recruiting|recruitment|\W*)$/i;

export function adpCompany(doc) {
  for (const img of doc.querySelectorAll(".header-logo-container img.header-logo, img#imgLogo")) {
    const name = clean(img.getAttribute("alt")).replace(/\s*\blogo$/i, "").trim();
    if (name && !GENERIC_LOGO.test(name)) return name;
  }
  return "";
}

/** The open job on an ADP career center page, or null when none is open. */
export function extractAdp(doc, url) {
  const view = doc.querySelector(".job-description-container") || doc;
  const title = clean(view.querySelector(".job-description-title")?.textContent);
  if (!title) return null;
  const location = clean(view.querySelector(".job-description-location-item")?.textContent);
  const pay = adpPay(view.querySelector(".job-description-salary")?.textContent || "") || {};
  const body = view.querySelector(".job-description-data");
  return {
    title,
    company: adpCompany(doc),
    location,
    description: body ? blockText(body) : "",
    is_remote: /\bremote\b/i.test(`${title} ${location}`),
    url,
    salary_min: pay.salary_min ?? null,
    salary_max: pay.salary_max ?? null,
    salary_period: pay.salary_period ?? null,
  };
}
