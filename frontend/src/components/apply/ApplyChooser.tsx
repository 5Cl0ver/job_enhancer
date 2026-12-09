/**
 * The job page's one Apply button (spec 049 F, US5) and its chooser:
 *   • Apply for me — builds your résumé, fills every step, you press Submit
 *   • Open the posting myself — Job Catcher helps when you press Autofill
 *   • Apply with my AI — only when an AI is connected
 * An application already going: the button opens it. A job you applied to
 * says Applied, and Apply becomes a quiet "Apply again" (spec 060). A job made from an
 * email has no posting: the button opens the email. Only one way to apply
 * (a job you haven't saved): the button does it straight away.
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, ExternalLink, Loader2, Sparkles, Zap } from "lucide-react";
import { useApplyForMe } from "@/components/apply/ApplyForMeButton";
import { ApplyWithClaudeDialog } from "@/components/apply/ApplyWithClaudeButton";
import { ApplyButton, useOpenPosting, webUrl } from "@/components/jobs/ApplyButton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useJobApplyRuns, useOpenApply } from "@/hooks/useApply";
import { useOnboarding } from "@/hooks/useOnboarding";
import { usePipelineStages } from "@/hooks/useTracker";
import { isOpenApply } from "@/lib/apply";
import { cn } from "@/lib/utils";
import type { JobListing, SavedJob } from "@/types/api";

/** An AI (Claude, …) used the connector in the last 30 days (the server's
 * `ai_connected`; a Claude Project link alone doesn't count). */
export function useAiConnected(): boolean {
  const { data } = useOnboarding();
  return data?.ai_connected === true;
}

export type ApplyWay = "forMe" | "posting" | "myAi";

/** Which ways to apply this job offers (pure: the chooser's rule). */
export function applyWays({
  saved,
  hasPosting,
  aiConnected,
}: {
  saved: boolean;
  hasPosting: boolean;
  aiConnected: boolean;
}): ApplyWay[] {
  if (!hasPosting) return [];
  const ways: ApplyWay[] = [];
  if (saved) ways.push("forMe");
  ways.push("posting");
  if (saved && aiConnected) ways.push("myAi");
  return ways;
}

function Way({
  title,
  detail,
  primary = false,
  icon,
  onClick,
}: {
  title: string;
  detail: string;
  primary?: boolean;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-h-16 w-full items-start gap-3 rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:bg-accent active:bg-accent",
        primary && "border-2 border-primary",
      )}
    >
      <span className="mt-0.5 shrink-0 text-primary" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-base font-semibold">{title}</span>
        <span className="block text-sm text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

export function ApplyChooser({
  job,
  savedJob,
  className,
  showApplied = true,
  noLink = null,
  lazy = false,
}: {
  job: JobListing;
  savedJob: SavedJob | null | undefined;
  className?: string;
  /** Shown in Apply's place when the job has no posting link (spec 050). */
  noLink?: React.ReactNode;
  /** On a list of cards (spec 050): no request per job. An application
   * already going is read from the one open-run check the top banner
   * polls anyway (only one runs at a time). */
  lazy?: boolean;
  /** The quiet "I applied" after opening the posting; off where the stage is
   * one tap away (the phone's pinned bar). */
  showApplied?: boolean;
}) {
  const navigate = useNavigate();
  const aiConnected = useAiConnected();
  const posting = useOpenPosting(job, { showApplied });
  const forMe = useApplyForMe(savedJob?.id ?? "", { lookup: false });
  const { data: runs = [] } = useJobApplyRuns(lazy ? undefined : savedJob?.id);
  // Read from the cache the banner keeps fresh: no request, no timer per card.
  const { data: openRun } = useOpenApply(false);
  const { data: stages } = usePipelineStages();
  const appliedStage = stages?.find((s) => s.name === "Applied");
  // Applied already (spec 060): Apply stops being the main action.
  const applied =
    !!savedJob && (!!savedJob.applied_at || (!!appliedStage && savedJob.pipeline_stage_id === appliedStage.id));
  const [choosing, setChoosing] = useState(false);
  const [myAi, setMyAi] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const fromEmail = savedJob?.origin === "email";
  const going = lazy
    ? openRun && savedJob && openRun.job.job_id === savedJob.id && isOpenApply(openRun)
      ? openRun
      : undefined
    : runs.find(isOpenApply);
  const ways = applyWays({ saved: !!savedJob, hasPosting: !!webUrl(job.apply_url), aiConnected });

  // Made from an email: its link is that email, not a posting.
  if (fromEmail) return <ApplyButton job={job} fromEmail className={className} />;
  if (ways.length === 0) return <>{noLink}</>;

  const openPosting = () => {
    setBlocked(false);
    if (posting.open()) setChoosing(false);
    else setBlocked(true);
  };
  const press = () => {
    if (going) navigate(`/apply/${going.id}`);
    else if (ways.length === 1) openPosting();
    else setChoosing(true);
  };

  return (
    <>
      {applied && !going && showApplied && (
        <span className="inline-flex items-center gap-1 text-sm font-medium text-emerald-700 dark:text-emerald-400">
          <Check className="h-4 w-4" aria-hidden />
          Applied
        </span>
      )}
      <Button
        variant={applied && !going ? "outline" : "default"}
        className={cn("h-11 gap-1.5 text-base font-semibold", className)}
        onClick={press}
        disabled={forMe.pending}
      >
        {forMe.pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        {going ? "Continue applying" : applied ? "Apply again" : "Apply"}
      </Button>
      {posting.extras}
      {forMe.failed && (
        <span role="alert" className="text-xs text-destructive">
          Couldn&apos;t start. Try again.
        </span>
      )}
      {blocked && !choosing && (
        <a
          href={webUrl(job.apply_url) ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-primary underline"
        >
          Your browser stopped the new tab. Open the posting
        </a>
      )}
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent className="gap-3 sm:max-w-md">
          <DialogTitle>Apply</DialogTitle>
          <DialogDescription>How do you want to apply to {job.title}?</DialogDescription>
          <div className="space-y-2">
            {ways.includes("forMe") && (
              <Way
                primary
                icon={<Zap className="h-5 w-5" />}
                title="Apply for me"
                detail="Builds your résumé, fills every step; you check and press Submit."
                onClick={() => {
                  setChoosing(false);
                  forMe.go();
                }}
              />
            )}
            <Way
              icon={<ExternalLink className="h-5 w-5" />}
              title="Open the posting myself"
              detail="Job Catcher helps when you press Autofill."
              onClick={openPosting}
            />
            {ways.includes("myAi") && (
              <Way
                icon={<Sparkles className="h-5 w-5" />}
                title="Apply with my AI"
                detail="Your connected AI fills it with you, step by step."
                onClick={() => {
                  setChoosing(false);
                  setMyAi(true);
                }}
              />
            )}
          </div>
          {blocked && (
            <p role="alert" className="text-sm">
              Your browser stopped the new tab.{" "}
              <a
                href={webUrl(job.apply_url) ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline"
              >
                Open the posting
              </a>
            </p>
          )}
        </DialogContent>
      </Dialog>
      {forMe.dialog}
      {savedJob && ways.includes("myAi") && (
        <ApplyWithClaudeDialog savedJobId={savedJob.id} open={myAi} onOpenChange={setMyAi} />
      )}
    </>
  );
}
