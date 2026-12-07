// LinkedIn detail-page extractor.
//
// LinkedIn is the hardest capture target: logged-in job pages render NO JSON-LD,
// and LinkedIn RANDOMIZES its CSS class names on every deploy (e.g. the job
// title sits in `<p class="_18f99264 d836b1ef …">`), so class selectors rot
// within days. The one thing that stays stable is the document <title>, which is
// always "Job Title | Company | LinkedIn". We parse that first, then use only
// markup-independent fallbacks (the /company/ link, an <h1>, the "About the job"
// heading) to fill gaps. PURE (DOM only) — unit-tested against a saved fixture.
//
// NOTE: the side panel's "Save the job on this page" uses a SEPARATE, inline
// copy of this logic in ../../panel/src/lib/extractPage.js (`extractJobFromPage`), because that
// function is injected into the page and must be self-contained (no imports).
// Keep the two in sync — if LinkedIn changes, both need the same fix.
import { textFrom, looksRemote, stripHtml } from "./util.js";

const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

/**
 * Parse "Job Title | Company | LinkedIn" from the tab title. Returns empty
 * strings for non-job pages ("Feed | LinkedIn") so we never save garbage.
 */
export function titleFromDocTitle(rawTitle) {
  let parts = clean(rawTitle)
    .split("|")
    .map((p) => clean(p).replace(/^\(\d+\)\s*/, "")) // drop the "(3) " unread badge
    .filter((p) => p && !/^linkedin( jobs)?$/i.test(p));
  // "Title · Company · Place | LinkedIn": the same three parts, dotted.
  if (parts.length === 1) parts = parts[0].split(/\s+·\s+/).map(clean).filter(Boolean);
  if (parts.length < 2) return { title: "", company: "", location: "" }; // not a job view
  // A third part is the place only when it reads like one.
  const place = parts.slice(2).map((p) => placeOf(p)).find(Boolean) || "";
  return { title: parts[0], company: parts[1], location: place };
}

/**
 * The job description: anchor on the "About the job" heading and slice the
 * surrounding section's text from there — that drops the top-card prefix while
 * keeping every sub-section (a job may nest "Overview"/"Requirements" headings
 * that a sibling-walk would stop at) — then trim trailing LinkedIn sidebar noise.
 */
export function descriptionFrom(doc) {
  const h = [...doc.querySelectorAll("h1, h2, h3")].find((e) =>
    /about the job/i.test(clean(e.textContent)),
  );
  if (!h) return "";
  // `doc` may be one pane (an element): never read past it.
  const inside = (e) => e && (doc.contains ? doc.contains(e) : true);
  const near = [h.closest("section"), h.parentElement?.parentElement].find(inside);
  const scope = near || doc.body || doc;
  const full = clean(scope.textContent || "");
  const idx = full.search(/about the job/i);
  let desc = (idx >= 0 ? full.slice(idx) : full).replace(/^about the job\s*/i, "");
  desc = desc.split(
    /Set alert for similar jobs|People you can reach out to|Meet the hiring team|Unlock hiring insights|Similar jobs/i,
  )[0].trim();
  return desc.slice(0, 12000);
}

// A results heading ("312 Platform Engineer Jobs in Fernwick") is a list, never a job.
const SEARCH_HEADING = /^\d[\d,]*\+?\s.*\bjobs\b/i;

/**
 * The job a LinkedIn list page (search, collections, recommended) has open in
 * its details pane: ?currentJobId=… names it. Null on a /jobs/view/ page.
 */
export function selectedJobId(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (/\/jobs\/view\//.test(u.pathname)) return null;
  const id = u.searchParams.get("currentJobId") || "";
  return /^\d{6,}$/.test(id) ? id : null;
}

/** A link to this job's own page: /jobs/view/<id>/ or /jobs/view/<title-at-company>-<id>?…, never a longer id. */
export const viewLink = (id) => new RegExp(`/jobs/view/(?:[^/?#]*-)?${id}(?:[/?#]|$)`);
const linksTo = (root, id) => {
  const re = viewLink(id);
  return [...root.querySelectorAll('a[href*="/jobs/view/"]')].filter((a) => re.test(a.getAttribute("href") || ""));
};

/**
 * A list page's details pane: the selected job's title is a link to its own
 * page. The result cards link there too, but sit in the list's <li>s — so a
 * link in a heading outside the list wins, then any link outside the list.
 * Returns the title link, or null (the pane shows another job, or none yet).
 */
function paneTitleLink(doc, id) {
  const outside = linksTo(doc, id).filter((a) => !a.closest("li") && clean(a.textContent));
  return outside.find((a) => a.closest("h1, h2, h3")) || outside[0] || null;
}

/**
 * The nearest box around the title link that passes `test`, never one so wide
 * it holds the results list (its card for this same job). Null if none. That
 * stop keeps it inside the pane, however deeply LinkedIn wraps it.
 */
function around(link, id, test) {
  let box = link.parentElement;
  for (let i = 0; i < 40 && box; i++, box = box.parentElement) {
    if (linksTo(box, id).some((a) => a.closest("li"))) return null;
    if (test(box)) return box;
  }
  return null;
}
const ABOUT = (box) => [...box.querySelectorAll("h1, h2, h3")].some((h) => /about the job/i.test(clean(h.textContent)));
const COMPANY = (box) => !!box.querySelector('a[href*="/company/"]');

/**
 * The signed-out layout's description block (its public markup, stable): on
 * the job's own page, and in the search page's details pane, which has no
 * "About the job" heading (spec 056). "" when there is none.
 */
const GUEST_DESC = ".show-more-less-html__markup, .description__text";
function guestDescription(root) {
  const desc = root.querySelector(GUEST_DESC);
  return desc ? stripHtml(desc.innerHTML).replace(/\s*(show more|show less)\s*$/i, "") : "";
}

/**
 * The signed-out job page (spec 044): its tab title is "<title> at <company>
 * — <place> | LinkedIn Jobs", never split for the job. Its top card's own
 * classes (public markup, stable) name each part.
 */
function extractGuest(doc, url) {
  const h1 = doc.querySelector("h1.top-card-layout__title, h1.topcard__title");
  if (!h1) return null;
  const title = clean(h1.textContent);
  const company = clean(doc.querySelector(".topcard__org-name-link, .topcard__flavor a[href*='/company/']")?.textContent);
  const location = [...doc.querySelectorAll(".topcard__flavor--bullet")]
    .map((s) => clean(s.textContent))
    .find((t) => t && !/applicant|ago\b/i.test(t)) || "";
  return {
    title,
    company,
    location,
    description: guestDescription(doc),
    is_remote: looksRemote(title, location),
    url,
  };
}

export function extractLinkedIn(doc, url) {
  const id = selectedJobId(url);
  if (id) return extractSelected(doc, id);
  const guest = extractGuest(doc, url);
  if (guest) return guest;
  const { title: docTitle, company: docCompany, location: docPlace } = titleFromDocTitle(
    doc.querySelector("title")?.textContent || "",
  );

  // Title/company: the <title> is authoritative; fall back to markup-independent
  // anchors (never the hashed classes).
  let title = docTitle || clean(textFrom(doc, ["h1"]));
  if (SEARCH_HEADING.test(title)) title = "";
  const org = doc.querySelector('a[href*="/company/"]');
  const company = docCompany || clean(org?.textContent || "");
  const h1 = doc.querySelector("h1");
  const location = placeNear(org, [org, h1].filter(Boolean), [title, company]) || docPlace;
  // The top card's own workplace pill ("On-site", "Hybrid", "Remote"), else
  // the title and place (spec 053). Never the whole page: its "Remote" search
  // filters and other jobs' cards tagged on-site jobs Remote.
  const pill = pillNear(org);
  const description = descriptionFrom(doc);
  return {
    title,
    company,
    location,
    description,
    is_remote: pill ? pill === "remote" : looksRemote(location, title) || SAYS_REMOTE.test(description),
    // The pill itself (spec 055): Hybrid and On-site are kept too.
    workplace: pill === "on-site" ? "onsite" : pill,
    url,
  };
}

const PILL = /^(remote|on-site|onsite|hybrid)$/i;
// The posting saying plainly that the role is remote ("This role is remote
// within the United States"); a passing mention never counts.
const SAYS_REMOTE =
  /\b(?:this|the)\s+(?:role|position|job)\s+is\s+(?:a\s+)?(?:fully\s+|100%\s+)?remote\b|\bfully\s+remote\b|#LI-Remote\b/i;

/**
 * The workplace pill in the top card around the company link: a piece of
 * text that is exactly "Remote", "On-site" or "Hybrid". "" when none. Widens
 * a step at a time, never as far as the "About the job" text.
 */
export function pillNear(org) {
  let box = org?.parentElement;
  for (let i = 0; i < 8 && box; i++, box = box.parentElement) {
    if (ABOUT(box)) return "";
    const hit = textPieces(box).find((t) => PILL.test(t));
    if (hit) return hit.toLowerCase() === "onsite" ? "on-site" : hit.toLowerCase();
  }
  return "";
}

/**
 * A search / collections page: the tab's <title> and <h1> describe the RESULTS
 * ("312 Platform Engineer Jobs in Fernwick"), so read the open posting's
 * details pane instead, and save its own /jobs/view/ address rather than the
 * search's. Everything comes from that pane: when it shows another job (or
 * hasn't loaded), nothing is read — never the heading, never another job's
 * text under this job's address. The user fills in what's missing.
 */
function extractSelected(doc, id) {
  const url = `https://www.linkedin.com/jobs/view/${id}/`;
  const link = paneTitleLink(doc, id);
  if (!link) return { title: "", company: "", location: "", description: "", is_remote: false, url };
  let title = clean(link.textContent).replace(/\s+with verification$/i, "");
  if (SEARCH_HEADING.test(title)) title = "";
  // The top card: the nearest box around the title that holds the company link.
  const top = around(link, id, COMPANY);
  const org = top?.querySelector('a[href*="/company/"]') || null;
  const company = clean(org?.textContent || "");
  const location = top ? placeIn(top, [link, org], [title, company]) : "";
  // The pane: the nearest box around the title holding "About the job" (the
  // signed-in layout), else the signed-out one's description block.
  const pane = around(link, id, ABOUT);
  const guest = pane ? null : around(link, id, (box) => !!box.querySelector(GUEST_DESC));
  // The pane's own workplace pill (spec 055), as on the job's own page.
  const pill = org ? pillNear(org) : "";
  return {
    title,
    company,
    location,
    description: pane ? descriptionFrom(pane) : guest ? guestDescription(guest) : "",
    is_remote: pill ? pill === "remote" : looksRemote(location, title),
    workplace: pill === "on-site" ? "onsite" : pill,
    url,
  };
}

/**
 * Location on a job's own page: the top card around the company link, piece
 * by piece (see placeIn), never its whole text — that ran the title's last
 * words into the place ("Support Services Fernwick, QX"). Widens a step at a
 * time, never as far as the "About the job" text. Best-effort: the save only
 * needs title + company, so a miss here is harmless.
 */
function placeNear(org, skip, known) {
  let box = org?.parentElement;
  for (let i = 0; i < 8 && box; i++, box = box.parentElement) {
    if (ABOUT(box)) return "";
    const place = placeIn(box, skip, known);
    if (place) return place;
  }
  return "";
}

const PLACE = "[A-Z][A-Za-z.'-]+(?:\\s[A-Z][A-Za-z.'-]+){0,2},\\s*[A-Z]{2}";
const PLACE_ONLY = new RegExp(`^(${PLACE})$`);
// "Fernwick, QX · 1 day ago": the place, then a separator or nothing.
const PLACE_FIRST = new RegExp(`^(${PLACE})(?=\\s*(?:[·•|(–—-]|$))`);
// Places LinkedIn writes in full: "Fernwick, Quexo, United States",
// "United States", "Greater Fernwick Area", "Fernwick Metropolitan Area".
const PLACE_WIDE =
  /^((?:[A-Z][A-Za-z.' -]+,\s*){0,2}(?:United States|Canada|United Kingdom)|(?:Greater\s)?[A-Z][A-Za-z.' -]+?\s(?:Metropolitan\s|Metro\s)?Area)(?=\s*(?:\([^)]*\))?\s*$)/;
// Top-card pieces run together with dots: "Acme · Fernwick, QX · 2 days ago".
const DOTS = /\s*[·•|]\s*/;

/** The place a piece of text starts with, or "". */
function placeOf(text) {
  const t = clean(text);
  return PLACE_ONLY.exec(t)?.[1] || PLACE_FIRST.exec(t)?.[1] || PLACE_WIDE.exec(t)?.[1]?.trim() || "";
}

/**
 * The text pieces of a box, one per text node, leaving out what's inside
 * `skip` (the title and company links): a title like "Software Engineer, ML
 * Platform" or "Manager, IT" is never read as a place, nor run into one
 * ("WelderFernwick, QX").
 */
export function textPieces(box, skip = []) {
  const out = [];
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const t = clean(child.textContent);
        if (t) out.push(t);
      } else if (child.nodeType === 1 && !skip.includes(child)) walk(child);
    }
  };
  walk(box);
  return out;
}

/**
 * A top card's place ("Fernwick, QX"). Each piece is split at its dots
 * ("Title · Company · Fernwick, QX"), and a part that IS the title or the
 * company (`known`) is never read. A part that is only a place wins, then one
 * that starts with it ("Fernwick, QX (Hybrid)"), then a place written in full.
 * A place is never found in the middle of text, so a title's last words never
 * join it.
 */
export function placeIn(top, skip = [], known = []) {
  const not = new Set(known.map((k) => clean(k).toLowerCase()).filter(Boolean));
  const parts = textPieces(top, skip)
    .flatMap((t) => t.split(DOTS))
    .map(clean)
    .filter((t) => t && !not.has(t.toLowerCase()));
  for (const t of parts) if (PLACE_ONLY.test(t)) return t;
  for (const t of parts) {
    const m = PLACE_FIRST.exec(t);
    if (m) return m[1];
  }
  for (const t of parts) {
    const m = PLACE_WIDE.exec(t);
    if (m) return m[1].trim();
  }
  return "";
}
