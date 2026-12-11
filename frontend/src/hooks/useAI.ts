/**
 * TanStack Query hooks for AI document generation and resume management.
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AI_WRITING_TIMEOUT_MS, api, uploadTimeoutMs, withDeadline } from "@/lib/api";
import type { GeneratedDocument } from "@/types/api";

export interface ResumeRecord {
  id: string;
  user_id: string;
  filename: string;
  mime_type: string;
  file_size_bytes: number;
  is_active: boolean;
  /** The big "everything" résumé Claude tailors from (spec 022). */
  is_master?: boolean;
  /** Set on a résumé made for one job (spec 022). */
  document_id?: string | null;
  /** Added on one job's page for that job (spec 042). */
  uploaded_for_job?: boolean;
  created_at: string;
  /** Upload answers (spec 050 B): this very file was already there (that one
   * is returned); the main résumé is another one, so ask before moving it. */
  already_had?: boolean;
  ask_master?: boolean;
}

/** Your résumés. Ones Claude made for one job (spec 022) are left out unless
 * `withMade`: they belong to that job, not to every picker. */
export function useResumes({ withMade = false }: { withMade?: boolean } = {}) {
  return useQuery<ResumeRecord[], Error, ResumeRecord[]>({
    queryKey: ["resumes"],
    queryFn: () => api.get<ResumeRecord[]>("/v1/ai/resumes"),
    staleTime: 5 * 60_000,
    select: withMade ? undefined : (list) => list.filter((r) => !r.document_id),
  });
}

export function useUploadResume() {
  const qc = useQueryClient();
  return useMutation({
    // Route through the shared api client so the upload gets the Supabase Bearer
    // token (the endpoint requires auth) and the correct API base URL. The client
    // passes FormData through untouched and omits the JSON Content-Type so the
    // browser sets the multipart boundary itself.
    // One that never answers ends in a plain error (spec 055), never a
    // spinner forever.
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return withDeadline(
        (signal) => api.post<ResumeRecord>("/v1/ai/resumes", form, { signal }),
        uploadTimeoutMs(file.size),
        "The upload took too long. Try again.",
      );
    },
    // A failed or cut-short upload may still have reached the server: the
    // list shows what's really there.
    onError: () => qc.invalidateQueries({ queryKey: ["resumes"] }),
    onSuccess: (resume) => {
      // In the list at once (spec 054), before (or without) the refetch.
      qc.setQueryData<ResumeRecord[]>(["resumes"], (list) =>
        list ? [resume, ...list.filter((r) => r.id !== resume.id)] : list,
      );
      qc.invalidateQueries({ queryKey: ["resumes"] });
      // A new resume changes every job's match score, and a new main one
      // its pieces (spec 050 B).
      qc.invalidateQueries({ queryKey: ["match"] });
      qc.invalidateQueries({ queryKey: ["resume-pieces"] });
    },
  });
}

export function useGenerateDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      resume_id: string;
      document_type: "resume" | "cover_letter";
      job_listing_id?: string;
    }) =>
      // The server answers within 75 seconds; one that never answers ends in
      // a plain error with Try again (spec 069 B), never a wait forever.
      withDeadline(
        (signal) => api.post<GeneratedDocument>("/v1/ai/generate", data, { signal }),
        AI_WRITING_TIMEOUT_MS,
        "That took too long, so we stopped waiting. Try again.",
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["documents"] }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["usage"] }),
  });
}

/**
 * Every document saved for a job — including résumés and cover letters Claude
 * wrote through the MCP connector (`save_draft`). Those land in the database
 * tagged with the job; this is how they reach the UI.
 */
export function useJobDocuments(jobListingId: string | null | undefined) {
  return useQuery<GeneratedDocument[]>({
    // Nested under ["documents"] on purpose: TanStack matches invalidations by
    // key prefix, so useGenerateDocument's invalidate reaches this list too.
    queryKey: ["documents", "by-job", jobListingId],
    queryFn: () =>
      api.get<GeneratedDocument[]>(
        `/v1/ai/documents?job_listing_id=${encodeURIComponent(jobListingId!)}`,
      ),
    enabled: !!jobListingId,
    staleTime: 30_000,
  });
}

export function useGeneratedDocument(docId: string | null) {
  return useQuery<GeneratedDocument>({
    queryKey: ["documents", docId],
    queryFn: () => api.get<GeneratedDocument>(`/v1/ai/documents/${docId}`),
    enabled: !!docId,
    staleTime: 60_000,
  });
}

export function useUpdateDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, edited_content }: { id: string; edited_content: string }) =>
      api.patch<GeneratedDocument>(`/v1/ai/documents/${id}`, { edited_content }),
    onSuccess: (doc) => {
      qc.setQueryData(["documents", doc.id], doc);
      // Edited text is shown by the per-job list too, so refresh those.
      qc.invalidateQueries({ queryKey: ["documents", "by-job"] });
    },
  });
}
