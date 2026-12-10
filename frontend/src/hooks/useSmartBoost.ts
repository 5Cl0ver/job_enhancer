/**
 * Smart boost (spec 049 US9): the person's own switch for the optional AI
 * suggestions. Off until they turn it on; turning it on records consent.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface SmartBoost {
  on: boolean;
  consented_at: string | null;
  /** Each helper's suggestions left today. */
  caps_left: Record<"titles" | "look" | "answer" | "reword" | "suggest" | "letter", number>;
  /** False when the server has no AI set up: the switch is greyed. */
  available: boolean;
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
