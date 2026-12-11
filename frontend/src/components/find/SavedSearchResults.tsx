/**
 * Find → Results, from saved searches (spec 049; was the Matches page): the
 * job-board jobs each saved search found since you last looked. Save puts
 * one in My Jobs; "Mark these seen" clears them, the way Skip clears a bot's,
 * and waits for the toast's Undo before it tells the server (spec 066).
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SaveButton } from "@/components/jobs/SaveButton";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMarkMatchesSeen, useNewMatches } from "@/hooks/useSavedSearches";
import { UNDO_MS } from "@/hooks/useUndoRemove";
import { FIND } from "@/lib/find";

export function SavedSearchResults({ quiet = false }: { quiet?: boolean }) {
  const { data, isLoading, isError } = useNewMatches();
  const markSeen = useMarkMatchesSeen();
  // Marked seen, waiting for the toast to close without Undo.
  const [held, setHeld] = useState(false);

  const markWithUndo = (count: number) => {
    setHeld(true);
    let settled = false;
    const send = () => {
      if (settled) return;
      settled = true;
      markSeen.mutate(undefined, {
        onSuccess: () => setHeld(false),
        onError: (e) => {
          setHeld(false);
          toast.error(errorText(e, "Couldn't mark them seen. Try again."));
        },
      });
    };
    toast(`${count} marked seen`, {
      duration: UNDO_MS,
      action: {
        label: "Undo",
        onClick: () => {
          settled = true;
          setHeld(false);
        },
      },
      onAutoClose: send,
      onDismiss: send,
    });
  };

  if (isLoading) return quiet ? null : <Skeleton className="h-28" />;
  if (isError || !data)
    return quiet ? null : (
      <p className="text-sm text-destructive">Couldn't load your saved searches. Try again.</p>
    );
  const all = data.matches ?? [];
  const groups = held ? [] : all.filter((m) => m.new_jobs.length > 0);
  if (groups.length === 0) {
    if (quiet) return null;
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        {all.length === 0 ? (
          <>
            No saved searches yet.{" "}
            <Link to={FIND.boards} className="text-primary underline underline-offset-2">
              Search
            </Link>
            , then press Save this search — new jobs land here every day.
          </>
        ) : (
          "Nothing new from your saved searches since you last looked."
        )}
      </p>
    );
  }

  return (
    <section aria-label="From your saved searches" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          From your saved searches{" "}
          <span className="tabular-nums text-muted-foreground">{data.total_new}</span>
        </h3>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5 pointer-coarse:min-h-11"
          onClick={() => markWithUndo(data.total_new)}
          disabled={markSeen.isPending}
        >
          {markSeen.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <CheckCheck className="h-3.5 w-3.5" aria-hidden />
          )}
          Mark these seen
        </Button>
      </div>
      <ul className="divide-y overflow-hidden rounded-lg border bg-card">
        {groups.flatMap(({ search, new_jobs }) =>
          new_jobs.map((job) => (
            <li key={`${search.id}-${job.id}`} className="space-y-1.5 p-3 sm:p-4">
              <Link
                to={`/jobs/${job.id}`}
                className="font-medium text-primary underline-offset-2 hover:underline"
              >
                {job.title}
              </Link>
              <p className="break-words text-sm text-muted-foreground">
                {[job.company, job.location].filter(Boolean).join(" · ")}
              </p>
              <p className="text-xs text-muted-foreground">Found by {search.name}</p>
              <SaveButton jobId={job.id} title={job.title} fromFind className="pointer-coarse:min-h-11 max-md:h-11" />
            </li>
          )),
        )}
      </ul>
    </section>
  );
}
