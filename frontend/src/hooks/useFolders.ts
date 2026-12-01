/**
 * Folders (spec 049 F, US6): rename one, delete one with Undo, and move many
 * jobs into one in a single step ("Select → Move to…"), each with Undo. Same
 * on a phone and a computer. Folders are the API's "collections".
 */
import { useCallback, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { Collection, SavedJob } from "@/types/api";

/** How long Undo is offered after deleting a folder; only then is it deleted. */
export const UNDO_MS = 6_000;

const COLLECTIONS = ["collections"];

function refreshJobs(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["saved-jobs"] });
  qc.invalidateQueries({ queryKey: COLLECTIONS });
  qc.invalidateQueries({ queryKey: ["job-source"] });
}

export function useRenameFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api.patch<Collection>(`/v1/collections/${id}`, { name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: COLLECTIONS }),
  });
}

/**
 * Delete a folder, with Undo. It leaves the list at once and is really
 * deleted only once Undo has gone (its jobs stay in My Jobs, in no folder).
 */
export function useDeleteFolder() {
  const qc = useQueryClient();
  return useCallback(
    (folder: Pick<Collection, "id" | "name">) => {
      const before = qc.getQueryData<Collection[]>(COLLECTIONS);
      qc.setQueryData<Collection[]>(COLLECTIONS, (rows) => rows?.filter((c) => c.id !== folder.id));
      let undone = false;
      const restore = () => {
        if (before) qc.setQueryData(COLLECTIONS, before);
        qc.invalidateQueries({ queryKey: COLLECTIONS });
      };
      const timer = setTimeout(() => {
        if (undone) return;
        api
          .delete(`/v1/collections/${folder.id}`)
          .then(() => refreshJobs(qc))
          .catch(() => {
            restore();
            toast.error(`Couldn't delete ${folder.name}. Try again.`);
          });
      }, UNDO_MS);
      toast(`Deleted ${folder.name}. Its jobs stay in My Jobs.`, {
        duration: UNDO_MS,
        action: {
          label: "Undo",
          onClick: () => {
            undone = true;
            clearTimeout(timer);
            restore();
          },
        },
      });
    },
    [qc],
  );
}

const jobsWord = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;

/** The most jobs the server moves in one call. */
export const MOVE_BATCH = 500;

/** `ids` in pieces of at most `size`, in order. */
export function batches<T>(ids: T[], size = MOVE_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/** Move jobs into one folder (null: no folder), one batch after another. */
async function moveInBatches(ids: string[], collectionId: string | null) {
  for (const part of batches(ids)) {
    await api.post("/v1/saved-jobs/move", { saved_job_ids: part, collection_id: collectionId });
  }
}

/**
 * Move many jobs into one folder in one step, with Undo (each goes back to
 * the folder it came from). Resolves true once they moved.
 */
export function useMoveJobs() {
  const qc = useQueryClient();
  return useCallback(
    async (
      jobs: Pick<SavedJob, "id" | "collection_id">[],
      to: Pick<Collection, "id" | "name">,
    ): Promise<boolean> => {
      const moving = jobs.filter((j) => (j.collection_id ?? null) !== to.id);
      if (moving.length === 0) {
        toast(`Already in ${to.name}`);
        return true;
      }
      try {
        await moveInBatches(
          moving.map((j) => j.id),
          to.id,
        );
      } catch {
        // Some batches may have gone through: show what's really there.
        refreshJobs(qc);
        toast.error(`Couldn't move them to ${to.name}. Try again.`);
        return false;
      }
      refreshJobs(qc);
      // Undo: back to where each one was, one call per old folder.
      const back = new Map<string | null, string[]>();
      for (const j of moving) {
        const from = j.collection_id ?? null;
        back.set(from, [...(back.get(from) ?? []), j.id]);
      }
      toast.success(`Moved ${jobsWord(moving.length)} to ${to.name}`, {
        action: {
          label: "Undo",
          onClick: () =>
            Promise.all([...back].map(([from, ids]) => moveInBatches(ids, from)))
              .catch(() => toast.error("Couldn't undo that. Try again."))
              .finally(() => refreshJobs(qc)),
        },
      });
      return true;
    },
    [qc],
  );
}

/** Picking jobs to move (`?select=1` turns it on, so Folders can link here). */
export function useSelection() {
  const [params, setParams] = useSearchParams();
  const selecting = params.get("select") === "1";
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const setSelecting = useCallback(
    (on: boolean) => {
      setPicked(new Set());
      setParams(
        (p) => {
          if (on) p.set("select", "1");
          else p.delete("select");
          return p;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const toggle = useCallback(
    (id: string) =>
      setPicked((s) => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  const pickAll = useCallback((ids: string[]) => setPicked(new Set(ids)), []);
  return { selecting, setSelecting, picked, toggle, pickAll };
}
