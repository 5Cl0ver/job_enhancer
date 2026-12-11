/**
 * TanStack Query hooks for saved jobs and collections.
 */

import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { dateTimeText } from "@/lib/inboxChecks";
import { cleanJob } from "@/lib/text";
import type { SavedJob, Collection, StageChange } from "@/types/api";

// -------------------------
// Collections
// -------------------------

export function useCollections() {
  return useQuery<Collection[]>({
    queryKey: ["collections"],
    queryFn: () => api.get<Collection[]>("/v1/collections/"),
    staleTime: 5 * 60_000,
  });
}

export function useCreateCollection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; color?: string }) =>
      api.post<Collection>("/v1/collections/", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["collections"] }),
  });
}

export function useDeleteCollection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/v1/collections/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["collections"] });
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
    },
  });
}

// -------------------------
// Saved jobs
// -------------------------

export function useSavedJobs(params?: {
  collectionId?: string;
  pipelineStageId?: string;
  isArchived?: boolean;
}) {
  const qs = new URLSearchParams();
  if (params?.collectionId) qs.set("collection_id", params.collectionId);
  if (params?.pipelineStageId) qs.set("pipeline_stage_id", params.pipelineStageId);
  if (params?.isArchived) qs.set("is_archived", "true");

  return useQuery<SavedJob[]>({
    // No filter at all is one cache entry however it was asked for ({} or
    // nothing), so the whole list isn't downloaded twice by one page.
    queryKey: ["saved-jobs", qs.toString() ? params : undefined],
    queryFn: () => api.get<SavedJob[]>(`/v1/saved-jobs/?${qs.toString()}`),
    select: cleanSavedJobs,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

// At module level so the reference is stable and the work is only redone when
// the list changes.
function cleanSavedJobs(rows: SavedJob[]): SavedJob[] {
  return rows.map((sj) => {
    const listing = cleanJob(sj.job_listing);
    return listing === sj.job_listing ? sj : { ...sj, job_listing: listing };
  });
}

/** Check if a specific job listing is saved — returns the saved_job.id if so. */
export function useSavedJobId(jobListingId: string) {
  const { data, isError, refetch } = useSavedJobs();
  const match = data?.find((sj) => sj.job_listing_id === jobListingId);
  // Not known until the list is read: still loading, or it failed (a server
  // waking up). Never "not saved" then (spec 053: a saved job showed Save job);
  // a failure says so, with Retry.
  return {
    savedJobId: match?.id ?? null,
    savedJob: match ?? null,
    isLoading: data === undefined && !isError,
    isError: data === undefined && isError,
    retry: () => void refetch(),
  };
}

export function useSaveJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { job_listing_id: string; collection_id?: string; notes?: string; from_find?: boolean }) =>
      api.post<SavedJob>("/v1/saved-jobs/", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["saved-jobs"] }),
  });
}

/** Fix or confirm a saved job's title, company, place or link (kept on this
 * user's saved job; the posting itself never changes). */
export function useRenameJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      title?: string;
      company?: string;
      location?: string;
      apply_url?: string;
    }) => api.patch<SavedJob>(`/v1/saved-jobs/${id}/listing`, data),
    onSuccess: () => {
      for (const queryKey of [["saved-jobs"], ["tracker"], ["jobs"], ["job-source"], ["job-emails"]])
        qc.invalidateQueries({ queryKey });
    },
  });
}

export interface JobSource {
  origin: string | null;
  saved_at: string;
  collection: { id: string; name: string } | null;
  scout: {
    run_id: string;
    finding_id: string;
    source: string;
    search_name: string;
    fit_score: number;
    why_fit: string;
    gaps: string;
    found_at: string;
  } | null;
  email: {
    event_id: string;
    event_type: string;
    email_date: string | null;
    mail_link: string | null;
    mail_search_link: string | null;
  } | null;
}

/** Where a saved job came from: its collection, and the Scout search or email
 * behind it. Its own key (not under "saved-jobs": those caches are lists). */
export function useJobSource(savedJobId: string | null) {
  return useQuery<JobSource>({
    queryKey: ["job-source", savedJobId],
    queryFn: () => api.get<JobSource>(`/v1/saved-jobs/${savedJobId}/source`),
    enabled: !!savedJobId,
    staleTime: 60_000,
  });
}

export function useUpdateSavedJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      collection_id?: string | null;
      pipeline_stage_id?: string | null;
      track_id?: string | null;
      notes?: string | null;
      applied_at?: string | null;
      is_archived?: boolean;
    }) => api.patch<SavedJob>(`/v1/saved-jobs/${id}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["tracker"] });
      qc.invalidateQueries({ queryKey: ["job-source"] });
    },
  });
}

/**
 * Move a saved job into a collection (drag onto a folder, or "Move to"; spec
 * 043). Optimistic: the card leaves a list filtered to its old collection at
 * once, and comes back if the server says no.
 */
export function useMoveToCollection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, collectionId }: { id: string; collectionId: string | null }) =>
      api.patch<SavedJob>(`/v1/saved-jobs/${id}`, { collection_id: collectionId }),
    onMutate: async ({ id, collectionId }) => {
      await qc.cancelQueries({ queryKey: ["saved-jobs"] });
      const prev = qc.getQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] });
      for (const [key, rows] of prev) {
        if (!rows) continue;
        const only = (key[1] as { collectionId?: string } | undefined)?.collectionId;
        qc.setQueryData<SavedJob[]>(
          key,
          only && only !== collectionId
            ? rows.filter((sj) => sj.id !== id)
            : rows.map((sj) => (sj.id === id ? { ...sj, collection_id: collectionId } : sj)),
        );
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      ctx?.prev?.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["collections"] });
      qc.invalidateQueries({ queryKey: ["job-source"] });
    },
  });
}

/**
 * Toggle a saved job's "Applied" status — and undo it if you tapped it by
 * mistake. Sending `applied_at: null` clears it (the API's exclude_unset means
 * an explicit null really does reset the column).
 *
 * `stageId` optionally moves the pipeline stage in the same breath, so the
 * board and the list never disagree about whether you applied.
 */
export function useToggleApplied() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      applied,
      stageId,
    }: {
      id: string;
      applied: boolean;
      stageId?: string | null;
    }) =>
      api.patch<SavedJob>(`/v1/saved-jobs/${id}`, {
        applied_at: applied ? new Date().toISOString() : null,
        // Taking "applied" back is an Undo: the job's history says so (070 A).
        ...(stageId !== undefined
          ? { pipeline_stage_id: stageId, ...(applied ? {} : { stage_source: "undo" }) }
          : {}),
      }),
    // Optimistic: flip the badge instantly, roll back if the server disagrees.
    onMutate: async ({ id, applied, stageId }) => {
      await qc.cancelQueries({ queryKey: ["saved-jobs"] });
      const prev = qc.getQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] });
      const now = new Date().toISOString();
      qc.setQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] }, (old) =>
        old?.map((sj) =>
          sj.id === id
            ? {
                ...sj,
                applied_at: applied ? now : null,
                // Moved with it: its stage and "since" change now too (053).
                ...(stageId !== undefined && stageId !== sj.pipeline_stage_id
                  ? { pipeline_stage_id: stageId, last_stage_change: now }
                  : {}),
              }
            : sj,
        ),
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      ctx?.prev?.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: (_data, _err, { id }) => {
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["tracker"] });
      qc.invalidateQueries({ queryKey: stageHistoryKey(id) });
    },
  });
}

// -------------------------
// Where it's been (spec 070 A)
// -------------------------

export const stageHistoryKey = (id: string) => ["stage-history", id] as const;

/** The reader's time zone, for the history's sentences; none if unknown. */
function zone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

export function stageHistoryPath(id: string): string {
  const tz = zone();
  return `/v1/saved-jobs/${id}/history${tz ? `?tz=${encodeURIComponent(tz)}` : ""}`;
}

/** Every stage move of one job, newest first. */
export function useStageHistory(savedJobId: string | null | undefined) {
  return useQuery<StageChange[]>({
    queryKey: stageHistoryKey(savedJobId ?? ""),
    queryFn: () => api.get<StageChange[]>(stageHistoryPath(savedJobId!)),
    enabled: !!savedJobId,
  });
}

/** Where the job was before it was applied, from its history (newest
 * first): the from_stage of the newest move INTO `appliedStageId` that came
 * from a stage before Applied (or from no stage). A move into Applied from a
 * later stage (an Undo from Interview, a drag back) is skipped: going there
 * would take "applied" back to Interview. `undefined` when no such move, or
 * its stage is gone since. `orders` is each of the user's stages' sort order. */
export function stageBeforeAppliedIn(
  rows: StageChange[] | undefined,
  appliedStageId: string,
  orders: Map<string, number>,
): string | null | undefined {
  const applied = orders.get(appliedStageId);
  if (applied === undefined) return undefined;
  for (const r of rows ?? []) {
    if (r.from_name === null || r.to_stage_id !== appliedStageId) continue;
    const from = r.from_stage_id;
    if (from === null) return null; // from no stage: shown in the first
    const order = orders.get(from);
    if (order === undefined) return undefined; // that stage is gone
    if (order < applied) return from;
  }
  return undefined;
}

// The stage each job was in before it was marked applied here, so "Undo
// applied" puts it back there (spec 066). Kept while the app is open.
const stageBefore = new Map<string, string | null>();

export function rememberStageBeforeApplied(id: string, stageId: string | null) {
  stageBefore.set(id, stageId);
}

/** Where "Undo applied" puts a job back: the stage it was in when it was
 * marked applied here, else `fallback`. */
export function stageBeforeApplied(id: string, fallback: string | null): string | null {
  return stageBefore.has(id) ? (stageBefore.get(id) ?? null) : fallback;
}

/** Where "Undo applied" puts a job back, even after a reload (spec 070 A):
 * the stage it was in when marked applied here; else the stage the newest
 * move into Applied came from, read from its history; else `fallback` (the
 * first stage) when the history doesn't say. */
export function useStageBeforeApplied() {
  const qc = useQueryClient();
  return async (
    id: string,
    appliedStageId: string,
    orders: Map<string, number>,
    fallback: string | null,
  ): Promise<string | null> => {
    if (stageBefore.has(id)) return stageBefore.get(id) ?? null;
    try {
      const rows = await qc.fetchQuery({
        queryKey: stageHistoryKey(id),
        queryFn: () => api.get<StageChange[]>(stageHistoryPath(id)),
        staleTime: 0,
      });
      const from = stageBeforeAppliedIn(rows, appliedStageId, orders);
      if (from !== undefined) return from;
    } catch {
      // History not readable now: the first stage, as before.
    }
    return fallback;
  };
}

/** "Moved to Applied · Today, 9:14 AM", with Undo (spec 066). */
export function appliedToast(undo: () => void, at: string = new Date().toISOString()) {
  toast.success(`Moved to Applied · ${dateTimeText(at)}`, {
    action: { label: "Undo", onClick: undo },
  });
}

/** The path that deletes one saved job. */
export const savedJobPath = (id: string) => `/v1/saved-jobs/${id}`;

export function useUnsaveJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(savedJobPath(id)),
    // Optimistic: drop the card from every saved-jobs cache immediately so the
    // UI reacts the instant you click, then reconcile with the server.
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ["saved-jobs"] });
      const prev = qc.getQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] });
      qc.setQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] }, (old) =>
        old ? old.filter((sj) => sj.id !== id) : old,
      );
      return { prev };
    },
    onError: (_err, _id, ctx) => {
      // Put the card back if the delete failed.
      ctx?.prev?.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["tracker"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
}

/** Add a job found on an external site (FR-004a). */
export function useAddManualJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      url: string;
      title: string;
      company: string;
      location?: string;
      is_remote?: boolean;
      collection_id?: string;
      notes?: string;
    }) => api.post<SavedJob>("/v1/saved-jobs/manual", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["collections"] });
    },
  });
}
