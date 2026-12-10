import { Link, useParams, useNavigate } from "react-router-dom";
import { useJob } from "@/hooks/useJobs";
import { savedJobPath, useSavedJobId, useUnsaveJob } from "@/hooks/useSavedJobs";
import { useSaveWithUndo } from "@/hooks/useSaveWithUndo";
import { useUndoRemove } from "@/hooks/useUndoRemove";
import { JobDetail } from "@/components/jobs/JobDetail";
import { JobActions } from "@/components/jobs/JobActions";
import { JobFileTiles } from "@/components/jobs/JobFileTiles";
import { JobCatcherCard, WhatHappened } from "@/components/jobs/JobSide";
import { NameCheck, RenameButton } from "@/components/jobs/RenameJob";
import { SameJobButton } from "@/components/jobs/SameJob";
import { SkillChips } from "@/components/jobs/SkillChips";
import { StageBar } from "@/components/jobs/StageBar";
import { WhereFrom } from "@/components/jobs/WhereFrom";
import { JobResumeType } from "@/components/scout/JobResumeType";
import { JobDocuments } from "@/components/ai/JobDocuments";
import { JobDraftBox } from "@/components/answers/JobDraftBox";
import { ApplyLog } from "@/components/apply/ApplyLog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAiWritingOn } from "@/hooks/useUsage";

/**
 * A job's own page (spec 061, US3), at /jobs/:id. JobDetail lays it out;
 * this page reads the job and whether it's saved, and hands it the parts.
 */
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
  // The one save (spec 066): Saving…, then the toast with Undo, or
  // "Already in My Jobs".
  const saving = useSaveWithUndo();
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
    } else saving.saveOne({ id, title: job?.title });
  };

  if (isLoading)
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (isError || !job)
    return (
      <p className="mx-auto max-w-3xl rounded-card bg-problem-soft p-6 text-center text-base text-problem">
        Couldn't load this job. It may have been removed.
      </p>
    );

  return (
    <JobDetail
      job={job}
      isSaved={isSaved}
      saving={saving.busy.has(id)}
      savedLoading={savedLoading || savedFailed}
      onSavedRetry={savedFailed ? retrySaved : undefined}
      onSave={toggleSave}
      savedJob={savedJob}
      notice={savedJob && <NameCheck savedJob={savedJob} />}
      stage={savedJob && <StageBar savedJob={savedJob} />}
      sending={savedJob && <JobFileTiles job={job} savedJob={savedJob} />}
      skills={<SkillChips jobId={job.id} savedJobId={savedJob?.id} />}
      aside={
        savedJob && (
          <>
            <JobCatcherCard job={job} />
            <WhatHappened savedJob={savedJob} />
          </>
        )
      }
      more={
        savedJob && (
          <>
            {/* The application log of the newest one sent. */}
            <ApplyLog savedJobId={savedJob.id} />
            {/* An application question, drafted for this job (050 F). */}
            <JobDraftBox savedJobId={savedJob.id} />
            <JobResumeType jobListingId={id} />
            {/* Résumés written for this job, built here or by your AI. */}
            <JobDocuments jobListingId={job.id} company={job.company} besidePickers />
            {/* The app's own AI writing: only while it's on (spec 039). */}
            {aiOn && (
              <Link
                to={`/ai-apply?job=${id}`}
                className="inline-flex min-h-11 items-center text-sm font-medium underline-offset-4 hover:underline"
              >
                Tailored résumé and letter ›
              </Link>
            )}
            <WhereFrom savedJob={savedJob} />
            <div className="flex flex-wrap gap-1">
              {/* A job made from an email may really be one already saved. */}
              <SameJobButton
                savedJob={savedJob}
                onLinked={(r) => navigate(`/jobs/${r.job_listing_id}`, { replace: true })}
              />
              <RenameButton savedJob={savedJob} />
            </div>
            {/* Write to the company, research it, Reach out, never this site. */}
            <JobActions page savedJob={savedJob} listing={job} />
          </>
        )
      }
    />
  );
}
