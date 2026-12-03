/**
 * Whether to tag a job "Remote" (spec 052). Hybrid wins over remote: a job
 * marked "(Hybrid)" in its title or location is never shown as Remote, even
 * when it was saved with the remote flag (jobs saved before the server read
 * this itself). Mirrors backend app/services/workplace.py for title/location.
 */

const HYBRID_TITLE =
  /[([]\s*hybrid\b|(?:^|\s)[-–—|,/]\s*hybrid\b|\bhybrid\s*[-–—|,/)\]]|\bhybrid\s*$|\bhybrid\s+(?:role|position|schedule|remote|work|working|onsite|on-site|in-office|opportunity)\b/i;
const HYBRID_LOCATION = /\bhybrid\b/i;

/** The title or location says the job is hybrid. */
export function saysHybrid(title?: string | null, location?: string | null): boolean {
  return HYBRID_TITLE.test(title ?? "") || HYBRID_LOCATION.test(location ?? "");
}

/** Show the Remote tag: flagged remote, and not marked hybrid. */
export function showsRemote(job: {
  is_remote?: boolean | null;
  title?: string | null;
  location?: string | null;
}): boolean {
  return !!job.is_remote && !saysHybrid(job.title, job.location);
}
