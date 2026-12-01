/**
 * Résumé pieces (spec 047 A): the master résumé split into pieces the user
 * can see and edit. Facts (jobs, dates, schools) are locked on the server;
 * bullets carry the skills they show.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type PieceKind =
  | "header"
  | "opener"
  | "role"
  | "group"
  | "bullet"
  | "skills_row"
  | "education"
  | "cert"
  | "project"
  | "line";

export interface ResumePiece {
  id: string;
  kind: PieceKind;
  /** The "## SECTION" it sits under ("" for the header). */
  section: string;
  /** "- " for a list line, "### " for a sub-heading. */
  prefix: string;
  /** The text_hash of the job, project or school it belongs to. */
  role_ref: string | null;
  text: string;
  tags: string[];
  locked: boolean;
  default_on: boolean;
  /** The user changed its text or skills. */
  edited: boolean;
  /** False: its line left the master; kept because the user changed it. */
  in_master: boolean;
  position: number;
  text_hash: string;
}

export interface ImportCounts {
  added: number;
  kept: number;
  removed: number;
  set_aside: number;
}

export interface ResumePieces {
  master: { id: string; filename: string } | null;
  /** The master changed since the pieces were read. */
  stale: boolean;
  /** In résumé order. */
  pieces: ResumePiece[];
  /** What a read just did (only on "Read it again"). */
  result?: ImportCounts | null;
}

export interface PiecePatch {
  text?: string;
  tags?: string[];
  default_on?: boolean;
  move?: "up" | "down";
}

const KEY = ["resume-pieces"];

export function useResumePieces() {
  return useQuery<ResumePieces>({
    queryKey: KEY,
    queryFn: () => api.get<ResumePieces>("/v1/resume-pieces"),
    staleTime: 60_000,
  });
}

/** Read the master again: new lines added, edits and skills kept. */
export function useReimportPieces() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ResumePieces>("/v1/resume-pieces/import", {}),
    onSuccess: (data) => qc.setQueryData(KEY, data),
  });
}

/** Remove a piece that's no longer in the master. */
export function useRemovePiece() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<ResumePieces>(`/v1/resume-pieces/${encodeURIComponent(id)}`),
    onSuccess: (data) => qc.setQueryData(KEY, data),
  });
}

export function useUpdatePiece() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: PiecePatch & { id: string }) =>
      api.patch<ResumePieces>(`/v1/resume-pieces/${encodeURIComponent(id)}`, patch),
    onSuccess: (data) => qc.setQueryData(KEY, data),
  });
}
