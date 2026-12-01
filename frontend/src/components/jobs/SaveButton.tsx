import { Bookmark, BookmarkCheck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { savedJobPath, useSaveJob, useUnsaveJob, useSavedJobId } from "@/hooks/useSavedJobs";
import { useUndoRemove } from "@/hooks/useUndoRemove";
import { cn } from "@/lib/utils";

interface SaveButtonProps {
  jobId: string;
  className?: string;
  variant?: "icon" | "button";
}

export function SaveButton({ jobId, className, variant = "button" }: SaveButtonProps) {
  const { savedJobId, isLoading: checkLoading } = useSavedJobId(jobId);
  const saveJob = useSaveJob();
  const unsaveJob = useUnsaveJob();

  // Unsave waits for the Undo toast (spec 050); pressing Save again in the
  // meantime is the same as Undo.
  const undo = useUndoRemove({
    scope: "saved-jobs",
    path: savedJobPath,
    remove: (id) => unsaveJob.mutateAsync(id),
    failText: "Couldn't remove the job",
  });
  const waiting = !!savedJobId && undo.hidden.has(savedJobId);
  const isSaved = !!savedJobId && !waiting;
  const isPending = saveJob.isPending || unsaveJob.isPending || checkLoading;

  const handleClick = () => {
    if (isSaved && savedJobId) {
      undo.removeWithUndo(savedJobId, "Job removed");
    } else if (waiting && savedJobId) {
      undo.undoRemove(savedJobId);
    } else {
      saveJob.mutate({ job_listing_id: jobId });
    }
  };

  if (variant === "icon") {
    return (
      <button
        onClick={handleClick}
        disabled={isPending}
        aria-label={isSaved ? "Remove from saved" : "Save job"}
        className={cn(
          "rounded-full p-1.5 transition-colors hover:bg-muted",
          isSaved && "text-primary",
          className,
        )}
      >
        {isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : isSaved ? (
          <BookmarkCheck className="h-4 w-4" />
        ) : (
          <Bookmark className="h-4 w-4" />
        )}
      </button>
    );
  }

  return (
    <Button
      variant={isSaved ? "default" : "outline"}
      size="sm"
      onClick={handleClick}
      disabled={isPending}
      className={cn("h-8 gap-1.5", className)}
    >
      {isPending ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : isSaved ? (
        <BookmarkCheck className="h-3.5 w-3.5" />
      ) : (
        <Bookmark className="h-3.5 w-3.5" />
      )}
      {isSaved ? "Saved" : "Save"}
    </Button>
  );
}
