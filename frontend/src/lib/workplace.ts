/**
 * Remote, hybrid or on-site (spec 052, 053). The server reads it from the
 * posting's own words (`workplace`, backend app/services/workplace.py) —
 * "Schedule Type: Hybrid", "This position is located on-site" — and that
 * reading wins. A job read before 053 has none: then hybrid wins over remote
 * by its title or location (this file mirrors the server for those two).
 */

const HYBRID_TITLE =
  /[([]\s*hybrid\b|(?:^|\s)[-–—|,/]\s*hybrid\b|\bhybrid\s*[-–—|,/)\]]|\bhybrid\s*$|\bhybrid\s+(?:role|position|schedule|remote|work|working|onsite|on-site|in-office|opportunity)\b/i;
const HYBRID_LOCATION = /\bhybrid\b/i;

export type Workplace = "remote" | "hybrid" | "onsite";

type JobPlace = {
  is_remote?: boolean | null;
  title?: string | null;
  location?: string | null;
  workplace?: string | null;
};

/** The title or location says the job is hybrid. */
export function saysHybrid(title?: string | null, location?: string | null): boolean {
  return HYBRID_TITLE.test(title ?? "") || HYBRID_LOCATION.test(location ?? "");
}

/** Where the job is worked, or null when the posting doesn't say. */
export function workplaceOf(job: JobPlace): Workplace | null {
  const read = job.workplace;
  if (read === "remote" || read === "hybrid" || read === "onsite") return read;
  if (read === "unknown") return null;
  if (saysHybrid(job.title, job.location)) return "hybrid";
  return job.is_remote ? "remote" : null;
}

/** Show the Remote tag: the posting reads remote (never a hybrid one). */
export function showsRemote(job: JobPlace): boolean {
  return workplaceOf(job) === "remote";
}

/**
 * Where the job is, in full (spec 053): the states a remote posting is open
 * in, or every place a multi-city posting names, else its location.
 */
export function placeLine(
  job: JobPlace & { location: string; places?: string[]; remote_states?: string[] },
): string {
  const states = job.remote_states ?? [];
  if (states.length && workplaceOf(job) === "remote") {
    return `Remote in ${states.length} states: ${states.join(", ")}`;
  }
  if (job.places && job.places.length > 1) return job.places.join(" · ");
  return job.location;
}

export const WORKPLACE_LABEL: Record<Workplace, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
};

/**
 * Where, for a one-line row (spec 055): "Remote" for a remote job, else its
 * place and, when the posting says so, "Hybrid" or "On-site".
 */
export function whereParts(job: JobPlace & { location?: string | null }): string[] {
  const place = workplaceOf(job);
  if (place === "remote") return ["Remote"];
  return [job.location ?? "", place ? WORKPLACE_LABEL[place] : ""].filter(Boolean);
}
