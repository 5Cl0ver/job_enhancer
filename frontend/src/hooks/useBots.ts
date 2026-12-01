/**
 * TanStack Query hooks for Job Bots (spec 046 E): bots, their runs, the jobs
 * they filtered out, site health, one-tap rule changes, offers learned from
 * skips, and the morning summary.
 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type {
  Bot,
  BotInput,
  BotRun,
  BotSetup,
  Drop,
  NotifyPrefs,
  Offer,
  RuleInput,
  SiteHealth,
  Today,
} from "@/lib/bots";

/** How often a live view asks for news while a run is working. */
export const LIVE_MS = 2500;

export function useBots() {
  return useQuery<Bot[]>({
    queryKey: ["bots"],
    queryFn: () => api.get<Bot[]>("/v1/bots"),
    // A working bot's card moves on by itself.
    refetchInterval: (q) =>
      q.state.data?.some((b) => b.status === "working" || b.status === "needs_you")
        ? 10_000
        : false,
  });
}

export function useBotHealth() {
  return useQuery<SiteHealth[]>({
    queryKey: ["bot-health"],
    queryFn: () => api.get<SiteHealth[]>("/v1/bots/health"),
  });
}

function useAfterBot() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["bots"] });
    qc.invalidateQueries({ queryKey: ["bot-run"] });
    qc.invalidateQueries({ queryKey: ["bot-offers"] });
  };
}

export function useCreateBot() {
  const after = useAfterBot();
  return useMutation({
    mutationFn: (data: BotInput) => api.post<Bot>("/v1/bots", data),
    onSuccess: after,
  });
}

export function useUpdateBot() {
  const after = useAfterBot();
  return useMutation({
    mutationFn: ({ id, ...data }: Partial<BotInput> & { id: string; paused?: boolean }) =>
      api.patch<Bot>(`/v1/bots/${id}`, data),
    onSuccess: after,
  });
}

/** Titles you'd be good at + the place, currency and résumé setup starts
 * from (049 B). For a résumé type, its own résumé. */
export function useBotSetup(trackId?: string | null) {
  const q = trackId ? `?resume_type_id=${encodeURIComponent(trackId)}` : "";
  return useQuery<BotSetup>({
    queryKey: ["bot-setup", trackId ?? null],
    queryFn: () => api.get<BotSetup>(`/v1/bots/title-suggestions${q}`),
    staleTime: 5 * 60_000,
  });
}

export function useDeleteBot() {
  const after = useAfterBot();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/v1/bots/${id}`),
    onSuccess: after,
  });
}

/** Start a run now; resolves with the run, for the live view. */
export function useStartBot() {
  const after = useAfterBot();
  return useMutation({
    mutationFn: (botId: string) => api.post<BotRun>(`/v1/bots/${botId}/runs`, {}),
    onSuccess: after,
  });
}

export function useStopBotRun() {
  const after = useAfterBot();
  return useMutation({
    mutationFn: (runId: string) => api.post<BotRun>(`/v1/bots/runs/${runId}/stop`, {}),
    onSuccess: after,
  });
}

/** A run's progress: polled while it's working, still once it's done. */
export function useBotRun(runId: string | undefined) {
  return useQuery<BotRun>({
    queryKey: ["bot-run", runId],
    queryFn: () => api.get<BotRun>(`/v1/bots/runs/${runId}`),
    enabled: !!runId,
    refetchInterval: (q) => (q.state.data?.status === "running" ? LIVE_MS : false),
  });
}

/** How many filtered-out jobs one "Show more" loads. */
export const DROPS_PAGE = 50;

/** One reason's filtered-out jobs, a page at a time (050 C). */
export function useBotDrops(runId: string | undefined, reason: string) {
  return useInfiniteQuery({
    queryKey: ["bot-drops", runId, reason],
    queryFn: ({ pageParam }) =>
      api.get<{ items: Drop[]; next: number | null }>(
        `/v1/bots/runs/${runId}/drops?reason=${encodeURIComponent(reason)}&limit=${DROPS_PAGE}&offset=${pageParam}`,
      ),
    initialPageParam: 0,
    getNextPageParam: (last: { next: number | null }) => last.next ?? undefined,
    enabled: !!runId,
  });
}

/** The user cleared a site's check: read it again. */
export function useContinueSite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (site: string) => api.post<SiteHealth>(`/v1/bots/health/${site}/continue`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bot-health"] });
      qc.invalidateQueries({ queryKey: ["bot-run"] });
      qc.invalidateQueries({ queryKey: ["bots"] });
    },
  });
}

/** One tap: change the rule that dropped a job, or make an offered rule. */
export function useRuleChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ botId, ...rule }: RuleInput & { botId: string }) =>
      api.post<Bot>(`/v1/bots/${botId}/rules`, rule),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bots"] });
      qc.invalidateQueries({ queryKey: ["bot-offers"] });
      // Level words live on the résumé type.
      qc.invalidateQueries({ queryKey: ["scout-tracks"] });
    },
  });
}

export function useOffers(botId: string | undefined) {
  return useQuery<Offer[]>({
    queryKey: ["bot-offers", botId],
    queryFn: () => api.get<Offer[]>(`/v1/bots/${botId}/offers`),
    enabled: !!botId,
  });
}

export function useToday(enabled = true) {
  return useQuery<Today>({
    queryKey: ["notify-today"],
    queryFn: () => api.get<Today>("/v1/notify/today"),
    enabled,
  });
}

export function useNotifyPrefs() {
  return useQuery<NotifyPrefs>({
    queryKey: ["notify-prefs"],
    queryFn: () => api.get<NotifyPrefs>("/v1/notify/prefs"),
  });
}

export function useSaveNotifyPrefs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<Pick<NotifyPrefs, "time" | "tz" | "push_on" | "email_on">>) =>
      api.put<NotifyPrefs>("/v1/notify/prefs", data),
    onSuccess: (p) => qc.setQueryData(["notify-prefs"], p),
  });
}
