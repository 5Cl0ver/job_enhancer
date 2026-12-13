/**
 * Smart boost (spec 049 US9): the person's own switch for the optional AI
 * suggestions. Off until they turn it on; turning it on records consent.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

type Helper = "titles" | "look" | "answer" | "reword" | "suggest" | "letter";

export interface SmartBoost {
  on: boolean;
  consented_at: string | null;
  /** Each helper's suggestions left today. */
  caps_left: Record<Helper, number>;
  /** Each helper's suggestions a day (spec 069 B: "2 of 3 AI letters left today"). */
  caps?: Record<Helper, number>;
  /** The owner: counted, never stopped, so no "left today". */
  exempt?: boolean;
  /** The server's AI writing is on (letter drafts need it too). */
  writing_on?: boolean;
  /** False when the server has no AI set up: the switch is greyed. */
  available: boolean;
  /** "Job boards in your browser" (spec 082): Indeed, ZipRecruiter and
   * LinkedIn through Job Catcher. Off by default. */
  browser_boards?: boolean;
  /** The one-time "now off" note, for accounts whose bots used them. */
  browser_boards_notice?: boolean;
}

export const SMART_BOOST_KEY = ["smart-boost"];

export function useSmartBoost() {
  return useQuery<SmartBoost>({
    queryKey: SMART_BOOST_KEY,
    queryFn: () => api.get<SmartBoost>("/v1/me/smart-boost"),
    staleTime: 60_000,
  });
}

export function useSetSmartBoost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => api.patch<SmartBoost>("/v1/me/smart-boost", { on }),
    onSuccess: (updated) => qc.setQueryData(SMART_BOOST_KEY, updated),
  });
}

/** Turn "Job boards in your browser" on or off, or dismiss its one-time
 * note (spec 082). Same route as Smart boost; only what's sent changes. */
export function useSetBrowserBoards() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { browser_boards: boolean } | { browser_boards_notice: false }) =>
      api.patch<SmartBoost>("/v1/me/smart-boost", body),
    onSuccess: (updated) => {
      qc.setQueryData(SMART_BOOST_KEY, updated);
      // Each bot's sources (and its board rows) follow the switch.
      qc.invalidateQueries({ queryKey: ["bots"] });
    },
  });
}

export interface LetterDrafts {
  /** The answer is in. */
  ready: boolean;
  /** "Write a draft" will get an AI letter (else a letter to fill in). */
  ai: boolean;
  /** Smart boost is on (it may still be out of letters today). */
  on: boolean;
  /** Today's AI letters left and a day; null for the owner (never stopped). */
  left: number | null;
  limit: number | null;
}

/**
 * What "Write a draft" will give (spec 069 B), so it's said before pressing:
 * an AI letter while Smart boost is on and today's letters last, else a
 * letter to fill in.
 */
export function useLetterDrafts(): LetterDrafts {
  const { data } = useSmartBoost();
  if (!data) return { ready: false, ai: false, on: false, left: null, limit: null };
  const on = data.on && data.available && data.writing_on !== false;
  const counted = on && !data.exempt;
  const left = counted ? (data.caps_left?.letter ?? null) : null;
  const limit = counted ? (data.caps?.letter ?? null) : null;
  return { ready: true, ai: on && (left === null || left > 0), on, left, limit };
}
