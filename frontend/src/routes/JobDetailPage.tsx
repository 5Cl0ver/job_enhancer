import { Link, useParams, useNavigate } from "react-router-dom";
import { useJob } from "@/hooks/useJobs";
import { savedJobPath, useSavedJobId, useSaveJob, useUnsaveJob } from "@/hooks/useSavedJobs";
import { useUndoRemove } from "@/hooks/useUndoRemove";
import { JobDetail } from "@/components/jobs/JobDetail";
import { JobEmails } from "@/components/email/JobEmails";
import { JobActions } from "@/components/jobs/JobActions";
import { NameCheck, RenameButton } from "@/components/jobs/RenameJob";
import { SameJobButton } from "@/components/jobs/SameJob";
import { WhereFrom } from "@/components/jobs/WhereFrom";
import { JobResumeType } from "@/components/scout/JobResumeType";
import { JobResumePicker } from "@/components/jobs/JobResumePicker";
import { JobCoverLetterPicker } from "@/components/jobs/JobCoverLetterPicker";
import { JobDocuments } from "@/components/ai/JobDocuments";
import { JobDraftBox } from "@/components/answers/JobDraftBox";
import { StagePicker } from "@/components/jobs/StagePicker";
import { WhatYouSent } from "@/components/apply/WhatYouSent";
import { ApplyLog } from "@/components/apply/ApplyLog";
import { Skeleton } from "@/components/ui/skeleton";
import { useProfile } from "@/hooks/useProfile";
import { usePipelineStages } from "@/hooks/useTracker";
import { useAiWritingOn } from "@/hooks/useUsage";
import { DEFAULT_FOLLOW_UP_DAYS, followUpLine } from "@/lib/checkIn";
import { localDay } from "@/lib/dates";
import { ME } from "@/lib/me";
import type { SavedJob } from "@/types/api";

/** "In Phone Screen since Aug 20 · Follow up in 5 days": where the job stands
 * in words, with when it got there and when to follow up. */
function StageSince({ savedJob }: { savedJob: SavedJob }) {
  const { data: stages = [] } = usePipelineStages();
  const { data: profile } = useProfile();
  const stage = stages.find((s) => s.id === savedJob.pipeline_stage_id);
  if (!stage) return null;
  const followUp = followUpLine(
    savedJob,
    stage.name,
    profile?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS,
  );
  return (
    <div className="space-y-0.5 text-sm text-muted-foreground">
      <p>
        In <span className="font-medium text-foreground">{stage.name}</span> since{" "}
        {localDay(savedJob.last_stage_change, { month: "short", day: "numeric", year: "numeric" })}
      </p>
      {followUp && (
        <p>
          {followUp} ·{" "}
          <Link to={`${ME.account}#follow-up`} className="text-primary underline-offset-2 hover:underline">
            change days
          </Link>
        </p>
      )}
    </div>
  );
}

/** Full detail view for one job listing (reached by clicking a card title). */
export function JobDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { data: job, isLoading, isError } = useJob(id);
  // `savedLoading`: My Jobs not read yet (a slow wake-up): the page never says
  // "Save job" or the posting's source for a job that's saved (spec 053).
  const {
    savedJobId,
    savedJob,
    isLoading: savedLoading,
    isError: savedFailed,
    retry: retrySaved,
  } = useSavedJobId(id);
  const saveJob = useSaveJob();
  const unsaveJob = useUnsaveJob();
  const aiOn = useAiWritingOn();

  // Remove waits for the Undo toast (spec 050): back to My Jobs, where the
  // job is already gone from the list until the toast goes.
  const undo = useUndoRemove({
    scope: "saved-jobs",
    path: savedJobPath,
    remove: (sid) => unsaveJob.mutateAsync(sid),
    failText: "Couldn't remove the job",
  });
  const isSaved = !!savedJobId && !undo.hidden.has(savedJobId);
  const toggleSave = () => {
    if (isSaved && savedJobId) {
      navigate("/jobs");
      undo.removeWithUndo(savedJobId, "Job removed");
    } else saveJob.mutate({ job_listing_id: id });
  };

  return (
    // max-md:pb-16: room for the phone's pinned Stage / Apply bar, below the
    // last thing on the page.
    <div className="container mx-auto max-w-3xl max-md:pb-16 md:px-4 md:py-6">
      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : isError || !job ? (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-6 text-center text-sm text-destructive">
          Couldn't load this job. It may have been removed.
        </div>
      ) : (
        <JobDetail
          job={job}
          isSaved={isSaved}
          savedLoading={savedLoading || savedFailed}
          onSavedRetry={savedFailed ? retrySaved : undefined}
          onSave={toggleSave}
          stage={savedJob ? <StagePicker savedJob={savedJob} /> : null}
          savedJob={savedJob}
          status={
            savedJob && (
              <>
                <NameCheck savedJob={savedJob} />
                <StageSince savedJob={savedJob} />
                <WhatYouSent savedJobId={savedJob.id} />
                <ApplyLog savedJobId={savedJob.id} />
                <JobEmails jobListingId={id} sayWhenNone />
              </>
            )
          }
          files={
            savedJob && (
              <>
                <JobResumeType jobListingId={id} />
                <JobResumePicker jobListingId={id} />
                {/* Right under the résumé, always there (spec 039). */}
                <JobCoverLetterPicker jobListingId={id} company={job.company} />
                {/* Résumés and letters saved for this job — built here or
                    written by your AI. */}
                <JobDocuments jobListingId={job.id} company={job.company} besidePickers />
                {/* An application question, drafted for this job (050 F). */}
                <JobDraftBox savedJobId={savedJob.id} />
                {/* The app's own AI writing: only while it's on (spec 039). */}
                {aiOn && (
                  <Link
                    to={`/ai-apply?job=${id}`}
                    className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-2 hover:underline"
                  >
                    Tailored résumé and letter ›
                  </Link>
                )}
              </>
            )
          }
          more={
            savedJob && (
              <>
                <div className="flex flex-wrap gap-1">
                  {/* A job made from an email may really be one already saved. */}
                  <SameJobButton
                    savedJob={savedJob}
                    onLinked={(r) => navigate(`/jobs/${r.job_listing_id}`, { replace: true })}
                  />
                  <RenameButton savedJob={savedJob} />
                </div>
                <WhereFrom savedJob={savedJob} />
                {/* The same actions the board's pop-up has. */}
                <JobActions page savedJob={savedJob} listing={job} />
              </>
            )
          }
        />
      )}
    </div>
  );
}
