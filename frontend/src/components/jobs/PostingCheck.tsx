/**
 * Is the posting still open? (spec 070 B) One quiet line under Open
 * application, on the job's page and in its pop-up.
 *
 * - Looks closed: "This posting looks closed (checked Dec 10, 3:14 PM)",
 *   with Check again and Open anyway. Open application keeps working.
 * - Otherwise, before you apply: "Check if it's still open" (after a check,
 *   what it saw and when).
 *
 * Checking reaches out to the job site, so it only happens when pressed
 * (here) or in the server's daily check: never on a page load.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { checkedLine, closedLine, postingClosed } from "@/lib/postingCheck";
import { cn } from "@/lib/utils";
import type { SavedJob } from "@/types/api";

type CheckOut = Pick<SavedJob, "posting_status" | "posting_checked_at" | "posting_closed_reason">;

export function useCheckPosting(savedJobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<CheckOut>(`/v1/saved-jobs/${savedJobId}/posting-check`, {}),
    onSuccess: (got) => {
      // Shown at once everywhere the job is listed, then read again.
      qc.setQueriesData<SavedJob[]>({ queryKey: ["saved-jobs"] }, (old) =>
        Array.isArray(old) ? old.map((sj) => (sj.id === savedJobId ? { ...sj, ...got } : sj)) : old,
      );
      void qc.invalidateQueries({ queryKey: ["saved-jobs"] });
    },
  });
}

export function PostingCheckLine({
  savedJob,
  href,
  applied = false,
  className,
}: {
  savedJob: SavedJob;
  /** The link Open application opens. */
  href: string;
  /** Applied already: the check isn't offered (a closed one still shows). */
  applied?: boolean;
  className?: string;
}) {
  const check = useCheckPosting(savedJob.id);
  const busy = check.isPending;
  const failed = check.isError;
  const quiet = "text-sm text-quiet";
  const again = (label: string) => (
    <Button
      variant="link"
      className="h-11 px-1 text-sm md:h-auto"
      disabled={busy}
      onClick={() => check.mutate()}
    >
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
      {busy ? "Checking…" : label}
    </Button>
  );
  const error = failed && (
    <span role="alert" className="text-sm text-problem">
      Couldn&apos;t check right now. Try again in a minute.
    </span>
  );

  if (postingClosed(savedJob)) {
    return (
      <div
        data-testid="posting-closed"
        className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm", className)}
      >
        <span className="font-medium text-needs" title={savedJob.posting_closed_reason ?? undefined}>
          {closedLine(savedJob)}
        </span>
        {again("Check again")}
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-0.5 px-1 font-medium underline underline-offset-4 md:min-h-0"
        >
          Open anyway <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        </a>
        {error}
      </div>
    );
  }
  if (applied) return null;
  const said = checkedLine(savedJob);
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2", quiet, className)}>
      {said && <span title={savedJob.posting_closed_reason ?? undefined}>{said} ·</span>}
      {again(said ? "Check again" : "Check if it's still open")}
      {error}
    </div>
  );
}
