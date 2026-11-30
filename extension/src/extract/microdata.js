// schema.org JobPosting written as microdata (itemprop="title",
// itemprop="hiringOrganization" …) instead of JSON-LD — SmartRecruiters and
// many company sites (spec 044). The same contract as JSON-LD, so it's read
// just after it. PURE (DOM only).
import { blockText, clean, looksRemote } from "./util.js";

const prop = (root, name) => {
  const el = root.querySelector(`[itemprop="${name}"]`);
  if (!el) return "";
  return clean(el.getAttribute("content") ?? el.textContent);
};

/** The posting's microdata, or null when the page has none. */
export function extractMicrodata(doc, url) {
  const root = doc.querySelector('[itemtype*="schema.org/JobPosting" i]') || (doc.querySelector('[itemprop="title"][class*="job" i]') ? doc : null);
  if (!root) return null;
  const titleEl = root.querySelector('[itemprop="title"]');
  const title = clean(titleEl?.textContent || titleEl?.getAttribute("content"));
  if (!title) return null;
  const org = root.querySelector('[itemprop="hiringOrganization"]');
  const company = org ? prop(org, "name") || clean(org.getAttribute("content") || "") : "";
  const addr = root.querySelector('[itemprop="jobLocation"] [itemprop="address"], [itemprop="jobLocation"]');
  const location = addr
    ? [prop(addr, "addressLocality"), prop(addr, "addressRegion"), prop(addr, "addressCountry")].filter(Boolean).join(", ")
    : "";
  const desc = root.querySelector('[itemprop="description"]');
  return {
    title,
    company,
    location,
    description: desc ? blockText(desc) : "",
    is_remote: /telecommute/i.test(prop(root, "jobLocationType")) || looksRemote(title, location),
    url,
  };
}
