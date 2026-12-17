/**
 * TanStack Query hooks for the answers Job Catcher keeps per past job (spec
 * 085 part C): "Reason for leaving", "Supervisor", "Supervisor's phone" and
 * "May we contact?", asked once per job of the user's résumé. Each row is
 * one job; the user can change an answer or forget the job's answers.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type FollowUpKind = "reason_leaving" | "supervisor" | "supervisor_phone" | "may_contact";

export interface WorkFollowUp {
  id: string;
  job_key: string;
  job_label: string;
  answers: Partial<Record<FollowUpKind, string>>;
  updated_at: string | null;
}

const KEY = ["work-follow-ups"];
const URL = "/v1/autofill/work-follow-ups";

export function useWorkFollowUps() {
  return useQuery<WorkFollowUp[]>({ queryKey: KEY, queryFn: () => api.get<WorkFollowUp[]>(URL), staleTime: 60_000 });
}

/** Change one job's answers ("" takes one back). */
export function useSaveWorkFollowUp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (row: { job_key: string; job_label: string; answers: Partial<Record<FollowUpKind, string>> }) => api.put<WorkFollowUp>(URL, row),
    onSuccess: (out) => qc.setQueryData<WorkFollowUp[]>(KEY, (rows) => (rows || []).map((r) => (r.id === out.id ? out : r))),
  });
}

/** Forget one job's answers: Job Catcher asks again next time. */
export function useForgetWorkFollowUp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`${URL}/${encodeURIComponent(id)}`),
    onSuccess: (_out, id) => qc.setQueryData<WorkFollowUp[]>(KEY, (rows) => (rows || []).filter((r) => r.id !== id)),
  });
}
