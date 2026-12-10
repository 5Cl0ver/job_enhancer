/**
 * TanStack Query hooks for the Kanban pipeline tracker.
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { PipelineStage, SavedJob } from "@/types/api";
import { useSavedJobs } from "@/hooks/useSavedJobs";

export function usePipelineStages() {
  return useQuery<PipelineStage[]>({
    queryKey: ["pipeline-stages"],
    queryFn: () => api.get<PipelineStage[]>("/v1/pipeline-stages/"),
    staleTime: 5 * 60_000,
  });
}

export function useKanbanJobs() {
  return useSavedJobs({ isArchived: false });
}

export function useMoveJobStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ savedJobId, stageId }: { savedJobId: string; stageId: string | null }) =>
      api.post<SavedJob>("/v1/pipeline-stages/move", {
        saved_job_id: savedJobId,
        stage_id: stageId,
      }),
    onMutate: async ({ savedJobId, stageId }) => {
      await qc.cancelQueries({ queryKey: ["saved-jobs"] });
      // Update EVERY saved-jobs cache (the board's key includes filter params),
      // so the card moves the instant you drop it.
      const prev = qc.getQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] });
      // Moved now: "In Applied since" says today straight away, not the day
      // the job last moved (spec 053).
      const now = new Date().toISOString();
      qc.setQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] }, (old) =>
        old
          ? old.map((sj) =>
              sj.id === savedJobId
                ? { ...sj, pipeline_stage_id: stageId, last_stage_change: now }
                : sj,
            )
          : old,
      );
      return { prev };
    },
    onSuccess: (moved) => {
      // The server's own copy of the job (its times, applied_at).
      if (!moved?.id) return;
      qc.setQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] }, (old) =>
        old?.map((sj) =>
          sj.id === moved.id
            ? {
                ...sj,
                pipeline_stage_id: moved.pipeline_stage_id,
                last_stage_change: moved.last_stage_change,
                applied_at: moved.applied_at,
              }
            : sj,
        ),
      );
    },
    onError: (_err, _vars, ctx) => {
      ctx?.prev?.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["tracker"] });
    },
  });
}

type Placed = Pick<SavedJob, "id" | "pipeline_stage_id" | "applied_at">;

/** Put a job back exactly as it was: its stage and its applied date (a move
 * back before Applied clears the date, so it's sent with the stage). */
function useRestorePlace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (was: Placed) =>
      api.patch<SavedJob>(`/v1/saved-jobs/${was.id}`, {
        pipeline_stage_id: was.pipeline_stage_id,
        applied_at: was.applied_at,
      }),
    onMutate: async (was) => {
      await qc.cancelQueries({ queryKey: ["saved-jobs"] });
      const prev = qc.getQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] });
      qc.setQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] }, (old) =>
        old?.map((sj) =>
          sj.id === was.id
            ? { ...sj, pipeline_stage_id: was.pipeline_stage_id, applied_at: was.applied_at }
            : sj,
        ),
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      ctx?.prev?.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["tracker"] });
    },
  });
}

/**
 * Move a job to a stage the user picked (a drag on the board, the stage pill)
 * and say so: "Moved to Interview", with Undo back to the stage it was in and
 * the applied date it had (spec 066). A failed move says so, with Retry.
 */
export function useMoveWithUndo() {
  const moveJob = useMoveJobStage();
  const restore = useRestorePlace();
  const { data: stages } = usePipelineStages();
  const move = (job: Placed, stageId: string) => {
    // As it was before this move, for Undo.
    const was: Placed = { id: job.id, pipeline_stage_id: job.pipeline_stage_id, applied_at: job.applied_at };
    moveJob
      .mutateAsync({ savedJobId: job.id, stageId })
      .then(() => {
        const name = stages?.find((s) => s.id === stageId)?.name;
        toast.success(name ? `Moved to ${name}` : "Moved", {
          action: {
            label: "Undo",
            onClick: () =>
              restore.mutateAsync(was).catch(() => toast.error("Couldn't undo that. Try again.")),
          },
        });
      })
      .catch(() =>
        toast.error("Couldn't move that job. It's back where it was.", {
          action: { label: "Retry", onClick: () => move(was, stageId) },
        }),
      );
  };
  return { move, isPending: moveJob.isPending };
}

/** Toggle the "Contact Further" research flag — lives alongside the stage. */
export function useToggleResearchFlag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ savedJobId, flagged }: { savedJobId: string; flagged: boolean }) =>
      api.patch<SavedJob>(`/v1/saved-jobs/${savedJobId}`, { flagged_for_research: flagged }),
    onMutate: async ({ savedJobId, flagged }) => {
      await qc.cancelQueries({ queryKey: ["saved-jobs"] });
      // Flip it in EVERY saved-jobs cache so the card + Contact Further column
      // react the instant you click (the board's key includes filter params).
      const prev = qc.getQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] });
      qc.setQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] }, (old) =>
        old
          ? old.map((sj) =>
              sj.id === savedJobId ? { ...sj, flagged_for_research: flagged } : sj,
            )
          : old,
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      ctx?.prev?.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["saved-jobs"] }),
  });
}

/**
 * Mark a job as emailed (or clear it). Pass an ISO timestamp to record the
 * send, or null to un-mark. Optimistic so the ✉️ badge flips instantly.
 */
export function useToggleEmailed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ savedJobId, emailedAt }: { savedJobId: string; emailedAt: string | null }) =>
      api.patch<SavedJob>(`/v1/saved-jobs/${savedJobId}`, { emailed_at: emailedAt }),
    onMutate: async ({ savedJobId, emailedAt }) => {
      await qc.cancelQueries({ queryKey: ["saved-jobs"] });
      const prev = qc.getQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] });
      qc.setQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] }, (old) =>
        old
          ? old.map((sj) =>
              sj.id === savedJobId ? { ...sj, emailed_at: emailedAt } : sj,
            )
          : old,
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      ctx?.prev?.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["saved-jobs"] }),
  });
}

/** Reorder a stage column by patching its sort_order (used by the ◀ ▶ buttons). */
export function useUpdateStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, sort_order }: { id: string; sort_order: number }) =>
      api.patch<PipelineStage>(`/v1/pipeline-stages/${id}`, { sort_order }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pipeline-stages"] }),
  });
}

export function useCreateStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; color?: string }) =>
      api.post<PipelineStage>("/v1/pipeline-stages/", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pipeline-stages"] }),
  });
}

export function useDeleteStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/v1/pipeline-stages/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pipeline-stages"] });
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
    },
  });
}
