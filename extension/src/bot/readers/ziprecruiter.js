// ZipRecruiter's job search, read for the bot (spec 046, US3). PURE (DOM only).
//
// The page lists every result in its ItemList JSON-LD (name + the job's own
// link), and draws one card per result (article#job-card-…) anchored on
// ZipRecruiter's stable data-testid hooks (its classes are Tailwind utilities).
// The JSON-LD gives the links; each card, matched by title, adds the company,
// place, pay and posted date. Cards with a link of their own count too.
import { clean } from "../../extract/util.js";
import { countFrom, intParam, PAY, POSTED, pageShape, postingCapture, row, unique, withParam } from "./common.js";

export const site = "ziprecruiter";
const CARD = "article[id^='job-card-'], [data-testid='job-card']";
const LIST = "[data-testid='job-results'], .job_results, .jobList, article[id^='job-card-']";
const COUNT_AT = ["[data-testid='job-results-count']", "h1"];
const PAGE_SIZE = 20;

function listed(doc) {
  const out = [];
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try {
      data = JSON.parse(s.textContent);
    } catch {
      continue;
    }
    for (const list of [data, ...(Array.isArray(data?.["@graph"]) ? data["@graph"] : [])]) {
      if (list?.["@type"] !== "ItemList" || !Array.isArray(list.itemListElement)) continue;
      for (const item of list.itemListElement) {
        const name = clean(item?.name || item?.item?.name);
        const url = item?.url || item?.item?.url;
        if (name && typeof url === "string") out.push({ name, url });
      }
    }
  }
  return out;
}

function cardFacts(card, base) {
  const title = clean(card.querySelector("[data-testid='serp-job-card-title'] h2, [data-testid='job-card-title'], h2")?.textContent);
  const ps = [...card.querySelectorAll("p")].map((p) => clean(p.textContent)).filter(Boolean);
  const placeEl = card.querySelector("[data-testid='job-card-location']");
  const own = card.querySelector("a[href*='/Job/'], a[href*='/job/'], a[href*='jid=']");
  return {
    title,
    company: clean(card.querySelector("[data-testid='job-card-company']")?.textContent),
    place: clean(placeEl?.parentElement?.textContent || placeEl?.textContent).replace(/\s*[·•]\s*/g, " · "),
    pay: ps.find((t) => PAY.test(t)) || "",
    posted: ps.find((t) => POSTED.test(t) && t.length < 40) || "",
    url: own ? new URL(own.getAttribute("href"), base).href : "",
  };
}

/**
 * One results page: its rows, the next page's address (null on the last),
 * the count it shows, and whether it plainly holds results.
 * @param {Document} doc
 * @param {string} url
 */
export function readResults(doc, url) {
  const cards = [...doc.querySelectorAll(CARD)].map((c) => cardFacts(c, url)).filter((c) => c.title);
  const byTitle = new Map();
  for (const c of cards) if (!byTitle.has(c.title)) byTitle.set(c.title, c);
  const fromList = listed(doc).map(({ name, url: link }) => {
    const c = byTitle.get(name) || {};
    byTitle.delete(name);
    return row({ ...c, title: name, url: new URL(link, url).href });
  });
  // Cards the list left out, when they carry their own link.
  const extra = [...byTitle.values()].filter((c) => c.url).map((c) => row(c));
  const rows = unique([...fromList, ...extra]);

  const total = countFrom(doc, COUNT_AT);
  const has = !!doc.querySelector(LIST);
  const nextLink = doc.querySelector("link[rel='next'], a[rel='next'], a[title='Next Page'], a[aria-label='Next Page'], a[aria-label='Next page']");
  const page = intParam(url, "page") || 1;
  let nextUrl = null;
  if (rows.length) {
    if (nextLink?.getAttribute("href")) nextUrl = new URL(nextLink.getAttribute("href"), url).href;
    // No link: by address, only after a full page (a short one is the last).
    else if (total != null && rows.length >= PAGE_SIZE && page * PAGE_SIZE < total) nextUrl = withParam(url, "page", page + 1);
  }
  return {
    rows,
    nextUrl,
    total,
    hasResults: (total != null && total > 0) || has,
    shape: () => pageShape(doc, { has_count: total != null, has_list: has }),
  };
}

export const readPosting = postingCapture;
