// "Save this job": a posting read off the page → the form the person checks
// (`Draft`) → what is sent to the app (spec 044, 055). Pure, so the whole
// chain (page → reader → this → server) is tested field by field
// (test/saves-055.spec.js with backend/tests/fixtures/job_saves_055.json).

export type Workplace = "" | "remote" | "hybrid" | "onsite";

export interface Draft {
  url: string;
  title: string;
  company: string;
  location: string;
  is_remote: boolean;
  /**
   * The page's own "Remote" / "Hybrid" / "On-site" field (spec 055), or the
   * person's choice; "" when neither said (the app then reads the posting's
   * words, and the page's remote flag, itself). A remote flag is never sent
   * as a stated workplace: a site's flag once tagged hybrid jobs Remote.
   */
  workplace: Workplace;
  salary_min: string;
  salary_max: string;
  salary_period: string;
  description: string;
}

/** What a page reader gives (extractJob / the panel's own reader). */
export interface ReadJob {
  url?: string;
  title?: string;
  company?: string;
  location?: string;
  is_remote?: boolean;
  workplace?: string;
  description?: string;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_period?: string | null;
  /** Read from the heading and the site's name only (no job data): check it. */
  guessed?: boolean;
  /** Which reader gave the title (extractJob): "generic" = a guess from headings. */
  _via?: string;
}

const WORKPLACES: Workplace[] = ["remote", "hybrid", "onsite"];

/** The page's own workplace field, or "". */
export function workplaceOfRead(job: ReadJob): Workplace {
  const w = (job.workplace || "") as Workplace;
  return WORKPLACES.includes(w) ? w : "";
}

/** What the form's Workplace choice shows: the field, else Remote when the page flagged it. */
export function workplaceShown(draft: Draft): Workplace {
  return draft.workplace || (draft.is_remote ? "remote" : "");
}

/** The form, filled from what the page reader read. */
export function draftFrom(job: ReadJob, tabUrl: string): Draft {
  return {
    url: job.url || tabUrl,
    title: job.title || "",
    company: job.company || "",
    location: job.location || "",
    is_remote: !!job.is_remote,
    workplace: workplaceOfRead(job),
    salary_min: job.salary_min ? String(job.salary_min) : "",
    salary_max: job.salary_max ? String(job.salary_max) : "",
    salary_period: job.salary_period || "",
    description: job.description || "",
  };
}

const num = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

/** What "Save" sends (POST /v1/saved-jobs/manual, through the background). */
export function payloadFrom(draft: Draft) {
  return {
    url: draft.url || "https://job.capture",
    title: draft.title.trim(),
    company: draft.company.trim(),
    location: draft.location.trim() || "Not specified",
    // The workplace chosen (or read) decides; without one, the page's flag.
    is_remote: draft.workplace ? draft.workplace === "remote" : draft.is_remote,
    workplace: draft.workplace || null,
    description: draft.description.trim() || null,
    salary_min: num(draft.salary_min),
    salary_max: num(draft.salary_max),
    salary_period: draft.salary_period || null,
  };
}

const WORKPLACE_SAYS: Record<string, string> = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" };

/** A saved job's workplace in words ("Hybrid"), or "" (unknown, or not read). */
export function workplaceSays(read?: string | null): string {
  return WORKPLACE_SAYS[read || ""] || "";
}
