/**
 * A job site's name as a company (spec 054 D3), the same rule as the
 * server's `site_names`: "LinkedIn Jobs", "Indeed Careers" are a site's
 * listing, never an employer. An older Job Catcher saved them as the company;
 * such a copy can be folded into the real job with "Same job as…".
 */
const SITES =
  "linked\\s?in|indeed|glassdoor|zip\\s?recruiter|monster|dice|careerbuilder" +
  "|simply\\s?hired|handshake|wellfound|lensa|jobright|snagajob" +
  "|talent\\.com|adzuna|jooble|usajobs";
const BARE = new RegExp(`^(?:${SITES})(?:\\.[a-z]{2,3})?$`, "i");
const LISTING = new RegExp(
  `^(?:${SITES})(?:\\.[a-z]{2,3})?\\s*(?:[-–—|:·]\\s*)?(?:jobs?|careers?|job search)\\b`,
  "i",
);

/** A job site's name, bare ("LinkedIn") or as a listing ("LinkedIn Jobs"). */
export function isSiteName(company?: string | null): boolean {
  const c = (company ?? "").replace(/\s+/g, " ").trim();
  return !!c && (BARE.test(c) || LISTING.test(c));
}
