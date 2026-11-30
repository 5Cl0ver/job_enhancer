// Universal fallback for any site without JSON-LD or a dedicated parser —
// company career pages above all. Deliberately conservative (spec 044):
//   • title: the first VISIBLE <h1> that reads like a job title, else the
//     page's og:title without its careers-site name ("… - Careers at Acme").
//     Never the tab title split at a separator, never a hidden heading.
//   • company: the careers site's own name ("Acme.jobs", "Acme Careers"),
//     never the web address.
//   • location: a place the page marks as one (a "location" box or a place
//     icon), never guessed from body text.
import { clean, companyFromSiteName, descriptionByHeading, isShown, looksRemote, textFrom } from "./util.js";

// Titles that are page chrome, never a real job — never auto-fill these.
const CHROME = /^(jobs?|careers?|search|sign in|log ?in|home|welcome|indeed|linkedin|glassdoor|ziprecruiter|job details?|job search|search jobs|job description)\b/i;
// Search-results headings ("63 It Jobs (NOW HIRING) in Beaverton, OR") — a
// count followed by "jobs" is a list of jobs, never one job's title.
const SEARCH_HEADING = /^\d[\d,]*\+?\s.*\bjobs\b/i;
const notAJob = (t) => !t || CHROME.test(t) || SEARCH_HEADING.test(t) || t.length > 150;

// "<title> - Jobs - Careers at Acme" / "<title> — Acme Careers" / "<title> | Acme.jobs":
// the careers site's name at the end of a page title.
const SITE_TAIL = /\s+[-–—|·]\s+((?:(?:jobs?|careers?)\s*[-–—|·]\s*)*(?:careers?|jobs?)\s+at\s+[^-–—|·]+|[^-–—|·]+?\s+(?:careers?|jobs)|[^-–—|·\s]+\.jobs)\s*$/i;

/** A page title without its careers site's name, and that name. */
export function splitSiteTail(s) {
  const t = clean(s);
  const m = SITE_TAIL.exec(t);
  return m ? { title: clean(t.slice(0, m.index)), site: clean(m[1]) } : { title: t, site: "" };
}

function visibleTitle(doc) {
  for (const h of doc.querySelectorAll("h1")) {
    const t = clean(h.textContent);
    if (!notAJob(t) && isShown(h)) return t;
  }
  return "";
}

// A material icon's word ("place", "corporate_fare") just before the value it names.
const PLACE_ICON = /^(place|location_on|location_city|pin_drop|room)$/;
const COMPANY_ICON = /^(corporate_fare|apartment|domain)$/;
// Menus, headers and forms hold icons too ("work" for a jobs link): never there.
const CHROME_BOX = "nav, header, footer, form, [role='navigation'], [role='menu'], [role='menubar']";
function besideIcon(doc, icon) {
  for (const i of doc.querySelectorAll("i, span.material-icons, span[class*='icon' i]")) {
    if (!icon.test(clean(i.textContent)) || i.closest(CHROME_BOX) || !isShown(i.parentElement)) continue;
    const t = clean(i.nextElementSibling?.textContent || "");
    if (t) return t;
  }
  return "";
}

const PLACE_LIKE = /[A-Za-z]{2}.*,\s*[A-Za-z]|\b(remote|virtual|hybrid)\b/i;
/** A box the page marks as the job's place. */
function markedPlace(doc) {
  const sel = "[itemprop='jobLocation'], [class*='location' i], [data-testid*='location' i], [aria-label='location' i]";
  for (const el of doc.querySelectorAll(sel)) {
    if (el.closest(CHROME_BOX) || el.closest("select, li li") || !isShown(el)) continue;
    const t = clean(el.textContent).replace(/^locations?\s*:?\s*/i, "");
    if (t.length >= 3 && t.length <= 80 && PLACE_LIKE.test(t)) return t;
  }
  return "";
}

export function extractGeneric(doc, url) {
  const og = textFrom(doc, ['meta[property="og:title"]', 'meta[name="twitter:title"]']);
  const fromOg = splitSiteTail(og);
  const fromTab = splitSiteTail(doc.querySelector("title")?.textContent || "");
  let title = visibleTitle(doc);
  if (!title && !notAJob(fromOg.title)) title = fromOg.title;
  const site =
    besideIcon(doc, COMPANY_ICON) ||
    companyFromSiteName(textFrom(doc, ['meta[property="og:site_name"]', 'meta[name="application-name"]'])) ||
    companyFromSiteName(fromOg.site) ||
    companyFromSiteName(fromTab.site);
  const location = besideIcon(doc, PLACE_ICON) || markedPlace(doc);
  return {
    title: clean(title),
    company: site,
    location,
    description: descriptionByHeading(doc),
    // Title and place only — a full-page scan flags on-site jobs as Remote
    // whenever ANY other text on the page mentions remote (feed cards,
    // footers, ads). OR-ed with every other extractor's in mergeJob.
    is_remote: looksRemote(title, location),
    url,
  };
}
