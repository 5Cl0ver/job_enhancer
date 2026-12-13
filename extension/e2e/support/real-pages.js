// Real application pages for the replay tests (spec 053).
//
// - test/real/<ats>-<letter>-<n>.html: PUBLIC pages saved from real job sites
//   (structure real, company and job text invented). The comment at the top
//   says the ATS and the address the page lived at.
// - test/real-private/*.json[.gz]: pages saved by "Save this page for testing"
//   (git-ignored: downloaded by the owner from Admin > Saved test pages).
//
// A page is replayed at its REAL address (so Job Catcher's per-site code runs
// as it does live), served from the file by Playwright; nothing reaches the
// real site, and every other request is refused.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { ROOT } from "./launch.js";

export const PUBLIC_DIR = join(ROOT, "test", "real");
export const PRIVATE_DIR = join(ROOT, "test", "real-private");

// What the page hid when it was saved stays hidden (its stylesheets aren't kept).
const HIDDEN_STYLE =
  "<style>[data-jec-hidden=display]{display:none!important}[data-jec-hidden=visibility]{visibility:hidden!important}</style>";

const bare = (u) => {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname}`;
  } catch {
    return "";
  }
};

/**
 * The public pages that say where they lived ("real-page ats=… url=…" at the
 * top), each as {name, ats, url, frames: [{url, html}]}. A page without that
 * line is used by its own tests only (it can't be served at its address).
 */
export function publicPages() {
  if (!existsSync(PUBLIC_DIR)) return [];
  return readdirSync(PUBLIC_DIR)
    .filter((f) => f.endsWith(".html"))
    .sort()
    .flatMap((f) => {
      const html = readFileSync(join(PUBLIC_DIR, f), "utf8");
      const m = /<!--\s*real-page ats=(\S+) url=(\S+)/.exec(html.slice(0, 2000));
      return m ? [{ name: f.replace(/\.html$/, ""), ats: m[1], url: m[2], frames: [{ url: m[2], html }] }] : [];
    });
}

/** The owner's private recordings (none in CI). */
export function privateRecordings() {
  if (!existsSync(PRIVATE_DIR)) return [];
  return readdirSync(PRIVATE_DIR)
    .filter((f) => /\.json(\.gz)?$/.test(f))
    .sort()
    .map((f) => {
      const raw = readFileSync(join(PRIVATE_DIR, f));
      const body = JSON.parse((f.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8"));
      // The top frame first; frames from other addresses after it.
      const frames = [...(body.frames || [])].sort((a, b) => (a.frameId || 0) - (b.frameId || 0)).map((fr) => ({ url: fr.url || body.url, html: fr.html, ...(fr.url ? {} : { blank: true }) }));
      return { name: f.replace(/\.json(\.gz)?$/, ""), ats: "recorded", url: frames[0]?.url || body.url, frames, recorded: body };
    });
}

/** The page's HTML ready to serve: hidden marks kept, inner frames pointed at their recordings. */
function served(html, frames) {
  // A recording never holds code (recording.js drops it); a hand-edited or
  // hostile file still gets none run here: scripts and on… handlers are cut.
  const inert = html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, "").replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  let out = inert.replace(/<head(\s[^>]*)?>/i, (h) => `${h}${HIDDEN_STYLE}`);
  if (out === inert) out = HIDDEN_STYLE + inert;
  return out.replace(/<iframe([^>]*?)\sdata-jec-src="([^"]*)"/gi, (all, before, src) => {
    const target = frames.find((f) => bare(f.url) && bare(f.url) === bare(src.replace(/&amp;/g, "&")));
    return target ? `<iframe${before} src="${target.url}" data-jec-src="${src}"` : all;
  });
}

/**
 * Serve one page (and its inner frames) at its real address in this browser
 * context; everything else on the web is refused. Returns an undo.
 * @param {import("@playwright/test").BrowserContext} context
 * @param {{frames: {url: string, html: string}[]}} page
 * @param {string} allow the fake server's address (always let through)
 */
export async function servePage(context, page, allow) {
  // A recording's blank inner frames (about:blank, saved with no address of
  // their own) never replace the page at its address.
  const byUrl = new Map();
  for (const f of page.frames) if (!(f.blank && byUrl.has(bare(f.url)))) byUrl.set(bare(f.url), f);
  const handler = async (route) => {
    const url = route.request().url();
    // The fake server, and Job Catcher's own pages (its side panel beside the page).
    if (url.startsWith(allow) || url.startsWith("chrome-extension://")) return route.continue();
    const hit = byUrl.get(bare(url));
    if (hit && route.request().resourceType() === "document") {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: served(hit.html, page.frames) });
    }
    return route.abort();
  };
  await context.route("**/*", handler);
  return () => context.unroute("**/*", handler);
}

/** One box's line in the result: the question, its kind, what Job Catcher did. */
export function boxLines(report) {
  const lines = [];
  for (const fr of report?.frames || []) {
    for (const f of fr.fields || []) lines.push(`${f.label} | ${f.kind}${f.options ? ` (${f.options})` : ""} | ${f.decision}`);
  }
  return lines;
}
