/**
 * TanStack Query hooks for the assistant (spec 048 B): what a connected AI
 * asked for that waits for your OK, Confirm / Decline, what needs you, and
 * the Ask bar's lists (your jobs, bots, résumé types and places).
 */
import { useMemo } from "react";
import { useMatch as useRouteMatch } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { tagTwins, type AskBot, type AskData, type AskJob } from "@/lib/ask";
import { useBots } from "@/hooks/useBots";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { useTracks } from "@/hooks/useScout";
import { useIsPhone } from "@/hooks/useIsPhone";
import type { Bot, BotPlace } from "@/lib/bots";
import type { SavedJob } from "@/types/api";

/** One request waiting for the user's OK (GET /v1/actions/pending). */
export interface PendingCard {
  confirm_id: string;
  action: string;
  summary: string;
  status: string;
  created_at: string;
  expires_at: string;
  confirmed_at: string | null;
  via: string | null;
}

export interface NeedsYouItem {
  kind: "apply" | "site_check" | "results" | "email" | "confirm";
  title: string;
  detail: string;
  run_id?: string;
  site?: string;
  count?: number;
  confirm_id?: string;
  expires_at?: string;
}

export const PENDING_KEY = ["actions-pending"] as const;
export const NEEDS_YOU_KEY = ["actions-needs-you"] as const;

export function usePending() {
  return useQuery<PendingCard[]>({
    queryKey: PENDING_KEY,
    queryFn: () => api.get<PendingCard[]>("/v1/actions/pending"),
    // An AI can ask at any moment: look every 30 seconds.
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
}

export function useNeedsYou(enabled = true) {
  return useQuery<{ count: number; items: NeedsYouItem[] }>({
    queryKey: NEEDS_YOU_KEY,
    queryFn: () => api.get<{ count: number; items: NeedsYouItem[] }>("/v1/actions/needs-you"),
    enabled,
    staleTime: 15_000,
  });
}

/** "app" on a computer, "phone" on a phone: kept on the row (the audit log). */
export function useVia(): "app" | "phone" {
  return useIsPhone() ? "phone" : "app";
}

function useAnswer(verb: "confirm" | "decline") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, via }: { id: string; via: "app" | "phone" | "panel" }) =>
      api.post<PendingCard & { result?: unknown; already?: boolean }>(
        `/v1/actions/${verb}/${id}`,
        { via },
      ),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: PENDING_KEY });
      qc.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
      if (verb === "confirm") {
        // Whatever it changed (a job marked applied, a fact) shows everywhere.
        qc.invalidateQueries({ queryKey: ["saved-jobs"] });
        qc.invalidateQueries({ queryKey: ["profile-facts"] });
        qc.invalidateQueries({ queryKey: ["tracker"] });
      }
    },
  });
}

export const useConfirmAction = () => useAnswer("confirm");
export const useDeclineAction = () => useAnswer("decline");

// ------------------------------------------------------------- Ask data --

function placeText(p: BotPlace | null): string | null {
  if (!p) return null;
  return p.text?.trim() || [p.city, p.region].filter(Boolean).join(", ") || null;
}

export function askBot(b: Bot): AskBot {
  const running = b.last_run?.status === "running";
  return {
    id: b.id,
    name: b.name,
    working: b.status === "working" && running,
    runId: running ? b.last_run!.id : null,
  };
}

export function askJob(sj: SavedJob): AskJob {
  return {
    savedJobId: sj.id,
    listingId: sj.job_listing_id,
    title: sj.job_listing?.title ?? "",
    company: sj.job_listing?.company ?? "",
    applied: !!sj.applied_at,
    canApply: sj.origin !== "email" && !!sj.job_listing?.apply_url,
    location: sj.job_listing?.location ?? undefined,
    savedAt: sj.created_at,
  };
}

/** The Ask bar's lists, from what the app already loads. */
export function useAskData(): AskData {
  const { data: saved = [] } = useSavedJobs();
  const { data: bots = [] } = useBots();
  const { data: tracks = [] } = useTracks();
  const onJob = useRouteMatch("/jobs/:id");
  return useMemo(() => {
    const places: string[] = [];
    const add = (p: string | null | undefined) => {
      const v = p?.trim();
      if (v && !places.some((x) => x.toLowerCase() === v.toLowerCase())) places.push(v);
    };
    bots.forEach((b) => add(placeText(b.place)));
    saved.forEach((sj) => add(sj.job_listing?.location));
    return {
      jobs: tagTwins(saved.filter((sj) => !sj.is_archived && sj.job_listing).map(askJob)),
      bots: bots.map(askBot),
      tracks: tracks.map((t) => t.name).filter(Boolean),
      places: places.slice(0, 20),
      currentListingId: onJob?.params.id ?? null,
    };
  }, [saved, bots, tracks, onJob?.params.id]);
}
