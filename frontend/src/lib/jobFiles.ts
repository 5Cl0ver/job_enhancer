/**
 * A job's own files, decided in one place (spec 052).
 *
 * - After an upload the new file is this job's at once: the saved job points
 *   at it and the list has it, without waiting for (or being undone by) a
 *   slower refetch. Two uploads at once each write their own part.
 * - The cover-letter list stays short: this job's letters, then the newest
 *   few, then "Show all".
 */
import type { QueryClient } from "@tanstack/react-query";
import type { ResumeRecord } from "@/hooks/useAI";
import type { CoverLetterItem } from "@/hooks/useCoverLetters";
import type { SavedJob } from "@/types/api";

/** Set some fields on one saved job, in every saved-jobs list in the cache. */
export function patchSavedJob(qc: QueryClient, savedJobId: string, patch: Partial<SavedJob>): void {
  qc.setQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] }, (rows) =>
    Array.isArray(rows) ? rows.map((sj) => (sj.id === savedJobId ? { ...sj, ...patch } : sj)) : rows,
  );
}

/** Put a just-uploaded résumé in the résumé list (or rename it in place). */
export function addResume(qc: QueryClient, out: { resume_id: string; filename: string }): void {
  qc.setQueryData<ResumeRecord[]>(["resumes"], (list) => {
    if (!list) return list;
    if (list.some((r) => r.id === out.resume_id)) {
      return list.map((r) => (r.id === out.resume_id ? { ...r, filename: out.filename } : r));
    }
    const made: ResumeRecord = {
      id: out.resume_id,
      user_id: "",
      filename: out.filename,
      mime_type: "",
      file_size_bytes: 0,
      is_active: false,
      document_id: null,
      uploaded_for_job: true,
      created_at: new Date().toISOString(),
    };
    return [made, ...list];
  });
}

/** Put a just-uploaded cover letter in the letter list (or update it in place). */
export function addLetter(
  qc: QueryClient,
  out: { id: string; filename: string },
  job: { listingId: string; title?: string; company?: string },
): void {
  qc.setQueryData<CoverLetterItem[]>(["cover-letters"], (list) => {
    if (!list) return list;
    const item: CoverLetterItem = {
      id: out.id,
      job_listing_id: job.listingId,
      job_title: job.title ?? "",
      company: job.company ?? "",
      created_at: new Date().toISOString(),
      file_name: out.filename,
    };
    return [item, ...list.filter((l) => l.id !== out.id)];
  });
}

/** How many other letters show before "Show all". */
export const RECENT_LETTERS = 8;

export interface LetterGroups {
  /** Written or uploaded for this job. */
  thisJob: CoverLetterItem[];
  /** The newest others (all of them once "Show all" is pressed). */
  others: CoverLetterItem[];
  /** Others left out until "Show all". */
  hidden: number;
}

/** The dropdown's letters: this job's first, then the newest others (the
 * picked one always stays in), newest first in each. */
export function groupLetters(
  letters: CoverLetterItem[],
  jobListingId: string,
  chosen: string,
  showAll: boolean,
): LetterGroups {
  const newest = [...letters].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const thisJob = newest.filter((l) => l.job_listing_id === jobListingId);
  const rest = newest.filter((l) => l.job_listing_id !== jobListingId);
  if (showAll || rest.length <= RECENT_LETTERS) return { thisJob, others: rest, hidden: 0 };
  const others = rest.slice(0, RECENT_LETTERS);
  const picked = rest.find((l) => l.id === chosen);
  if (picked && !others.includes(picked)) others.push(picked);
  return { thisJob, others, hidden: rest.length - others.length };
}
