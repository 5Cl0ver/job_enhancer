/**
 * Tie an email to the saved job it's really about (spec 013): "Same job as…"
 * on a job made from an email, and "It's one of my jobs" on an email update
 * the scan couldn't place. Both come with the user's saved jobs ranked,
 * likeliest first.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { DetectedEvent } from "@/hooks/useEmailAccount";

export interface JobOption {
  saved_job_id: string;
  title: string;
  company: string;
  location: string | null;
  stage: string | null;
  /** The emails point at this job. */
  likely: boolean;
}

export interface LinkUndo {
  target_id: string;
  events: { id: string; previous_stage_id: string | null }[];
  previous_stage_id: string | null;
  stage_moved: boolean;
  previous_applied_at: string | null;
}

export interface LinkResult {
  saved_job_id: string;
  job_listing_id: string;
  stage: string | null;
  undo: LinkUndo;
}

/** Where a picker's choices come from: a job made from an email, or an update. */
export type LinkSource = { job: string } | { event: string };

const optionsPath = (src: LinkSource) =>
  "job" in src
    ? `/v1/saved-jobs/${src.job}/link-options`
    : `/v1/email/events/${src.event}/link-options`;

/** The user's saved jobs, likeliest first; loaded only while the picker is open. */
export function useLinkOptions(src: LinkSource, enabled: boolean) {
  return useQuery({
    queryKey: ["link-options", src],
    queryFn: () => api.get<JobOption[]>(optionsPath(src)),
    enabled,
    staleTime: 30_000,
  });
}

function refresh(qc: ReturnType<typeof useQueryClient>) {
  for (const queryKey of [
    ["saved-jobs"],
    ["tracker"],
    ["jobs"],
    ["job-source"],
    ["job-emails"],
    ["email-events"],
    ["link-options"],
  ])
    qc.invalidateQueries({ queryKey });
}

/** "Same job as…": fold a job made from an email into the real one. */
export function useLinkJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, targetId }: { id: string; targetId: string }) =>
      api.post<LinkResult>(`/v1/saved-jobs/${id}/link`, {
        target_id: targetId,
      }),
    onSettled: () => refresh(qc),
  });
}

/** Undo "Same job as…": the copy comes back with its emails. */
export function useUnlinkJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, undo }: { id: string; undo: LinkUndo }) =>
      api.post<null>(`/v1/saved-jobs/${id}/unlink`, undo),
    onSettled: () => refresh(qc),
  });
}

/** "It's one of my jobs": put an update on a saved job and move its card.
 * Repeats of the same update go on the same job, so Undo can bring them all
 * back. Resolves to the lead and the repeats that were linked. */
export function useLinkEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      lead,
      repeats,
      savedJobId,
    }: {
      lead: DetectedEvent;
      repeats: DetectedEvent[];
      savedJobId: string;
    }) => {
      const body = { saved_job_id: savedJobId };
      const done = await api.post<DetectedEvent>(
        `/v1/email/events/${lead.id}/link`,
        body,
      );
      const linked: string[] = [];
      for (const r of repeats) {
        await api.post<DetectedEvent>(`/v1/email/events/${r.id}/link`, body);
        linked.push(r.id);
      }
      return { done, repeats: linked };
    },
    onSettled: () => refresh(qc),
  });
}

/** One email as it was before "Not this job" / "Wrong job" (066). */
export interface EventBefore {
  id: string;
  status: string;
  saved_job_id: string | null;
  match_evidence: string | null;
  previous_stage_id: string | null;
  applied_at: string | null;
  cleared_at: string | null;
  not_jobs: string[] | null;
}

/** What Undo sends back to put "Not this job" back exactly. */
export interface UnlinkUndo {
  job_id: string;
  stage_before: string | null;
  stage_after: string | null;
  events: EventBefore[];
}

/** One unlink's Undo: the email it was pressed on, and what it changed. */
export interface UnlinkStep {
  id: string;
  undo: UnlinkUndo;
}

/** Undo "It's one of my jobs", or "Not this job" / "Wrong job": the card goes
 * back and the update (with its repeats) is listed again. Resolves to the
 * lead and the steps that Undo (useUndoUnlink) puts back. */
export function useUnlinkEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      lead,
      repeats,
    }: {
      lead: string;
      repeats: string[];
    }) => {
      const steps: UnlinkStep[] = [];
      const one = async (id: string) => {
        const done = await api.post<DetectedEvent>(`/v1/email/events/${id}/unlink`, {});
        if (done.unlink_undo) steps.push({ id, undo: done.unlink_undo });
        return done;
      };
      // Repeats first: the lead's Undo is the one that moves the card back.
      for (const id of repeats) await one(id);
      const done = await one(lead);
      return { done, steps };
    },
    onSettled: () => refresh(qc),
  });
}

/** Undo "Not this job" / "Wrong job": every email and the job exactly as
 * they were (not a new link). Last step first. */
export function useUndoUnlink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (steps: UnlinkStep[]) => {
      for (const s of [...steps].reverse())
        await api.post<DetectedEvent>(`/v1/email/events/${s.id}/unlink/undo`, s.undo);
    },
    onSettled: () => {
      refresh(qc);
      for (const queryKey of [["email-new"], ["email-unseen"], ["actions-needs-you"]])
        qc.invalidateQueries({ queryKey });
    },
  });
}
