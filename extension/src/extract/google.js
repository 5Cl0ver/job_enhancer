// Google's own job pages (spec 054). PURE (DOM only).
//
// - Google Careers (www.google.com/about/careers/applications/jobs/results/
//   <id>-<slug>): a single-page app. Moving from the results to a job keeps
//   the results' headings and og:title ("Search Jobs - Google Careers") on
//   the page and draws the job in a block marked with its id
//   (data-id="<id>"), the same id the address names. Only that block is read:
//   its heading, the company and place beside their icons, the note above
//   the qualifications ("Ability to be onsite 5 days a week in …", spec 055:
//   the job's workplace, read by the server from the text), and the sections
//   under its own subheadings ("Minimum qualifications", "About the job").
// - Google search's job list (google.com/search?…&udm=8): its markup can't be
//   saved to build a reader from (Google answers automated browsers with a
//   check page), so a Save there never reads it: the panel says to open the
//   job's own page instead of saving a made-up title like "Search Results".
import { blockText, clean } from "./util.js";

const CAREERS_JOB = /^\/about\/careers\/applications\/jobs\/results\/(\d{6,})(?:-[^/]*)?\/?$/;

const isGoogleHost = (host) => /^(www\.)?google\.[a-z.]+$/i.test(host) || /^careers\.google\.com$/i.test(host);

/** The id of the Google Careers job an address opens, or "". */
export function googleCareersJobId(url) {
  try {
    const u = new URL(url);
    return isGoogleHost(u.hostname) ? CAREERS_JOB.exec(u.pathname)?.[1] || "" : "";
  } catch {
    return "";
  }
}

/** Google's web search (any tab of it, its job list too): never read as one job. */
export function isGoogleSearch(url) {
  try {
    const u = new URL(url);
    return /^(www\.)?google\.[a-z.]+$/i.test(u.hostname) && /^\/search\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

/** The text beside a material icon's word ("corporate_fare" → "Google") inside `root`. */
function besideIcon(root, word) {
  for (const i of root.querySelectorAll("i")) {
    if (clean(i.textContent) !== word) continue;
    const t = clean(i.nextElementSibling?.textContent || "");
    if (t) return t;
  }
  return "";
}

/**
 * The note Google shows above the qualifications, beside its "Info" icon
 * ("Ability to be onsite 5 days a week in Fernwick, QX area."), or "".
 */
function infoNote(box) {
  const icon = box.querySelector('[role="img"][aria-label="Info" i]');
  const row = icon?.parentElement;
  if (!row) return "";
  return clean(
    [...row.children]
      .filter((c) => c !== icon && c.getAttribute("aria-hidden") !== "true")
      .map((c) => blockText(c))
      .join(" "),
  );
}

/** The open job on a Google Careers page, or null when the page doesn't show it. */
export function extractGoogleCareers(doc, url) {
  const id = googleCareersJobId(url);
  if (!id) return null;
  // The job's own block holds its heading (h2); a results card with the same
  // id is a list item holding an h3.
  const box = [...doc.querySelectorAll(`[data-id="${id}"]`)].find((el) => !el.closest("li") && el.querySelector("h2"));
  if (!box) return null;
  const title = clean(box.querySelector("h2")?.textContent);
  if (!title) return null;
  // Each subheading and what follows it, up to the next one.
  const sections = [];
  for (const h of box.querySelectorAll("h3")) {
    let text = clean(h.textContent);
    for (let sib = h.nextElementSibling; sib && sib.tagName !== "H3"; sib = sib.nextElementSibling) text += `\n${blockText(sib)}`;
    sections.push(text);
  }
  const location = besideIcon(box, "place");
  const u = new URL(url);
  return {
    title,
    company: besideIcon(box, "corporate_fare"),
    location,
    description: [infoNote(box), ...sections].filter(Boolean).join("\n\n"),
    is_remote: /\bremote\b/i.test(`${title} ${location}`),
    url: `${u.origin}${u.pathname}`,
  };
}
