/**
 * Move a saved job into a collection and say so, with Undo (spec 043). Used by
 * dragging a card onto a collection and by the "Move to" choice on a job.
 */
import { toast } from "sonner";
import { useMoveToCollection } from "@/hooks/useSavedJobs";
import type { Collection, SavedJob } from "@/types/api";

export function useMoveJob() {
  const move = useMoveToCollection();

  return (job: Pick<SavedJob, "id" | "collection_id">, to: Pick<Collection, "id" | "name">) => {
    const from = job.collection_id ?? null;
    if (from === to.id) return; // already there: nothing to do
    move.mutate(
      { id: job.id, collectionId: to.id },
      {
        onSuccess: () =>
          toast.success(`Moved to ${to.name}`, {
            action: {
              label: "Undo",
              onClick: () =>
                move.mutate(
                  { id: job.id, collectionId: from },
                  { onError: () => toast.error("Couldn't undo that. Try again.") },
                ),
            },
          }),
        onError: () => toast.error(`Couldn't move it to ${to.name}. Try again.`),
      },
    );
  };
}
