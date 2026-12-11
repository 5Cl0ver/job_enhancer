/**
 * TanStack Query hooks for Job Catcher (spec 019): the newest release, the
 * computers it's connected on, disconnecting one, and approving a Connect.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { FillHistory } from "@/lib/fillHistory";
import { accountTag, askHere, type HereJobCatcher } from "@/lib/jobCatcher";
import { useProfile } from "@/hooks/useProfile";

export interface JobCatcherRelease {
  version: string | null;
  notes: string;
  published_at: string | null;
  sha256: string | null;
  download_url: string;
  /** The oldest version still allowed to fill (spec 060); null = no block. */
  min_fill_version?: string | null;
}

export interface JobCatcherConnection {
  id: string;
  browser: string | null;
  version: string | null;
  /** Which Job Catcher holds it, once that one said hello (spec 041). */
  install_id?: string | null;
  created_at: string;
  last_used_at: string | null;
}

export interface JobCatcherInstall {
  /** One per browser profile (spec 034: computers told apart). */
  install_id?: string;
  version: string;
  browser: string | null;
  last_seen_at: string;
}

/** Job Catchers that said hello on this account (password sign-ins too). */
export function useJobCatcherInstalls(enabled = true) {
  return useQuery<JobCatcherInstall[]>({
    queryKey: ["job-catcher", "installs"],
    queryFn: () => api.get<JobCatcherInstall[]>("/v1/extension/installs"),
    enabled,
  });
}

/** The Job Catcher in this very browser, asked directly (spec 040); null
 * when there's none here or it's too old to say. Asked again on coming back
 * to the tab: someone who just removed an old copy and loaded a new one sees
 * the new version, not the old one for minutes (spec 041). It's a local
 * question, never the server. */
export function useJobCatcherHere() {
  // This app's account goes with the question (069 C), so Job Catcher says
  // whether it's on the same one (`account`).
  const email = useProfile().data?.email ?? "";
  return useQuery<HereJobCatcher | null>({
    queryKey: ["job-catcher", "here", email],
    queryFn: async () => askHere(1500, 2, await accountTag(email)),
    // The answer before the account was known stands until the new one comes.
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

export function useJobCatcherRelease() {
  return useQuery<JobCatcherRelease>({
    queryKey: ["job-catcher", "latest"],
    queryFn: () => api.get<JobCatcherRelease>("/v1/extension/latest"),
    staleTime: 10 * 60_000,
  });
}

/** What happened on each fill of the last 30 days, newest first, with totals
 * (spec 060). Counts only: a record never holds what was typed. */
export function useFillHistory() {
  return useQuery<FillHistory>({
    queryKey: ["job-catcher", "fill-records"],
    queryFn: () => api.get<FillHistory>("/v1/extension/fill-records"),
    staleTime: 60_000,
  });
}

export function useJobCatcherConnections() {
  return useQuery<JobCatcherConnection[]>({
    queryKey: ["job-catcher", "connections"],
    queryFn: () => api.get<JobCatcherConnection[]>("/v1/extension/tokens"),
  });
}

/** Disconnect one computer: its Job Catcher is signed out at once. */
export function useDisconnectJobCatcher() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/v1/extension/tokens/${encodeURIComponent(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["job-catcher", "connections"] }),
  });
}

/** Is this Connect code still waiting? (404 when it isn't.) */
export function useConnectStatus(code: string, enabled: boolean) {
  return useQuery({
    queryKey: ["job-catcher", "connect", code],
    queryFn: () =>
      api.post<{ status: string; expires_in: number }>("/v1/extension/connect/status", { code }),
    enabled: enabled && !!code,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useApproveConnect() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { code: string; proof: string }) =>
      api.post<{ status: string }>("/v1/extension/connect/approve", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["job-catcher", "connections"] }),
  });
}

export function useCancelConnect() {
  return useMutation({
    mutationFn: (code: string) => api.post("/v1/extension/connect/cancel", { code }),
  });
}
