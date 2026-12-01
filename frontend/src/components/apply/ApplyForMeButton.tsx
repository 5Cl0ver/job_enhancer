import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { BusyError, useJobApplyRuns, useStartAppApply, useStopApply } from "@/hooks/useApply";
import { isOpenApply } from "@/lib/apply";
import { cn } from "@/lib/utils";

/**
 * Apply for me (spec 045), shared by every place that offers it (job page,
 * phone bar, My Jobs card menu, later the bot results): `start()` opens this
 * job's open run, or starts one and opens it. Another job's open run shows in
 * `dialog`, with Finish it / Stop it and start this one.
 */
export function useApplyForMe(savedJobId: string, { lookup = true }: { lookup?: boolean } = {}) {
  const navigate = useNavigate();
  const start = useStartAppApply();
  const stop = useStopApply();
  // `lookup: false` (a board of many cards): no read per card; this job's own
  // open run then comes back from the start as "busy", with Finish it.
  const { data: runs = [] } = useJobApplyRuns(lookup ? savedJobId : undefined);
  const [busy, setBusy] = useState<BusyError | null>(null);
  const going = runs.find(isOpenApply);

  const go = () => {
    if (going) {
      navigate(`/apply/${going.id}`);
      return;
    }
    start.mutate(
      { savedJobId },
      {
        onSuccess: (run) => {
          setBusy(null);
          navigate(`/apply/${run.id}`);
        },
        onError: (err) => {
          if (err instanceof BusyError) setBusy(err);
        },
      },
    );
  };

  // This job's own run (the board's cards don't look it up first): only Finish it.
  const sameJob = !!busy && busy.savedJobId === savedJobId;
  const other = sameJob
    ? "this job"
    : busy?.title
      ? `${busy.title}${busy.company ? ` at ${busy.company}` : ""}`
      : "another job";
  // Never while Submit was pressed: stopping would lose "Did it go through?".
  const canStop = !!busy?.openRunId && busy.status !== "submitting" && !sameJob;
  const dialog = (
    <Dialog open={!!busy} onOpenChange={(o) => !o && !stop.isPending && setBusy(null)}>
      <DialogContent className="max-w-md">
        <DialogTitle>One application at a time</DialogTitle>
        <DialogDescription>
          {sameJob
            ? "You're already applying to this job. Finish it."
            : `You're already applying to ${other}. Finish it, or stop it and start this one.`}
        </DialogDescription>
        <div className="flex flex-col gap-2 sm:flex-row">
          {busy?.openRunId && (
            <Button className="flex-1" onClick={() => navigate(`/apply/${busy.openRunId}`)}>
              Finish it
            </Button>
          )}
          {canStop && (
            <Button
              variant="outline"
              className="flex-1 gap-1.5"
              disabled={stop.isPending || start.isPending}
              onClick={() => {
                if (!window.confirm(`Stop applying to ${other}? Nothing more is filled there.`)) return;
                stop.mutate(busy!.openRunId as string, {
                  onSuccess: () => {
                    setBusy(null);
                    go();
                  },
                });
              }}
            >
              {stop.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Stop it and start this one
            </Button>
          )}
        </div>
        {busy?.status === "submitting" && (
          <p className="text-xs text-muted-foreground">Say whether that one went through first: open it.</p>
        )}
        {stop.isError && <p className="text-xs text-destructive">Couldn't stop it. Try again.</p>}
      </DialogContent>
    </Dialog>
  );
  const failed = start.isError && !(start.error instanceof BusyError);
  return { go, going: !!going, pending: start.isPending, failed, dialog };
}

/** The "Apply for me" button. `compact`: the phone's pinned bar. */
export function ApplyForMeButton({
  savedJobId,
  compact = false,
  className,
}: {
  savedJobId: string;
  compact?: boolean;
  className?: string;
}) {
  const { go, going, pending, failed, dialog } = useApplyForMe(savedJobId);
  return (
    <span className={cn("inline-flex flex-col gap-1", className)}>
      <Button
        variant={compact ? "outline" : "default"}
        size={compact ? "sm" : "default"}
        className={cn("gap-1.5", compact && "h-9 pointer-coarse:h-11")}
        disabled={pending}
        onClick={go}
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Zap className="h-4 w-4" aria-hidden />}
        {going ? (compact ? "Continue" : "Open my application") : "Apply for me"}
      </Button>
      {failed && (
        <span role="alert" className="text-xs text-destructive">
          Couldn't start. Try again.
        </span>
      )}
      {dialog}
    </span>
  );
}
