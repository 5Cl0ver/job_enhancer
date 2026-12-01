// The browser bot's pace and daily limits (spec 046, FR-011). PURE: no
// chrome.*, no clock or randomness of its own (both are passed in), so every
// rule here is unit-tested.
//
// - Waits: a minimum wait between results pages and between postings, never
//   below the safe floor whatever an order asks, with a little spread above it
//   (people don't read every page in exactly 8 s either). Defaults stay well
//   under normal browsing: 8–15 s a page, 6–12 s a posting.
// - Daily limits: postings opened per site per calendar day, counted across
//   runs (the store lives in chrome.storage), so two runs on one day share one
//   limit. A site at its limit stops for the day.

/** Per kind of wait: [default minimum, lowest minimum, highest minimum] (ms). */
export const WAIT_RANGES = {
  page: [8000, 5000, 60000],
  posting: [6000, 4000, 60000],
};
// Each wait's top: this many times its minimum (8 s → 15 s, 6 s → 12 s).
const SPREAD = { page: 15 / 8, posting: 2 };

/** Postings per site per day: [default, highest]. LinkedIn stays well under. */
export const DAILY_RANGES = {
  indeed: [40, 80],
  ziprecruiter: [40, 80],
  linkedin: [20, 30],
};
const DEFAULT_DAILY = [40, 80];
/**
 * Results pages per site per day, counted across runs and searches (empty
 * searches too). Not set by an order: fixed, safe, LinkedIn lowest.
 */
export const DAILY_PAGES = { indeed: 30, ziprecruiter: 30, linkedin: 10 };
const DEFAULT_DAILY_PAGES = 30;

/** The site's results-pages-per-day limit. */
export function dailyPageLimit(site) {
  return DAILY_PAGES[site] ?? DEFAULT_DAILY_PAGES;
}

/** Results pages per search: [default, highest]. */
export const PAGE_RANGES = { linkedin: [2, 3] };
const DEFAULT_PAGES = [3, 5];

function clampInt(value, low, high, fallback) {
  const n = Number(value);
  if (value == null || value === "" || !Number.isFinite(n)) return fallback;
  return Math.max(low, Math.min(high, Math.round(n)));
}

/**
 * The waits for one order: {page: [min, max], posting: [min, max]} in ms. The
 * order's own minimums count only inside the safe range.
 * @param {{min_wait_ms_page?: number, min_wait_ms_posting?: number}} order
 */
export function waitsFor(order = {}) {
  const out = {};
  for (const kind of ["page", "posting"]) {
    const [def, low, high] = WAIT_RANGES[kind];
    const min = clampInt(order?.[`min_wait_ms_${kind}`], low, high, def);
    out[kind] = [min, Math.round(min * SPREAD[kind])];
  }
  return out;
}

/**
 * One wait in [min, max].
 * @param {[number, number]} range
 * @param {() => number} rand  a number in [0, 1)
 */
export function waitMs([min, max], rand = Math.random) {
  const r = Math.min(Math.max(Number(rand()) || 0, 0), 0.999999);
  return Math.round(min + r * (max - min));
}

/** The site's postings-per-day limit from the order, inside its safe range. */
export function dailyLimit(site, order = {}) {
  const [def, high] = DAILY_RANGES[site] || DEFAULT_DAILY;
  return clampInt(order?.posting_limit, 0, high, def);
}

/** How many results pages to read for the order, inside its safe range. */
export function pageLimit(site, order = {}) {
  const [def, high] = PAGE_RANGES[site] || DEFAULT_PAGES;
  return clampInt(order?.page_limit, 1, high, def);
}

/** Today's key in the user's own time zone ("2026-11-30"). */
export function dayOf(now) {
  const d = new Date(now);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Postings opened on a site today.
 * @param {{day?: string, sites?: Record<string, number>} | null} store
 */
export function usedToday(store, site, now) {
  if (!store || store.day !== dayOf(now)) return 0;
  return Number(store.sites?.[site]) || 0;
}

/** Postings the site may still open today (0 = stop for the day). */
export function roomToday(store, site, limit, now) {
  return Math.max(0, limit - usedToday(store, site, now));
}

/**
 * The store after `n` more postings on the site. A new day starts from zero
 * (yesterday's counts are dropped, so the store never grows).
 */
export function countPosting(store, site, now, n = 1) {
  const day = dayOf(now);
  const sites = store?.day === day ? { ...(store.sites || {}) } : {};
  sites[site] = (Number(sites[site]) || 0) + n;
  return { day, sites };
}
