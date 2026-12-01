// What the bot reads from the page in its tab (spec 046). PURE (DOM only):
// the background injects dist/botpage.js, which hands this the live document,
// and the tests hand it saved pages. Each site's reader is its own module, so
// a site that changes breaks one reader, not the bot (FR-013).
//
// Every read looks for a site check FIRST: a check page is never read as
// results or a posting, and nothing on it is touched.
import { expandMore } from "../extract/expand.js";
import { detectCheck } from "./checks.js";
import { isLocal, onSite } from "./hosts.js";
import * as indeed from "./readers/indeed.js";
import * as linkedin from "./readers/linkedin.js";
import * as ziprecruiter from "./readers/ziprecruiter.js";

export const READERS = { indeed, ziprecruiter, linkedin };

/**
 * Read the page.
 *   what "results" → {check} | {rows, nextUrl, total, hasResults, shape?}
 *   what "posting" → {check} | {posting: {url, capture} | null}
 *   what "expand"  → {pressed: 0|1}: a posting's own "See more" (the only
 *                    thing the bot ever presses besides going to a page)
 * `shape` (the page's structure, no text) only comes when a page plainly has
 * results but no rows were read: the "not reading right" report.
 * @param {Document} doc
 * @param {string} url
 * @param {string} site
 * @param {"results"|"posting"|"expand"} what
 */
export function readPage(doc, url, site, what) {
  const reader = READERS[site];
  if (!reader) return { error: "no_reader" };
  const check = detectCheck(doc, url);
  if (check) return { check };
  if (what === "expand") return { pressed: expandMore(doc) };
  if (what === "posting") {
    try {
      return { posting: reader.readPosting(doc, url) };
    } catch {
      return { posting: null };
    }
  }
  let res;
  try {
    res = reader.readResults(doc, url);
  } catch {
    return { rows: [], nextUrl: null, total: null, hasResults: true, shape: { reader_threw: true } };
  }
  // Only links on the board's own https hosts: a row or next page pointing
  // anywhere else is dropped (a lab page's own links count for the tests).
  const ok = (link) => onSite(site, link, { local: isLocal(url) });
  const rows = res.rows.filter((r) => ok(r.url));
  const out = { rows, nextUrl: res.nextUrl && ok(res.nextUrl) ? res.nextUrl : null, total: res.total, hasResults: res.hasResults };
  if (!rows.length && res.hasResults) out.shape = res.shape();
  return out;
}
