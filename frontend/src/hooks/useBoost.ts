/**
 * Smart boost's helpers (spec 049 J): AI suggestions the person taps to
 * accept. Each one only runs with Smart boost on; with it off, or when the
 * AI has nothing, the screen shows its usual rules-only content and nothing
 * else.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useSmartBoost } from "@/hooks/useSmartBoost";

export interface BoostTitle {
  title: string;
  why: string;
}

export interface BoostTitles {
  available: boolean;
  titles: BoostTitle[];
  /** Why none: "off", "nothing_read", "none_new" or "unavailable" (050 F). */
  reason?: string | null;
}

export interface BoostLook {
  available: boolean;
  noted: number;
  /** Why none (or not all): "off", "all_noted" or "unavailable". */
  reason: string | null;
}

export interface BoostDraft {
  available: boolean;
  draft: string;
  why: string;
  /** Why there's none: "off", "private", "known" or "unavailable". */
  reason: string | null;
  /** The profile's own answer to a private question (not AI). */
  from_profile: boolean;
}

export interface BoostReword {
  available: boolean;
  text: string;
  reason: string | null;
}

/** Is Smart boost on for this person (and set up on the server)? */
export function useBoostOn(): boolean {
  const { data } = useSmartBoost();
  return !!data?.on && !!data?.available;
}

/** More titles you'd be good at, from the AI (none when off). */
export function useBoostTitles(trackId?: string | null, enabled = true) {
  const on = useBoostOn();
  return useQuery<BoostTitles>({
    queryKey: ["boost-titles", trackId ?? null],
    queryFn: () =>
      api.post<BoostTitles>("/v1/boost/titles", trackId ? { resume_type_id: trackId } : {}),
    enabled: on && enabled,
    staleTime: 30 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** A draft for one question the answer bank doesn't know (none when off). */
export function useBoostAnswer(
  q: { question: string; choices?: string[]; runId?: string; jobId?: string },
  enabled = true,
) {
  const on = useBoostOn();
  return useQuery<BoostDraft>({
    queryKey: ["boost-answer", q.runId ?? null, q.jobId ?? null, q.question, q.choices ?? []],
    queryFn: () =>
      api.post<BoostDraft>("/v1/boost/answer", {
        question: q.question,
        choices: q.choices ?? [],
        ...(q.runId ? { run_id: q.runId } : {}),
        ...(q.jobId ? { job_id: q.jobId } : {}),
      }),
    enabled: on && enabled && !!q.question.trim(),
    staleTime: 30 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** One résumé bullet reworded toward the job (asked for on a tap). */
export function useBoostReword() {
  return useMutation({
    mutationFn: (v: { savedJobId: string; pieceId: string }) =>
      api.post<BoostReword>("/v1/boost/reword", { job_id: v.savedJobId, piece_id: v.pieceId }),
  });
}

/** A second look, now, at the results on screen (any run, Claude's too;
 * 050 F). The lists refresh with the notes it added. */
export function useBoostLook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (findingIds: string[]) =>
      api.post<BoostLook>("/v1/boost/look", { finding_ids: findingIds }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["scout-findings"] });
      qc.invalidateQueries({ queryKey: ["notify-today"] });
    },
  });
}

/** The AI's titles that aren't already shown (case doesn't matter). */
export function newTitles(ai: BoostTitle[] | undefined, shown: string[]): BoostTitle[] {
  const seen = new Set(shown.map((t) => t.trim().toLowerCase()));
  return (ai ?? []).filter((t) => {
    const key = t.title.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
