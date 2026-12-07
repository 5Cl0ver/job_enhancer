// Lever postings and their /apply pages (jobs.lever.co, spec 044): the
// posting header's title and categories (place, workplace type), and the
// company from the page title Lever writes as "<company> - <title>" — read
// around the exact title, never split at the first " - ". PURE (DOM only).
import { blockText, clean, nameAround, textFrom } from "./util.js";
import { workplaceWord } from "./workplace.js";

export const isLever = (host) => /(^|\.)lever\.co$/i.test(host);

export function extractLever(doc, url) {
  const title = textFrom(doc, [".posting-headline h2", ".posting-header h2", ".posting-headline h1"]);
  const cats = doc.querySelector(".posting-categories");
  const location = clean(cats?.querySelector(".location")?.textContent).replace(/\s*\/$/, "");
  const workplace = clean(cats?.querySelector(".workplaceTypes")?.textContent).replace(/\s*\/$/, "");
  const og = textFrom(doc, ['meta[property="og:title"]']) || clean(doc.querySelector("title")?.textContent);
  // The posting's own text blocks (an /apply page has none: its header is not a description).
  const blocks = [...doc.querySelectorAll("[data-qa='job-description'], .posting-requirements, [data-qa='closing-description']")];
  return {
    title,
    company: nameAround(og, title),
    location,
    description: blocks.map(blockText).filter(Boolean).join("\n\n"),
    is_remote: /\bremote\b/i.test(`${workplace} ${location}`),
    // The posting's own workplace type ("Hybrid"), kept as it is (spec 055).
    workplace: workplaceWord(workplace),
    url: url.replace(/\/apply\/?(\?.*)?$/, ""),
  };
}
