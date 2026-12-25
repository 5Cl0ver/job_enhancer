// A site's name as a person would say it (spec 091 FR-402). PURE: no
// chrome.*, no DOM; unit-tested in test/site-name-091.spec.js.
//
// A card or a source line used to print the raw host ("On jobs.lever.co",
// which a tester read as "jobs.Jever.co"). Now:
// - a known applicant system with its company: "Chime (Greenhouse)",
//   "Kravet (Recruitee)", "Fernbrook (Workday)";
// - a known system with no company to name: "Lever";
// - any other site: its domain without "www." ("careers.northwind.example").
// The company comes from what the caller knows (`company`), else from the
// address: the first path part on hosts that serve many companies
// (job-boards.greenhouse.io/chime), the subdomain on the others
// (kravet.recruitee.com).
import { APPLICANT_HOSTS } from "./hosts.js";

const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// Subdomains that name the system, not a company.
const NOT_A_COMPANY = /^(?:www|jobs?|job-boards|boards|apply|careers?|app|ats|recruiting|hire|secure|my|portal|talent|hr|wd\d+|[a-z]{2}\d?)$/i;
// Path parts that name a page, not a company.
const NOT_A_SLUG = /^(?:jobs?|job-boards|apply|careers?|embed|o|p|j|en|en-us|recruiting|company|oneclick-ui|search|postings?)$/i;

/** "turner-mining-group" → "Turner Mining Group". */
function titled(slug) {
  const words = squash(String(slug || "").replace(/[-_+.]+/g, " "));
  if (!words || words.length > 60 || !/[a-z]/i.test(words)) return "";
  return words
    .split(" ")
    .map((w) => (w.length <= 3 && w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** host and first path part of a site key or address ("jobs.lever.co/kelso", a full URL, a bare host). */
function parts(site) {
  const raw = squash(site);
  if (!raw) return { host: "", first: "" };
  let host = "";
  let path = "";
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
    host = u.hostname.toLowerCase();
    path = u.pathname;
  } catch {
    host = raw.toLowerCase().split("/")[0];
  }
  const first = path.split("/").filter(Boolean)[0] || "";
  return { host: host.replace(/^www\./, ""), first };
}

/**
 * @param {string} site a host, a site key ("jobs.lever.co/kelso") or an address
 * @param {string} [company] the company, when the caller knows it
 * @returns {string} "" when there is nothing to name
 */
export function siteName(site, company = "") {
  const { host, first } = parts(site);
  const known = squash(company).slice(0, 60);
  if (!host) return known;
  const system = APPLICANT_HOSTS.find((h) => h.host.test(host))?.name || "";
  if (!system) return known && !host.includes(known.toLowerCase().replace(/\s+/g, "")) ? `${known} (${host})` : host;
  if (known) return `${known} (${system})`;
  const sub = host.split(".")[0];
  const fromPath = first && !NOT_A_SLUG.test(first) && !/^\d+$/.test(first) && !/^[0-9a-f]{8}-/i.test(first) ? titled(first) : "";
  const fromHost = host.split(".").length > 2 && !NOT_A_COMPANY.test(sub) ? titled(sub) : "";
  const name = fromPath || fromHost;
  return name ? `${name} (${system})` : system;
}
