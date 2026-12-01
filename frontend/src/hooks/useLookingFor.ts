/**
 * What I'm looking for (spec 049 D): minimum pay, where I want to work,
 * avoid words and skipped companies — set ONCE under Me. Résumé types and
 * bots only override them ("Uses your profile: … · Change for this bot only").
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { BotPay, BotPlace } from "@/lib/bots";

export type RemoteRule = "any" | "only" | "no";

export interface LookingFor {
  min_pay: BotPay | null;
  /** Null = the address in the profile. */
  search_place: BotPlace | null;
  search_radius: number | null;
  search_radius_unit: "mi" | "km";
  remote_rule: RemoteRule;
  avoid_words: string[];
  skip_companies: string[];
  /** Read-only: the address as a place, the place really used, and words. */
  address_place: BotPlace | null;
  place: BotPlace | null;
  pay_words: string | null;
  where_words: string | null;
  skills: string[];
}

export type LookingForInput = Partial<
  Pick<
    LookingFor,
    | "min_pay"
    | "search_place"
    | "search_radius"
    | "search_radius_unit"
    | "remote_rule"
    | "avoid_words"
    | "skip_companies"
  >
>;

export const LOOKING_FOR_KEY = ["looking-for"] as const;

export function useLookingFor() {
  return useQuery<LookingFor>({
    queryKey: LOOKING_FOR_KEY,
    queryFn: () => api.get<LookingFor>("/v1/users/me/looking-for"),
    staleTime: 60_000,
  });
}

export function useSaveLookingFor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: LookingForInput) => api.put<LookingFor>("/v1/users/me/looking-for", data),
    onSuccess: (out) => {
      qc.setQueryData(LOOKING_FOR_KEY, out);
      // Bots show what they use: refresh them.
      void qc.invalidateQueries({ queryKey: ["bots"] });
    },
  });
}
