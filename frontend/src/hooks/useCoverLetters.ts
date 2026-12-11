/**
 * Cover letters (spec 031): the user's letters, and the one that goes with a
 * job. Claude writes them through the connector, or the user writes or pastes
 * their own (spec 040); the app shows, edits and picks them.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AI_WRITING_TIMEOUT_MS, api, withDeadline } from "@/lib/api";
import { SMART_BOOST_KEY } from "@/hooks/useSmartBoost";
import { addLetter, patchSavedJob } from "@/lib/jobFiles";

export interface CoverLetterItem {
  id: string;
  /** The job it was written for, if any. */
  job_listing_id: string | null;
  job_title: string;
  company: string;
  created_at: string;
  /** An uploaded letter's own file name (spec 042); null for a written one. */
  file_name?: string | null;
}

export function useCoverLetters() {
  return useQuery<CoverLetterItem[]>({
    queryKey: ["cover-letters"],
    queryFn: () => api.get<CoverLetterItem[]>("/v1/ai/cover-letters"),
    staleTime: 60_000,
  });
}

/** The cover letter for one saved job; null = none. */
export function useSetJobCoverLetter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ savedJobId, coverLetterId }: { savedJobId: string; coverLetterId: string | null }) =>
      api.put(`/v1/saved-jobs/${encodeURIComponent(savedJobId)}/cover-letter`, {
        cover_letter_id: coverLetterId,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["apply-run"] });
    },
  });
}

/** The user's own letter for one saved job (spec 040): it becomes the job's. */
export function useWriteJobCoverLetter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ savedJobId, text }: { savedJobId: string; text: string }) =>
      api.post<{ id: string }>(`/v1/saved-jobs/${encodeURIComponent(savedJobId)}/cover-letter/write`, { text }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cover-letters"] });
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["apply-run"] });
      // Saving again changes the job's own letter in place (spec 041): the
      // same id, new text, so every copy of it (one letter, a job's list) is old.
      qc.invalidateQueries({ queryKey: ["documents"] });
    },
  });
}

/**
 * Your own cover letter FILE for one job (spec 042): a PDF or Word file, kept
 * and attached as it is. It becomes the job's letter.
 */
export function useUploadJobCoverLetter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      savedJobId,
      file,
    }: {
      savedJobId: string;
      file: File;
      /** The job's listing, title and company, for the letter list. */
      job?: { listingId: string; title?: string; company?: string };
    }) => {
      const form = new FormData();
      form.append("file", file);
      return api.post<{ id: string; filename: string }>(
        `/v1/saved-jobs/${encodeURIComponent(savedJobId)}/cover-letter/upload`,
        form,
      );
    },
    onSuccess: (out, { savedJobId, job }) => {
      // This job's letter at once (spec 052), before the lists come back.
      patchSavedJob(qc, savedJobId, { cover_letter_id: out.id });
      if (job) addLetter(qc, out, job);
      qc.invalidateQueries({ queryKey: ["cover-letters"] });
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["apply-run"] });
      // Uploading again replaces the job's own file under the same id.
      qc.invalidateQueries({ queryKey: ["documents"] });
    },
  });
}

/** Your own cover letter in Me (spec 061, US9): a PDF, Word or .txt file,
 * for no job yet. Which job uses it is picked on the job's page. */
export function useUploadCoverLetter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return api.post<{ id: string; file_name: string | null }>("/v1/cover-letters/upload", form);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cover-letters"] }),
  });
}

export interface LetterDraft {
  text: string;
  /** "smart_boost": the AI wrote it; "template": a plain letter to fill in. */
  how: "smart_boost" | "template";
  note: string;
}

/** A first draft that needs no stories (spec 061, US9): Smart boost writes it
 * from the job and the Main résumé, else a template to fill in. */
export function useDraftCoverLetter() {
  const qc = useQueryClient();
  return useMutation({
    // An AI draft takes 5 to 30 seconds; one that never answers ends in a
    // plain error (spec 069 B), never a spinner forever.
    mutationFn: (savedJobId: string | null) =>
      withDeadline(
        (signal) =>
          api.post<LetterDraft>(
            "/v1/cover-letters/draft",
            savedJobId ? { saved_job_id: savedJobId } : {},
            { signal },
          ),
        AI_WRITING_TIMEOUT_MS,
        "Writing the draft took too long. Try again.",
      ),
    // One of today's AI letters may be spent: "N of 3 left" reads it again.
    onSettled: () => qc.invalidateQueries({ queryKey: SMART_BOOST_KEY }),
  });
}

/** Keep a letter you typed or finished from a draft. */
export function useSaveCoverLetter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => api.post<{ id: string }>("/v1/cover-letters", { text }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cover-letters"] }),
  });
}

/** A part in [brackets] still to fill in (the server refuses those too). */
export const hasBlanks = (text: string) => /\[[^\]\n]{2,}\]/.test(text);
