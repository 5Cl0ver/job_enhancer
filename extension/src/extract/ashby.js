// Ashby job boards (jobs.ashbyhq.com, spec 044). Its JSON-LD names one
// country at most; the page's own data (window.__appData) has the places the
// posting shows — "North America", or a main place plus others — and its
// workplace type. Read only when that data is THIS posting (the board is a
// single-page app: after moving between jobs, the first page's data stays).
// PURE (DOM only).
import { clean, scriptJson, stripHtml } from "./util.js";
import { workplaceWord } from "./workplace.js";

export const isAshby = (host) => /(^|\.)ashbyhq\.com$/i.test(host);

export function extractAshby(doc, url) {
  const data = scriptJson(doc, "script:not([src])", "window.__appData");
  const post = data?.posting;
  if (!post?.id || !String(url).includes(post.id)) return null;
  const places = [post.locationName, ...(post.secondaryLocationNames || [])].map(clean).filter(Boolean);
  const location = [...new Set(places)].join("; ");
  return {
    title: clean(post.title),
    company: clean(data.organization?.name),
    location,
    description: stripHtml(post.descriptionHtml || ""),
    is_remote: /remote/i.test(post.workplaceType || "") || places.some((p) => /\bremote\b/i.test(p)),
    // Its own workplace type ("Hybrid", "OnSite"), kept as it is (spec 055).
    workplace: workplaceWord(post.workplaceType || ""),
    url: url.replace(/\/application\/?(\?.*)?$/, ""),
  };
}
