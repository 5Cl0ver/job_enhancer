// LinkedIn's job search, read for the bot (spec 046, US10). PURE (DOM only).
// The bot only reads LinkedIn when the user turned it on (the server issues no
// LinkedIn search otherwise).
//
// A results card is anything that links to /jobs/view/<id>: signed-in lists
// (li[data-occludable-job-id], .job-card-container) and the public list
// (.base-card) alike. The card's own hooks are tried first, then its text
// pieces in order (company, then place), as Job Catcher's posting reader does.
import { clean } from "../../extract/util.js";
import { textPieces } from "../../extract/linkedin.js";
import { countFrom, intParam, LEVEL, PAY, POSTED, pageShape, postingCapture, row, unique, withParam } from "./common.js";

export const site = "linkedin";
const VIEW = /\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})(?:[/?#]|$)/;
const CARD = "li, [data-occludable-job-id], [data-job-id], .job-card-container, .base-card, .job-search-card";
const LIST = ".jobs-search-results-list, .scaffold-layout__list, .jobs-search__results-list, ul.jobs-search-results__list, [data-results-list-top-scroll-sentinel]";
const COUNT_AT = [".jobs-search-results-list__subtitle", ".results-context-header__job-count", ".jobs-search-results-list__title-heading", "h1", "small"];
const PAGE_SIZE = 25;

function jobId(href) {
  return VIEW.exec(href || "")?.[1] || null;
}

function titleOf(link) {
  // The visible title: a <strong>, or the part a screen reader doesn't read twice.
  const own = link.querySelector("strong, [aria-hidden='true']");
  const t = clean(own?.textContent || link.textContent);
  return t.replace(/\s+with verification$/i, "");
}

const first = (box, selectors) => {
  for (const sel of selectors) {
    const t = clean(box.querySelector(sel)?.textContent);
    if (t) return t;
  }
  return "";
};

function readCard(link, url) {
  const id = jobId(link.getAttribute("href"));
  const card = link.closest(CARD) || link.parentElement;
  const title = titleOf(link);
  if (!id || !title || !card) return null;
  const company = first(card, [".artdeco-entity-lockup__subtitle", ".job-card-container__primary-description", ".base-search-card__subtitle", ".job-card-container__company-name"]);
  const place = first(card, [".job-card-container__metadata-wrapper li", ".job-card-container__metadata-item", ".artdeco-entity-lockup__caption", ".job-search-card__location"]);
  const pieces = textPieces(card, [link]).filter((t) => t !== title && !/with verification$/i.test(t));
  const pay = first(card, [".job-search-card__salary-info", ".job-card-container__salary-info"]) || pieces.find((t) => PAY.test(t)) || "";
  const posted = clean(card.querySelector("time")?.textContent) || pieces.find((t) => POSTED.test(t) && t.length < 40) || "";
  const level = pieces.find((t) => LEVEL.test(t)) || "";
  const rest = pieces.filter((t) => t !== pay && t !== posted && t !== level && !/^(?:promoted|easy apply|viewed|actively reviewing|\d+ applicants?)$/i.test(t));
  return row({
    title,
    company: company || rest[0] || "",
    url: new URL(`/jobs/view/${id}/`, url).href,
    place: place || (company ? rest[0] : rest[1]) || "",
    pay,
    posted,
    level,
  });
}

/**
 * One results page: its rows, the next page's address (null on the last),
 * the count it shows, and whether it plainly holds results.
 * @param {Document} doc
 * @param {string} url
 */
export function readResults(doc, url) {
  const links = [...doc.querySelectorAll("a[href*='/jobs/view/']")];
  const rows = unique(links.map((a) => readCard(a, url)).filter(Boolean));
  const total = countFrom(doc, COUNT_AT);
  const listed = !!doc.querySelector(LIST);
  const start = intParam(url, "start");
  const more = rows.length > 0 && (total == null || start + rows.length < total);
  return {
    rows,
    nextUrl: more ? withParam(url, "start", start + PAGE_SIZE) : null,
    total,
    hasResults: (total != null && total > 0) || listed,
    shape: () => pageShape(doc, { has_count: total != null, has_list: listed }),
  };
}

export const readPosting = postingCapture;
