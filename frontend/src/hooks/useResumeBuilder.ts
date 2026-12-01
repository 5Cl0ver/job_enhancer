/**
 * The résumé builder (spec 047 B): a résumé for one saved job, built from the
 * user's own résumé pieces (no AI). The preview follows the user's choices
 * (on/off and order); Approve makes it the job's résumé.
 */

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface BuildChoices {
  /** On/off for the pieces the user changed, by text_hash. */
  on: Record<string, boolean>;
  /** The order of the pieces, by text_hash (empty = the builder's). */
  order: string[];
  /** Skills you have that you don't want added to this résumé (spec 047 C). */
  skills_off?: string[];
  /** Skills you said you have "A little" that you add to this résumé anyway (050 C). */
  skills_on?: string[];
  /** Bullets reworded for this résumé only (Smart boost, 049 J), by text_hash. */
  reworded?: Record<string, string>;
}

/** A skill as kept ("kubernetes") and as shown ("Kubernetes"). */
export interface BuildSkill {
  skill: string;
  label: string;
}

export interface BuildPick {
  hash: string;
  kind: string;
  text: string;
  /** The pieces that can trade places (one job's bullets, the summary…). */
  group: string;
  on: boolean;
  /** A bullet, opener or certification: the user can turn it on or off. */
  choosable: boolean;
  /** Why it's in or out, in plain words. */
  reason: string;
  skills: string[];
  user_set: boolean;
  /** Its words are a rewording you accepted for this résumé (049 J). */
  reworded?: boolean;
}

export interface BuildScore {
  score: number;
  matched: string[];
  missing: string[];
}

export interface BuildPreview {
  markdown: string;
  pdf_base64: string;
  pages: number;
  before: BuildScore;
  after: BuildScore;
  groups: { key: string; title: string }[];
  /** In the built résumé's order. */
  picks: BuildPick[];
  file_name: string;
  /** Why it can't be approved yet ("" = it can). */
  layout_problem: string;
  notes: string[];
  /** The posting's skills you haven't answered yet: quick cards (spec 047 C). */
  ask?: BuildSkill[];
  /** Skills you have, added to a skills row of this résumé. */
  added?: BuildSkill[];
  /** Skills you have that this job asks for, left out by you. */
  left_out?: BuildSkill[];
  /** The job's skills you answered "A little" or "No" (050 C): shown with
   * your answer so you can change it; `added` = a "A little" one you added. */
  answered?: AnsweredSkill[];
  /** You have skills to add but your résumé has no skills line (050 C). */
  no_skills_row?: boolean;
}

export interface AnsweredSkill extends BuildSkill {
  level: "some" | "no";
  added: boolean;
}

export interface BuildApproved {
  resume_id: string;
  document_id: string;
  filename: string;
  score: number;
}

const path = (savedJobId: string) => `/v1/saved-jobs/${encodeURIComponent(savedJobId)}/resume/build`;

export function useBuildPreview(savedJobId: string | null, choices: BuildChoices) {
  return useQuery<BuildPreview>({
    queryKey: ["resume-build", savedJobId, choices],
    queryFn: () => api.post<BuildPreview>(path(savedJobId!), choices),
    enabled: !!savedJobId,
    // A change keeps the last preview on screen until the new one is ready.
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

export function useApproveBuild() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ savedJobId, choices }: { savedJobId: string; choices: BuildChoices }) =>
      api.post<BuildApproved>(`${path(savedJobId)}/approve`, choices),
    onSuccess: () => {
      for (const queryKey of [["saved-jobs"], ["resumes"], ["documents"]]) qc.invalidateQueries({ queryKey });
    },
  });
}

/** The PDF bytes from the preview, as a Blob for the viewer. */
export function pdfBlob(b64: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "application/pdf" });
}

/**
 * The order after moving one piece up or down inside its group: every
 * choosable piece's hash, in the order shown. Null when it can't move.
 */
export function moved(picks: BuildPick[], hash: string, dir: "up" | "down"): string[] | null {
  const me = picks.find((p) => p.hash === hash);
  if (!me) return null;
  const siblings = picks.filter((p) => p.choosable && p.group === me.group);
  const i = siblings.findIndex((p) => p.hash === hash);
  const j = dir === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= siblings.length) return null;
  const order = picks.filter((p) => p.choosable).map((p) => p.hash);
  const a = order.indexOf(siblings[i].hash);
  const b = order.indexOf(siblings[j].hash);
  [order[a], order[b]] = [order[b], order[a]];
  return order;
}
