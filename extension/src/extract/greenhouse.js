// Greenhouse job boards (job-boards.greenhouse.io / boards.greenhouse.io,
// spec 044): no JSON-LD on the page. The title is the posting's heading, the
// place its job__location line, and the company the end of the page's own
// "Job Application for <title> at <company>" — read around the exact title,
// so a title with " - " in it is never cut in two. PURE (DOM only).
import { blockText, clean, nameAround, textFrom } from "./util.js";

export const isGreenhouse = (host) => /(^|\.)greenhouse\.io$/i.test(host);

export function extractGreenhouse(doc, url) {
  const title = textFrom(doc, [".job__title h1", "h1.section-header", ".app-title", "h1"]);
  const company =
    clean(doc.querySelector(".company-name")?.textContent).replace(/^at\s+/i, "") ||
    nameAround(doc.querySelector("title")?.textContent, title);
  const location = textFrom(doc, [".job__location", ".location"]);
  return {
    title,
    company,
    location,
    description: blockText(doc.querySelector(".job__description, #content .body, #content")),
    is_remote: /\bremote\b/i.test(location),
    url,
  };
}
