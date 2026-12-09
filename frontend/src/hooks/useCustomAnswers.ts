/**
 * TanStack Query hooks for the learn-as-you-go answer memory.
 * These power "My answers" (Me › Profile & answers), where the user sees every
 * answer Job Catcher kept, fixes a wrong one or deletes it.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface CustomAnswer {
  question_key: string;
  question_text: string;
  answer: string;
  updated_at?: string | null;
  /** Usage insights (My answers): how often autofill reused this answer. */
  use_count?: number;
  last_used_at?: string | null;
  /** "claude": learned from an answer Claude gave in Apply with Claude (spec 029). */
  source?: string | null;
  /** The choices the answer was picked from, when it came from a list (spec 060). */
  options?: string[] | null;
  /** The kind of box it was answered in ("select", "radio"…). */
  widget?: string | null;
  /** The site it was answered on. */
  host?: string | null;
  /** How many times the same question got the same answer. */
  seen_count?: number;
}

export function useCustomAnswers() {
  return useQuery<CustomAnswer[]>({
    queryKey: ["custom-answers"],
    queryFn: () => api.get<CustomAnswer[]>("/v1/users/me/custom-answers"),
    staleTime: 60_000,
  });
}

/** Upsert one answer (edit its text) — reuses the bulk PUT with a single item. */
export function useSaveCustomAnswer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: CustomAnswer) =>
      api.put<CustomAnswer[]>("/v1/users/me/custom-answers", { answers: [a] }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["custom-answers"] }),
  });
}

export function useDeleteCustomAnswer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (questionKey: string) =>
      api.delete(`/v1/users/me/custom-answers/${encodeURIComponent(questionKey)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["custom-answers"] }),
  });
}
