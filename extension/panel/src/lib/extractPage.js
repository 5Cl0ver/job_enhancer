// Reads a job off ANY page. Injected into the page with chrome.scripting, so it
// must be fully self-contained: no references to anything outside the function.
// JSON-LD JobPosting first (Glassdoor, most company sites, many boards), then
// og-tags + headings + visible text (Lever, plain sites). Highlighted text wins
// as the description. Moved unchanged from the old sidepanel.js; on Indeed /
// LinkedIn / ZipRecruiter the content script answers instead with the tested
// extractJob() (src/extract/).
//
// The LinkedIn branch MIRRORS src/extract/linkedin.js; keep them in step.
export function extractJobFromPage() {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const stripHtml = (html) => {
    // Markup written fully escaped ("&lt;br&gt;", LinkedIn's job data): only
    // its formatting tags, bare, and only when there's no real tag (MIRRORS
    // src/extract/util.js unescapeTags). "Use <Company Name> here" stays text.
    const ESCAPED = /&(?:amp;)?lt;(\/?)(br|p|div|span|strong|b|em|i|u|ul|ol|li|h[1-6])\b(?:(?!&(?:amp;)?[lg]t;)[^<>])*?\/?&(?:amp;)?gt;/gi;
    let src = String(html || "");
    if (!/<\/?[a-z][a-z0-9]*\b[^<>]*>/i.test(src)) src = src.replace(ESCAPED, (_, slash, name) => `<${slash}${name.toLowerCase()}>`);
    // An inert document: nothing in the text runs or loads in the page.
    const body = new window.DOMParser().parseFromString(src, "text/html").body;
    body.querySelectorAll("style,script,noscript,template").forEach((e) => e.remove());
    // Not drawn, so no innerText: breaks and blocks become line breaks by hand.
    body.querySelectorAll("br").forEach((e) => e.replaceWith("\n"));
    body.querySelectorAll("p,div,li,ul,ol,h1,h2,h3,h4,h5,h6,tr,section").forEach((e) => e.append("\n"));
    return (body.textContent || "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  };
  const meta = (sel) => document.querySelector(sel)?.getAttribute("content") || "";
  const isLinkedIn = /(^|\.)linkedin\.com$/i.test(location.hostname);
  const out = {
    url: location.href,
    title: "",
    company: "",
    location: "",
    description: "",
    is_remote: false,
    salary_min: null,
    salary_max: null,
    salary_period: null,
  };

  // 1) JSON-LD JobPosting — the gold standard when present.
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try {
      data = JSON.parse(s.textContent);
    } catch {
      continue;
    }
    const nodes = Array.isArray(data) ? data : data["@graph"] || [data];
    for (const node of nodes) {
      const t = node && node["@type"];
      const types = Array.isArray(t) ? t : [t];
      if (!types.includes("JobPosting")) continue;
      out.title = clean(node.title) || out.title;
      const org = node.hiringOrganization;
      out.company = clean(typeof org === "string" ? org : org?.name) || out.company;
      const loc = Array.isArray(node.jobLocation) ? node.jobLocation[0] : node.jobLocation;
      const addr = loc?.address;
      if (addr) {
        out.location =
          clean([addr.addressLocality, addr.addressRegion].filter(Boolean).join(", ")) ||
          out.location;
      }
      if (String(node.jobLocationType || "").toUpperCase() === "TELECOMMUTE") out.is_remote = true;
      if (node.description) out.description = stripHtml(node.description);
      const bs = node.baseSalary?.value || node.baseSalary;
      if (bs && typeof bs === "object") {
        const min = Number(bs.minValue) || null;
        const max = Number(bs.maxValue) || null;
        const val = Number(bs.value) || null;
        out.salary_min = min || val || out.salary_min;
        out.salary_max = max || out.salary_max;
        const unit = String(bs.unitText || "").toUpperCase();
        if (unit === "HOUR") out.salary_period = "hourly";
        else if (unit === "YEAR" || unit === "MONTH") out.salary_period = "yearly";
      }
      if (out.title && out.company) break;
    }
    if (out.title && out.company) break;
  }

  // Which source gave the title (spec 044): only job data is saved in one press.
  out._via = out.title ? "jsonld" : "";

  // 1.5) Workday (spec 034; MIRRORS src/extract/workday.js): the posting
  // header, locations and description by their data-automation-id, the
  // company from the Workday site's name, the posting's own address (an
  // application's "/apply…" taken off), and its title and place from that
  // address when the page doesn't show them. `guessed`: no job data on the
  // page, only a heading and the site's name — the panel says "check this".
  const wd = /\.(myworkdayjobs|myworkdaysite)\.com$/i.test(location.hostname);
  // An application's steps hold the form, not the posting: never its text
  // as the job's description or pay.
  const wdApply = wd && /\/(apply|application)(\/|$)/i.test(location.pathname);
  if (wd) {
    const aid = (id) => document.querySelector(`[data-automation-id="${id}"]`);
    const words = (s) => clean(decodeURIComponent(String(s || "")).replace(/[-_+]+/g, " "));
    const path = location.pathname.replace(/\/+$/, "");
    const jobPath = path.replace(/\/(apply|application)(\/.*)?$/i, "");
    const m = /\/job\/(.+)$/i.exec(jobPath);
    const parts = m ? m[1].split("/").filter(Boolean) : [];
    const last = parts.pop() || "";
    const place = parts.length ? decodeURIComponent(parts[parts.length - 1]) : "";
    const shared = /myworkdaysite\.com$/i.test(location.hostname);
    const tenant = (shared ? /\/recruiting\/([^/]+)/i.exec(location.pathname)?.[1] : location.hostname.split(".")[0]) || "";
    const header = clean(aid("jobPostingHeader")?.textContent);
    const hadData = !!(out.title && out.company);
    if (m) out.url = `${location.origin}${jobPath}`;
    out.title = out.title || header || words(last.includes("_") ? last.slice(0, last.lastIndexOf("_")) : last);
    out.company = out.company || words(tenant).replace(/\d+$/, "").trim().replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    const locs = aid("locations");
    out.location =
      out.location ||
      clean(locs?.querySelector("dd")?.textContent || locs?.textContent?.replace(/^\s*locations?\s*/i, "")) ||
      (/-[A-Z]{2}$/.test(place) ? `${words(place.slice(0, -3))}, ${place.slice(-2)}` : words(place));
    const desc = aid("jobPostingDescription");
    if (!out.description && desc) out.description = stripHtml(desc.innerHTML);
    out.guessed = !hadData;
    if (!out._via && header) out._via = "workday";
  }

  // 2) og:title: the job's own title on most pages. Never split at " - "
  // into a company and half a title (spec 044): a title may hold " - ".
  const ogTitle = clean(meta('meta[property="og:title"]'));

  // 2.5) LinkedIn: no JSON-LD, no og-tags, and randomized CSS classes. Anchor on
  // the things that DON'T change: the <title>, a lone "City, ST" span, and the
  // "About the job" heading. (The generic body-dump below would grab nav + the
  // Premium upsell instead, so we skip it for LinkedIn.)
  // A list page (search, collections): ?currentJobId= names the open job, and
  // the tab title / first <h1> are the RESULTS heading. Read the details pane:
  // its title links to the job's own page (/jobs/view/<id>/ or
  // /jobs/view/<title-at-company>-<id>), outside the result <li>s. Everything
  // comes from that pane; when it shows another job, nothing is read.
  const listId = isLinkedIn && !/\/jobs\/view\//.test(location.pathname)
    ? (/^\d{6,}$/.exec(new URLSearchParams(location.search).get("currentJobId") || "") || [""])[0]
    : "";
  // Where the LinkedIn reads below look: the whole page on a job's own page;
  // on a list page only the open job's top card (place) and pane (description).
  let liTop = isLinkedIn ? document : null;
  let liPane = isLinkedIn ? document : null;
  let liSkip = [];
  if (listId) {
    const re = new RegExp(`/jobs/view/(?:[^/?#]*-)?${listId}(?:[/?#]|$)`);
    const linksIn = (root) =>
      [...root.querySelectorAll('a[href*="/jobs/view/"]')].filter((a) => re.test(a.getAttribute("href") || ""));
    const outside = linksIn(document).filter((a) => !a.closest("li") && clean(a.textContent));
    const link = outside.find((a) => a.closest("h1, h2, h3")) || outside[0];
    // The nearest box around the title passing `test`, never one holding the
    // results list (its card for this same job).
    const around = (test) => {
      let box = link?.parentElement;
      for (let i = 0; i < 40 && box; i++, box = box.parentElement) {
        if (linksIn(box).some((a) => a.closest("li"))) return null;
        if (test(box)) return box;
      }
      return null;
    };
    liTop = around((b) => !!b.querySelector('a[href*="/company/"]'));
    liSkip = [link, liTop?.querySelector('a[href*="/company/"]')].filter(Boolean);
    liPane = around((b) => [...b.querySelectorAll("h1, h2, h3")].some((h) => /about the job/i.test(clean(h.textContent))));
    // Signed out (spec 056): no "About the job" heading, the pane's own
    // description block instead (MIRRORS guestDescription in linkedin.js).
    const guest = liPane ? null : around((b) => !!b.querySelector(".show-more-less-html__markup, .description__text"));
    const block = guest?.querySelector(".show-more-less-html__markup, .description__text");
    if (block) out.description = stripHtml(block.innerHTML).replace(/\s*(show more|show less)\s*$/i, "").slice(0, 12000);
    out.title = clean(link?.textContent).replace(/\s+with verification$/i, "");
    out.company = clean(liTop?.querySelector('a[href*="/company/"]')?.textContent);
    out.url = `https://www.linkedin.com/jobs/view/${listId}/`;
  }
  if (isLinkedIn && !listId) {
    const parts = clean(document.title)
      .split("|")
      .map((p) => clean(p).replace(/^\(\d+\)\s*/, "")) // drop "(3) " unread badge
      .filter((p) => p && !/^linkedin$/i.test(p));
    if (parts.length >= 2) {
      if (!out.title) out.title = parts[0];
      if (!out.company || out.company === "linkedin") out.company = parts[1];
    }
  }
  if (isLinkedIn) {
    // Location: the top card shows it as a standalone "City, ST" span.
    const CITY_ST = /^[A-Z][A-Za-z.'-]+(?: [A-Z][A-Za-z.'-]+){0,2},\s*[A-Z]{2}$/;
    if (!listId) {
      for (const el of document.querySelectorAll("span")) {
        // A whole span only ("Manager, IT" as the title is never the place).
        const t = clean(el.textContent);
        if (CITY_ST.test(t) && t !== out.title && t !== out.company) {
          out.location = t;
          break;
        }
      }
    } else if (liTop) {
      // A list page: the open job's top card only, piece by piece, never in
      // the title or company links ("Software Engineer, ML Platform" isn't a
      // place). A piece that is only a place wins, then one starting a line
      // with it ("Fernwick, QX · 1 day ago"). Mirrors placeIn() in linkedin.js.
      const pieces = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) {
            const t = clean(child.textContent);
            if (t) pieces.push(t);
          } else if (child.nodeType === 1 && !liSkip.includes(child)) walk(child);
        }
      };
      walk(liTop);
      const FIRST = /^([A-Z][A-Za-z.'-]+(?: [A-Z][A-Za-z.'-]+){0,2},\s*[A-Z]{2})(?=\s*(?:[·•|(–—-]|$))/;
      out.location = pieces.find((t) => CITY_ST.test(t)) || pieces.map((t) => FIRST.exec(t)?.[1]).find(Boolean) || "";
    }
    // Description: the real posting is under an "About the job" heading. Rather
    // than walk siblings (fragile — a job may nest an "Overview" sub-heading that
    // ends the walk early), take the surrounding section's text and SLICE from
    // "About the job" onward — that drops the top-card prefix while keeping every
    // sub-section — then trim any trailing LinkedIn sidebar noise.
    const h = liPane
      ? [...liPane.querySelectorAll("h1, h2, h3")].find((e) => /about the job/i.test(clean(e.textContent)))
      : null;
    if (h) {
      // Never wider than the pane.
      const scope =
        [h.closest("section"), h.parentElement?.parentElement].find((e) => e && liPane.contains(e)) ||
        (liPane === document ? document.body : liPane);
      const full = stripHtml(scope.innerHTML);
      const idx = full.search(/about the job/i);
      let desc = (idx >= 0 ? full.slice(idx) : full).replace(/^about the job\s*/i, "");
      desc = desc.split(
        /Set alert for similar jobs|People you can reach out to|Meet the hiring team|Unlock hiring insights|Similar jobs/i,
      )[0].trim();
      out.description = desc.slice(0, 12000);
    }
  }

  // A results heading ("312 Platform Engineer Jobs in Fernwick") is never a job title.
  const resultsHeading = (t) => /^\d[\d,]*\+?\s.*\bjobs\b/i.test(t.replace(/^\(\d+\)\s*/, ""));
  // Nor is a heading that is the page's own chrome ("Search Jobs", "Job
  // details"): MIRRORS src/extract/generic.js CHROME (spec 054: a Google
  // Careers results page saved as "Search Jobs").
  const CHROME = /^(jobs?|careers?|search|sign in|log ?in|home|welcome|indeed|linkedin|glassdoor|ziprecruiter|job details?|job search|search jobs|job description)\b/i;
  if (resultsHeading(out.title)) out.title = "";

  // 3) Headings / site name fallbacks (never on a LinkedIn list page, whose
  // headings are the results').
  // Only a heading the person can see (a hidden "old browser" dialog's isn't
  // the job), never the tab title (spec 044).
  const seenHeading = [...document.querySelectorAll("h1, .posting-headline h2")].find((h) => h.getClientRects().length && clean(h.innerText));
  if (!out.title && !listId)
    out.title = [clean(seenHeading?.innerText), ogTitle].find((t) => t && !resultsHeading(t) && !CHROME.test(t)) || "";
  // The careers site's own name ("Acme.jobs", "Acme Careers"), never the web
  // address or its first folder.
  if (!out.company && !listId) {
    out.company = clean(meta('meta[property="og:site_name"]'))
      .replace(/(\.jobs|\s+(careers?|jobs?))+$/i, "")
      .replace(/^(jobs?|careers?)$/i, "");
  }

  if (!out._via) out._via = isLinkedIn && out.title ? "linkedin" : "generic";

  // 4) Description fallback — the main content region. Skipped on LinkedIn,
  // where "main" is the whole feed (nav + Premium upsell), not the posting.
  if (!out.description && !isLinkedIn && !wdApply) {
    const main = document.querySelector(
      "[data-qa='job-description'], .posting-page, main, article, [class*='description' i], [class*='job' i]",
    );
    out.description = stripHtml(main?.innerHTML || document.body?.innerHTML || "").slice(0, 12000);
  }

  // 5) Remote + salary from visible text if still unknown. The salary scan is
  // skipped on LinkedIn — its noisy full-page text produced false hits (a stray
  // "$100"); better to leave pay blank than wrong.
  const bodyText = document.body?.innerText || "";
  // Only the job's own title and place say remote here (spec 053): a page's
  // text holds search filters and other jobs' cards ("Remote" on a results
  // list tagged an on-site job Remote). The app reads the posting's own
  // words ("This position is on-site", "Schedule Type: Hybrid") itself.
  if (/\bremote\b/i.test(out.title + " " + out.location)) out.is_remote = true;
  if (!out.salary_min && !isLinkedIn && !wdApply) {
    const m = bodyText.match(
      /\$\s?([\d,]{3,})(?:\s?(?:-|–|—|to)\s?\$?\s?([\d,]{3,}))?\s*(per hour|an hour|\/\s?hr|hourly|per year|a year|annually)?/i,
    );
    if (m) {
      const toN = (x) => (x ? Number(x.replace(/,/g, "")) : null);
      out.salary_min = toN(m[1]);
      out.salary_max = toN(m[2]);
      const p = (m[3] || "").toLowerCase();
      out.salary_period = /hour|hr/.test(p) ? "hourly" : /year|annual/.test(p) ? "yearly" : null;
    }
  }

  // If the user HIGHLIGHTED text on the page, trust that as the description —
  // the reliable escape hatch for sites we can't read structurally.
  const sel = (window.getSelection?.().toString() || "").trim();
  if (sel.length > 40) out.description = sel;
  return out;
}
