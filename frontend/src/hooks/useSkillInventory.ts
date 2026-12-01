/**
 * Skills I have (spec 047 C): a posting's skills your résumé doesn't show are
 * asked once (Have it / A little / No) and kept. Only "Have it" skills are
 * added to a built résumé, and only as items in one of your skills rows.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type SkillLevel = "have" | "some" | "no";

/** A skill as kept ("kubernetes") and as shown ("Kubernetes"). */
export interface SkillOut {
  skill: string;
  label: string;
}

export interface SkillItem extends SkillOut {
  level: SkillLevel;
  updated_at: string | null;
}

export interface JobSkills {
  ask: SkillOut[];
  /** No master résumé yet: nothing to compare with. */
  no_master: boolean;
}

export const LEVEL_LABEL: Record<SkillLevel, string> = {
  have: "Have it",
  some: "A little",
  no: "No",
};

export function useSkillInventory() {
  return useQuery<SkillItem[]>({
    queryKey: ["skill-inventory"],
    queryFn: () => api.get<SkillItem[]>("/v1/skill-inventory"),
    staleTime: 60_000,
  });
}

/** The posting's skills to ask about on the job's page. */
export function useJobSkills(savedJobId: string | null) {
  return useQuery<JobSkills>({
    queryKey: ["job-skills", savedJobId],
    queryFn: () => api.get<JobSkills>(`/v1/saved-jobs/${encodeURIComponent(savedJobId!)}/skills`),
    enabled: !!savedJobId,
    staleTime: 60_000,
    retry: false,
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    for (const queryKey of [["skill-inventory"], ["job-skills"], ["resume-build"]]) qc.invalidateQueries({ queryKey });
  };
}

export function useSetSkill() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ skill, level }: { skill: string; level: SkillLevel }) =>
      api.put<SkillItem>("/v1/skill-inventory", { skill, level }),
    onSuccess: refresh,
  });
}

export function useRemoveSkill() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (skill: string) => api.delete(`/v1/skill-inventory?skill=${encodeURIComponent(skill)}`),
    onSuccess: refresh,
  });
}
