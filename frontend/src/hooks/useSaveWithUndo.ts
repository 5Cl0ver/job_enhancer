/**
 * One save everywhere (spec 066): Save → "Saved to My Jobs › {folder}", with
 * Open (the job's own page) and Undo in the toast. Already saved (409) says
 * "Already in My Jobs". Used by the board search, saved-search results and
 * the job page; the bots' finds use `savedToast` with their own Undo.
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { useCollections, useSaveJob, useSavedJobs, useUnsaveJob } from "@/hooks/useSavedJobs";

/** "Saved to My Jobs › IT Admin", or just "Saved to My Jobs" with no folder. */
export function savedText(folder?: string | null): string {
  return folder ? `Saved to My Jobs › ${folder}` : "Saved to My Jobs";
}

/** The one Saved toast: where it went, Open, and Undo when there is one. */
export function savedToast({
  id,
  folder,
  listingId,
  title,
  open,
  onUndo,
}: {
  /** A list's one toast slot: a new toast there replaces the last (069 A). */
  id?: string;
  folder?: string | null;
  listingId?: string | null;
  title?: string;
  open: (path: string) => void;
  onUndo?: () => void;
}) {
  return toast(savedText(folder), {
    id,
    description: title,
    action: onUndo ? { label: "Undo", onClick: onUndo } : undefined,
    cancel: listingId ? { label: "Open", onClick: () => open(`/jobs/${listingId}`) } : undefined,
  });
}

/** A job listing to save: its id and title (for the toast). */
interface Saveable {
  id: string;
  title?: string;
}

/** `fromFind`: saves from Find's results, so the job says "Saved from Find"
 * even when its listing doesn't say where it came from (069 A). */
export function useSaveWithUndo({ fromFind = false }: { fromFind?: boolean } = {}) {
  const navigate = useNavigate();
  const { data: savedJobs } = useSavedJobs();
  const { data: folders } = useCollections();
  const save = useSaveJob();
  const unsave = useUnsaveJob();
  // Saved here, before the list comes back: listing id → saved job id.
  const [mine, setMine] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  const savedId = (listingId: string): string | null =>
    mine[listingId] ??
    (Array.isArray(savedJobs) ? savedJobs.find((s) => s.job_listing_id === listingId)?.id : null) ??
    null;

  const mark = (id: string, on: boolean) =>
    setBusy((b) => {
      const next = new Set(b);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const forget = (listingId: string) =>
    setMine((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== listingId)));

  const undo = (listingId: string, id: string) => {
    forget(listingId);
    unsave.mutate(id, {
      onError: (e) => {
        setMine((m) => ({ ...m, [listingId]: id }));
        toast.error(errorText(e, "Couldn't undo. Try again."));
      },
    });
  };

  const saveOne = (job: Saveable) => {
    if (busy.has(job.id) || savedId(job.id)) return;
    mark(job.id, true);
    save.mutate(
      fromFind ? { job_listing_id: job.id, from_find: true } : { job_listing_id: job.id },
      {
        onSuccess: (sj) => {
          setMine((m) => ({ ...m, [job.id]: sj.id }));
          const folder = sj.collection_id ? folders?.find((f) => f.id === sj.collection_id)?.name : null;
          savedToast({
            folder,
            listingId: sj.job_listing_id ?? job.id,
            title: job.title,
            open: navigate,
            onUndo: () => undo(job.id, sj.id),
          });
        },
        onError: (e) => {
          // Already in My Jobs (archived, or the list hadn't loaded yet): it's
          // saved, so say so; nothing to undo.
          if ((e as { status?: number } | null)?.status === 409) {
            setMine((m) => ({ ...m, [job.id]: "existing" }));
            toast("Already in My Jobs", { description: job.title });
            return;
          }
          toast.error(errorText(e, "Couldn't save the job. Try again."));
        },
        onSettled: () => mark(job.id, false),
      },
    );
  };

  return { savedId, saveOne, busy };
}
