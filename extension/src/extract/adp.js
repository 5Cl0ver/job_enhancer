// ADP Workforce Now career centers (workforcenow.adp.com/mascsr/…/
// recruitment.html?cid=…&jobId=…), spec 054. A single-page app with no job
// data and no og: tags: the open job is drawn in a "job description" view —
// its heading, place, "Salary Range", requisition id and the posting's own
// text, each in its own block. The page never names the employer in text
// (only a logo image), so the company is left for the person: never guessed.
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
    company: "",
    location,
    description: body ? blockText(body) : "",
    is_remote: /\bremote\b/i.test(`${title} ${location}`),
    url,
    salary_min: pay.salary_min ?? null,
    salary_max: pay.salary_max ?? null,
    salary_period: pay.salary_period ?? null,
  };
}
