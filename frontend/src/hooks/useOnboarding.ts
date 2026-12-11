/**
 * TanStack Query hooks for onboarding (spec 019 part B): how far the Welcome
 * got, and the Getting started checklist. The ticks come from the server, which
 * works them out from what the person actually has.
 */
import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useJobCatcherHere } from "@/hooks/useJobCatcher";
import { api } from "@/lib/api";

export type ChecklistKey =
  | "resume"
  | "profile"
  | "first_bot"
  | "job_catcher"
  | "first_job"
  | "email"
  | "claude";

export interface Onboarding {
  welcome: { step: number; done: boolean };
  checklist_hidden: boolean;
  /** `here`: ticked only because this browser has Job Catcher (spec 070 C),
   * not because it's connected to this account. */
  items: { key: ChecklistKey; done: boolean; required: boolean; here?: boolean }[];
  required_done: number;
  required_total: number;
  /** An AI used the connector in the last 30 days (spec 049 F). */
  ai_connected?: boolean;
}

export interface OnboardingChange {
  welcome_step?: number;
  welcome_done?: boolean;
  profile_reviewed?: boolean;
  checklist_hidden?: boolean;
}

const KEY = ["onboarding"];

/**
 * "Get Job Catcher" ticked once this browser has one (spec 070 C): the server
 * only knows a copy that signed in to this account, while the sidebar already
 * said "Job Catcher on 0.60.0" for one signed in elsewhere (or not yet).
 */
export function withJobCatcherHere(data: Onboarding, here: boolean): Onboarding {
  const item = data.items?.find((i) => i.key === "job_catcher");
  if (!here || !item || item.done) return data;
  return {
    ...data,
    items: data.items.map((i) => (i === item ? { ...i, done: true, here: true } : i)),
    required_done: Math.min(data.required_total, data.required_done + (item.required ? 1 : 0)),
  };
}

/** `pollMs`: keep checking (the Welcome's Job Catcher step waits for Connect). */
export function useOnboarding(pollMs?: number) {
  const q = useQuery<Onboarding>({
    queryKey: KEY,
    queryFn: () => api.get<Onboarding>("/v1/onboarding"),
    staleTime: 30_000,
    refetchInterval: pollMs,
  });
  const here = !!useJobCatcherHere().data;
  const data = useMemo(() => (q.data ? withJobCatcherHere(q.data, here) : q.data), [q.data, here]);
  return { ...q, data };
}

export function useUpdateOnboarding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: OnboardingChange) => api.patch<Onboarding>("/v1/onboarding", change),
    onSuccess: (state) => qc.setQueryData(KEY, state),
  });
}
