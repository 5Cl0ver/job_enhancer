// The pages seen lately in this browser (spec 054 D4), for "Report a
// problem": a report is about the page the person picks, by default the one
// beside the panel. A tester writes up an earlier page later; it once went
// in with whatever tab happened to be open (many reports said SuccessFactors).
//
// Only each page's site and path (never its query) and its tab title, kept in
// chrome.storage.session (gone when the browser closes), newest first. Only
// the place of the picked page is ever sent; the titles stay in the panel.
//
// Pure, so it's unit-tested (test/recent-pages.spec.js).

export const RECENT_PAGES_MAX = 8;
export const RECENT_PAGES_KEY = "je_recent_pages";
const TITLE_MAX = 120;

/**
 * The list with this page first (moved up when it was already there).
 * @param {{place: string, title: string}[]} list
 * @param {{place: string, title?: string}} page  place: placeOf(url); "" is skipped
 */
export function addRecentPage(list, page, max = RECENT_PAGES_MAX) {
  const place = String(page?.place || "");
  const before = Array.isArray(list) ? list.filter((p) => p && p.place) : [];
  if (!place) return before.slice(0, max);
  const title = String(page.title || "").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  return [{ place, title }, ...before.filter((p) => p.place !== place)].slice(0, max);
}

/**
 * A page's choice in "Which page is it about?" (spec 056 D3): its title and
 * its path, so pages that share one title (every page of a one-page app,
 * like Job Enhancer's own) can be told apart. "Job Enhancer (/me/profile)".
 * @param {{place: string, title?: string}} page
 */
export function pageChoiceLabel(page) {
  const place = String(page?.place || "");
  const slash = place.indexOf("/");
  const path = slash >= 0 ? place.slice(slash) : "";
  const title = String(page?.title || "").trim();
  if (!title) return place;
  return path && path !== "/" ? `${title} (${path})` : `${title} (${place})`;
}

/** Was this place seen lately (so a report may name it)? */
export function isRecentPlace(list, place) {
  return !!place && Array.isArray(list) && list.some((p) => p?.place === place);
}
