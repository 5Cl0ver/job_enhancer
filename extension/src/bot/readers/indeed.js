// Indeed's job search, read for the bot (spec 046, US3). PURE (DOM only).
//
// Indeed's own page data first (the job cards it embeds: mirrored onto the
// page by Job Catcher's bridge, or still in a <script>), as Job Catcher's
// posting reader does; then the cards on screen ([data-jk] / job_seen_beacon).
// The two are merged per job key, so a card's posted date fills the data's gap.
import { clean, scriptJson } from "../../extract/util.js";
import { countFrom, intParam, PAY, POSTED, pageShape, postingCapture, row, unique, withParam } from "./common.js";

export const site = "indeed";
const LIST = "#mosaic-provider-jobcards, #mosaic-jobResults, .jobsearch-ResultsList, ul.css-zu9cdh, [data-testid='jobsearch-ResultsList']";
const COUNT_AT = [".jobsearch-JobCountAndSortPane-jobCount", "[data-testid='jobsearch-JobCountAndSortPane-jobCount']", "h1"];
const PAGE_SIZE = 10;

const jobUrl = (jk, url) => new URL(`/viewjob?jk=${encodeURIComponent(jk)}`, url).href;

/** The job cards Indeed embeds in the page (bridge attribute, else <script>). */
function embeddedCards(doc) {
  const raw = doc.documentElement?.getAttribute?.("data-je-embedded");
  if (raw) {
    try {
      const cards = JSON.parse(raw)?.cards;
      if (Array.isArray(cards) && cards.length) return cards;
    } catch {
      /* fall through to the page's scripts */
    }
  }
  const data = scriptJson(doc, "script", 'mosaic-provider-jobcards"]');
  const results = data?.metaData?.mosaicProviderJobCardsModel?.results;
  return Array.isArray(results) ? results : [];
}

function payOf(card) {
  const snippet = clean(card.salarySnippet?.text || card.salarySnippet || "");
  if (snippet) return snippet;
  const es = card.extractedSalary || card.estimatedSalary;
  if (!es || !(es.min > 0 || es.max > 0)) return "";
  const n = (v) => `$${Number(v).toLocaleString("en-US")}`;
  const per = String(es.type || "yearly").toLowerCase().startsWith("hour") ? "an hour" : "a year";
  return es.max > 0 && es.max !== es.min ? `${n(es.min)} - ${n(es.max)} ${per}` : `${n(es.min || es.max)} ${per}`;
}

function fromData(card, url) {
  const jk = card.jobkey || card.jobKey;
  const title = card.title || card.displayTitle;
  if (!jk || !title) return null;
  return row({
    title,
    company: card.company,
    url: jobUrl(jk, url),
    place: card.formattedLocation,
    pay: payOf(card),
    posted: card.formattedRelativeTime || "",
  });
}

function fromCard(el, url) {
  const link = el.matches("a[data-jk]") ? el : el.querySelector("a[data-jk], a.jcs-JobTitle, h2 a");
  const jk = link?.getAttribute("data-jk") || el.getAttribute("data-jk") || (link && new URL(link.getAttribute("href") || "", url).searchParams.get("jk"));
  const title = clean(link?.querySelector("span[title]")?.getAttribute("title") || link?.textContent);
  if (!jk || !title) return null;
  const card = el.closest(".job_seen_beacon, .cardOutline, li, td.resultContent") || el;
  const text = (sel) => clean(card.querySelector(sel)?.textContent);
  const bits = [...card.querySelectorAll("[data-testid='attribute_snippet_testid'], .metadata, .salary-snippet-container")].map((n) => clean(n.textContent));
  return row({
    title,
    company: text("[data-testid='company-name'], .companyName, .company_location [class*='companyName']"),
    url: jobUrl(jk, url),
    place: text("[data-testid='text-location'], .companyLocation"),
    pay: bits.find((t) => PAY.test(t)) || "",
    posted: text("[data-testid='myJobsStateDate'], .date") || bits.find((t) => POSTED.test(t)) || "",
  });
}

/**
 * One results page: its rows, the next page's address (null on the last),
 * the count it shows, and whether it plainly holds results.
 * @param {Document} doc
 * @param {string} url
 */
export function readResults(doc, url) {
  const data = embeddedCards(doc).map((c) => fromData(c, url)).filter(Boolean);
  const shown = [...doc.querySelectorAll("a[data-jk], [data-jk]")].map((el) => fromCard(el, url)).filter(Boolean);
  const byUrl = new Map(shown.map((r) => [r.url, r]));
  // The page's data wins; a card on screen fills what it leaves out.
  const merged = data.map((r) => {
    const s = byUrl.get(r.url);
    if (!s) return r;
    const out = { ...r };
    for (const k of Object.keys(s)) if (!out[k] && s[k]) out[k] = s[k];
    return out;
  });
  const rows = unique([...merged, ...shown]);
  const total = countFrom(doc, COUNT_AT);
  const listed = !!doc.querySelector(LIST);
  const nextLink = doc.querySelector("a[data-testid='pagination-page-next'], a[aria-label='Next Page'], a[aria-label='Next']");
  const start = intParam(url, "start");
  let nextUrl = null;
  if (rows.length) {
    if (nextLink?.getAttribute("href")) nextUrl = new URL(nextLink.getAttribute("href"), url).href;
    // No link: by address, only after a full page (a short one is the last).
    else if (total != null && rows.length >= PAGE_SIZE && start + rows.length < total) nextUrl = withParam(url, "start", start + PAGE_SIZE);
  }
  return {
    rows,
    nextUrl,
    total,
    hasResults: (total != null && total > 0) || listed,
    shape: () => pageShape(doc, { has_count: total != null, has_list: listed }),
  };
}

export const readPosting = postingCapture;
