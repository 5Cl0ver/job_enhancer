// iCIMS (*.icims.com, spec 044). The posting is drawn inside a frame from the
// same site (…?in_iframe=1); the outer page holds only the careers shell and
// a tab title like "Employment Services - <district> - <title> - <id> in
// <city> | Careers", which is never read as the job. The frame's job data
// names the company and place; its JSON-LD title can be "UNAVAILABLE", so the
// title is the posting's own heading. PURE (DOM only).
import { blockText, clean, cleanLocation, parseSalaryText, textFrom } from "./util.js";

export const isIcims = (host) => /(^|\.)icims\.com$/i.test(host);

/** The posting's page address, without the frame's own switches. */
export function icimsUrl(url) {
  try {
    const u = new URL(url);
    for (const k of ["in_iframe", "mobile", "needsRedirect", "width", "height", "bga", "jun1offset", "hashed"]) u.searchParams.delete(k);
    u.hash = "";
    return u.href.replace(/\?$/, "");
  } catch {
    return url;
  }
}

/** The posting on an iCIMS page (the frame's document, or one that is the posting). */
export function extractIcims(doc, url) {
  const title = textFrom(doc, ["h1.iCIMS_Header", ".iCIMS_Header h1", ".iCIMS_JobHeaderGroup h1"]);
  if (!title) return null;
  return {
    title,
    company: "",
    // The job data has it; else the header's "Location(s)" field, its label
    // read apart (glued, it saved as "LocationsUS-OR-Maplewood").
    location: cleanLocation(headerField(doc, /^(job )?locations?$/i)),
    description: postingText(doc),
    is_remote: /\bremote\b/i.test(title),
    // The header's "Salary Range" (spec 056): never in the posting's text.
    ...headerPay(headerField(doc, /^(salary|pay|wage|compensation)( range)?$/i)),
    url: icimsUrl(url),
  };
}

/**
 * A header pay ("$71,799 - $98,936, depending on experience") as numbers.
 * Its period when it says one; else five-figure numbers are a year's (the
 * header names none), anything smaller is left out rather than guessed.
 */
export function headerPay(text) {
  const said = parseSalaryText(text);
  if (said) return said;
  const nums = [...clean(text).matchAll(/\$\s*([\d,]+(?:\.\d+)?)/g)].map((m) => Math.round(parseFloat(m[1].replace(/,/g, ""))));
  if (!nums.length || !nums.every((n) => Number.isFinite(n) && n >= 10000)) return {};
  return { salary_min: nums[0], salary_max: nums[1] ?? null, salary_period: "yearly" };
}

/**
 * The posting's own text (spec 054): each section's heading and its text
 * ("About Us", "Job Summary", …), never the header block above them (Job
 * Locations, ID, Company, Category, Posted Date) nor the Apply buttons below.
 */
function postingText(doc) {
  const content = doc.querySelector(".iCIMS_JobContent");
  if (!content) return "";
  const parts = [...content.querySelectorAll(".iCIMS_InfoField_Job, .iCIMS_InfoMsg_Job")].filter((el) => !el.parentElement?.closest(".iCIMS_InfoMsg_Job"));
  if (!parts.length) return blockText(content);
  return parts.map(blockText).filter(Boolean).join("\n\n");
}

/** A posting header field's value by its label ("Locations" → "US-OR-Maplewood"). */
function headerField(doc, label) {
  for (const el of doc.querySelectorAll(".iCIMS_JobHeaderTag, .iCIMS_JobHeaderGroup .header, .iCIMS_JobHeaderField")) {
    const name = el.querySelector(".field-label, dt") || (el.matches("dt") ? el : null);
    if (!name || !label.test(clean(name.textContent))) continue;
    const value = el.querySelector("dd") || name.nextElementSibling;
    const text = clean(value?.textContent || clean(el.textContent).slice(clean(name.textContent).length));
    if (text) return text;
  }
  return "";
}
