/**
 * Cover letters from your own stories (spec 047 C), no AI. Your pieces
 * (hooks, stories, closes) live in Settings › Cover letters; on a job, the
 * builder picks the best hook and story for the posting and puts them
 * together with a greeting, your close and your name. Approve makes it the
 * job's cover letter. The server builds the words; the app only sends choices.
 */

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type LetterKind = "hook" | "story" | "close";
export const LETTER_KINDS: LetterKind[] = ["hook", "story", "close"];
/** "Leave this part out", as a part's choice. */
export const LEAVE_OUT = "none";

export interface LetterBlock {
  id: string;
  kind: LetterKind;
  title: string;
  text: string;
  tags: string[];
  position: number;
}

export interface LetterBlockPatch {
  text?: string;
  title?: string;
  tags?: string[];
  move?: "up" | "down";
}

export interface LetterChoices {
  hook?: string | null;
  story?: string | null;
  close?: string | null;
  hello_name?: string;
}

export interface LetterOption {
  id: string;
  title: string;
  text: string;
  tags: string[];
  /** The posting's skills it shows. */
  shows: string[];
}

export interface LetterPreview {
  text: string;
  words: number;
  greeting: string;
  signature: string;
  parts: Record<LetterKind, string | null>;
  /** Every piece of each kind, best for this posting first. */
  options: Record<LetterKind, LetterOption[]>;
  warnings: { code: string; text: string }[];
  company: string;
  job_title: string;
}

const BLOCKS = ["letter-blocks"];

export function useLetterBlocks() {
  return useQuery<LetterBlock[]>({
    queryKey: BLOCKS,
    queryFn: () => api.get<LetterBlock[]>("/v1/letter-blocks"),
    staleTime: 60_000,
  });
}

/** Every change returns the whole list: it replaces the cached one. */
function useBlocksChange<V>(fn: (v: V) => Promise<LetterBlock[] | void>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (list) => {
      if (list) qc.setQueryData(BLOCKS, list);
      else qc.invalidateQueries({ queryKey: BLOCKS });
      qc.invalidateQueries({ queryKey: ["letter-build"] });
    },
  });
}

export function useAddLetterBlock() {
  return useBlocksChange((b: { kind: LetterKind; text: string; title?: string }) =>
    api.post<LetterBlock[]>("/v1/letter-blocks", b),
  );
}

export function useUpdateLetterBlock() {
  return useBlocksChange(({ id, patch }: { id: string; patch: LetterBlockPatch }) =>
    api.patch<LetterBlock[]>(`/v1/letter-blocks/${encodeURIComponent(id)}`, patch),
  );
}

export function useRemoveLetterBlock() {
  return useBlocksChange((id: string) => api.delete(`/v1/letter-blocks/${encodeURIComponent(id)}`));
}

const path = (savedJobId: string) => `/v1/saved-jobs/${encodeURIComponent(savedJobId)}/letter/build`;

export function useLetterPreview(savedJobId: string | null, choices: LetterChoices) {
  return useQuery<LetterPreview>({
    queryKey: ["letter-build", savedJobId, choices],
    queryFn: () => api.post<LetterPreview>(path(savedJobId!), choices),
    enabled: !!savedJobId,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

export function useApproveLetter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ savedJobId, choices }: { savedJobId: string; choices: LetterChoices }) =>
      api.post<{ id: string; words: number }>(`${path(savedJobId)}/approve`, choices),
    onSuccess: () => {
      for (const queryKey of [["cover-letters"], ["saved-jobs"], ["apply-run"], ["documents"]])
        qc.invalidateQueries({ queryKey });
    },
  });
}

/** A piece's name: its title, else its first words. */
export function pieceName(p: { title: string; text: string }): string {
  if (p.title.trim()) return p.title.trim();
  const words = p.text.trim().split(/\s+/);
  return words.length > 8 ? `${words.slice(0, 8).join(" ")}…` : p.text.trim();
}
