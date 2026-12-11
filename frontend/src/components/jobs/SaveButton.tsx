/**
 * Save one job (spec 066): the same save as everywhere else, with the toast's
 * Open and Undo. Once saved it says "Saved" and opens the job; removing a
 * job is on its own page, never one tap here.
 */
import { Link } from "react-router-dom";
import { Bookmark, BookmarkCheck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSaveWithUndo } from "@/hooks/useSaveWithUndo";
import { cn } from "@/lib/utils";

interface SaveButtonProps {
  jobId: string;
  /** The job's title, for the toast. */
  title?: string;
  className?: string;
  /** In Find's results: the job then says "Saved from Find" (069 A). */
  fromFind?: boolean;
}

export function SaveButton({ jobId, title, className, fromFind = false }: SaveButtonProps) {
  const saving = useSaveWithUndo({ fromFind });
  const busy = saving.busy.has(jobId);

  if (saving.savedId(jobId)) {
    return (
      <Button asChild size="sm" className={cn("h-8 gap-1.5", className)}>
        <Link to={`/jobs/${jobId}`} aria-label={title ? `Saved: open ${title}` : "Saved: open the job"}>
          <BookmarkCheck className="h-3.5 w-3.5" aria-hidden />
          Saved
        </Link>
      </Button>
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => saving.saveOne({ id: jobId, title })}
      disabled={busy}
      className={cn("h-8 gap-1.5", className)}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Bookmark className="h-3.5 w-3.5" aria-hidden />}
      Save
    </Button>
  );
}
