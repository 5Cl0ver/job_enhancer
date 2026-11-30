// Dayforce job pages (jobs.dayforcehcm.com/…/jobs/<id>, spec 044): no JSON-LD
// and a tab title of "Job Details | Dayforce Jobs". The page's own data
// (Next.js __NEXT_DATA__) has the posting and the site's name ("<Company>
// Career", the extra word dropped). Read only when that data is THIS job:
// moving between jobs inside the site keeps the first page's data. A virtual
// job says so ("Virtual, United States") and is remote. PURE (DOM only).
import { clean, scriptJson, stripHtml } from "./util.js";

export const isDayforce = (host) => /(^|\.)dayforcehcm\.com$/i.test(host);

/** The posting id in a Dayforce address (…/jobs/19003, …/jobs/19003/apply/…). */
export function dayforceJobId(url) {
  return /\/jobs\/(\d+)(?:\/|$|\?)/.exec(String(url))?.[1] || "";
}

export function extractDayforce(doc, url) {
  const id = dayforceJobId(url);
  const data = scriptJson(doc, "script#__NEXT_DATA__");
  const queries = data?.props?.pageProps?.dehydratedState?.queries || [];
  const job = queries.map((q) => q?.state?.data).find((d) => d?.jobTitle && String(d.jobPostingId) === id);
  if (!id || !job) return null;
  const site = queries.find((q) => q?.queryKey?.[0] === "site-info")?.state?.data || {};
  const company = clean(site.candidateCorrespondenceClientName).replace(/\s+careers?$/i, "");
  const places = (job.postingLocations || []).map((l) => clean(l?.formattedAddress)).filter(Boolean);
  const virtual = !!job.hasVirtualLocation;
  const location = [virtual ? "Virtual" : "", places.join("; ")].filter(Boolean).join(", ");
  const content = job.jobPostingContent || {};
  return {
    title: clean(job.jobTitle),
    company,
    location,
    description: stripHtml([content.jobDescriptionHeader, content.jobDescription, content.jobDescriptionFooter].filter(Boolean).join("\n")),
    is_remote: virtual,
    url: url.replace(/\/apply(\/.*)?$/, "").replace(/\?.*$/, ""),
  };
}
