import { useState } from "react";
import { Link } from "react-router-dom";
import { Building2, MapPin, DollarSign, Clock, Wifi, Trash2, Undo2, Mail } from "lucide-react";
import { ApplyChooser } from "@/components/apply/ApplyChooser";
import { ActionMenu } from "@/components/kit";
import { OriginLabel } from "@/components/jobs/OriginLabel";
import { FolderTag } from "@/components/jobs/Folders";
import { NameCheckLine } from "@/components/jobs/RenameJob";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { format, formatDistanceToNow } from "date-fns";
import { emailLabel } from "@/lib/emailUpdates";
import { stageBucket } from "@/lib/today";
import { cleanDescription, cn, formatSalary, payFrom, savedWhen } from "@/lib/utils";
import { WORKPLACE_LABEL, workplaceOf } from "@/lib/workplace";
import type { JobEmailLatest } from "@/hooks/useEmailAccount";
import {
  appliedToast,
  rememberStageBeforeApplied,
  useStageBeforeApplied,
  useToggleApplied,
} from "@/hooks/useSavedJobs";
import { usePipelineStages } from "@/hooks/useTracker";
import type { Collection, JobListing, SavedJob } from "@/types/api";

interface JobCardProps {
  job: JobListing;
  onSave?: (jobId: string) => void;
  isSaved?: boolean;
  /** Show an "Applied" badge (the saved job has an applied_at). */
  applied?: boolean;
  /** The saved-job row id — enables the "Applied / Undo" toggle. */
  savedJobId?: string;
  /** The saved job: the card then says where it came from (Claude Scout, an
   * email…) in place of the listing's feed name. */
  savedJob?: SavedJob;
  /** Opens the job's pop-up (the list in My Jobs). Without it the title links
   * to the job's page. */
  onOpen?: () => void;
  /** The email behind this job's stage, and what opening it does. */
  email?: JobEmailLatest;
  onOpenEmail?: () => void;
  /** The folders, to name the one this saved job is in (spec 049 F). */
  folders?: Pick<Collection, "id" | "name">[];
  /** A saved job's own menu: "Move to folder" (spec 051 US4). */
  onMoveToFolder?: () => void;
}

export function JobCard({
  job,
  onSave,
  isSaved = false,
  applied = false,
  savedJobId,
  savedJob,
  onOpen,
  email,
  onOpenEmail,
  folders,
  onMoveToFolder,
}: JobCardProps) {
  const toggleApplied = useToggleApplied();
  const stageBeforeApplied = useStageBeforeApplied();
  // Reading the job's history for Undo: one press at a time.
  const [undoing, setUndoing] = useState(false);
  const { data: stages } = usePipelineStages();
  const appliedStage = stages?.find((s) => s.name === "Applied");
  // Stages arrive sorted by sort_order, so [0] is the pipeline's entry point.
  const firstStage = stages?.[0];
  // The toggles only before applying or at Applied: at Interview or Offer
  // either would pull the job back (spec 066). Sure once the names are in.
  const stageName = savedJob?.pipeline_stage_id
    ? stages?.find((s) => s.id === savedJob.pipeline_stage_id)?.name
    : null;
  const bucket = stageBucket(stageName, savedJob?.applied_at ?? (applied ? "yes" : null));
  const canToggle = !!stages && (bucket === "saved" || bucket === "applied");
  const markApplied = (id: string) => {
    const from = savedJob?.pipeline_stage_id ?? null;
    rememberStageBeforeApplied(id, from);
    toggleApplied.mutate(
      { id, applied: true, stageId: appliedStage?.id ?? undefined },
      {
        onSuccess: () =>
          appliedToast(() => toggleApplied.mutate({ id, applied: false, stageId: from })),
      },
    );
  };
  const undoApplied = async (id: string) => {
    // Back to the stage it came from (after a reload too: its history says,
    // spec 070 A; else the first one), and only when it's still at Applied:
    // a job moved on since stays where it is.
    setUndoing(true);
    try {
      const stageId =
        appliedStage && savedJob?.pipeline_stage_id === appliedStage.id
          ? await stageBeforeApplied(
              id,
              appliedStage.id,
              new Map((stages ?? []).map((s) => [s.id, s.sort_order])),
              firstStage?.id ?? null,
            )
          : undefined;
      toggleApplied.mutate({ id, applied: false, stageId });
    } finally {
      setUndoing(false);
    }
  };
  const salary = formatSalary(job.salary_min, job.salary_max, job.currency, job.salary_period);
  const place = workplaceOf(job);
  const postedAgo = job.posted_at
    ? formatDistanceToNow(new Date(job.posted_at), { addSuffix: true })
    : null;

  return (
    <Card className="flex h-full flex-col transition-shadow hover:shadow-md">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {onOpen ? (
              <button
                type="button"
                onClick={onOpen}
                data-drag-ok
                className="text-left font-semibold leading-tight hover:underline"
              >
                {/* On a span: a button doesn't clamp its own text in every browser. */}
                <span className="line-clamp-2 break-words">{job.title}</span>
              </button>
            ) : (
              <Link
                to={`/jobs/${job.id}`}
                className="line-clamp-2 break-words font-semibold leading-tight hover:underline"
              >
                {job.title}
              </Link>
            )}
            <div className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
              <Building2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{job.company}</span>
            </div>
            {savedJob && <NameCheckLine savedJob={savedJob} />}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {onMoveToFolder && (
              <ActionMenu
                label={`More for ${job.title}`}
                className="-mr-2 -mt-1"
                items={[{ label: "Move to folder", onSelect: onMoveToFolder }]}
              />
            )}
            {applied && (
              // The state, with its day (069 A): "✓ Applied Dec 10".
              <Badge className="bg-done text-xs hover:bg-done">
                ✓ Applied{savedJob?.applied_at ? ` ${format(new Date(savedJob.applied_at), "MMM d")}` : ""}
              </Badge>
            )}
            {savedJob ? (
              <>
                <OriginLabel savedJob={savedJob} className="max-w-40" />
                <FolderTag collectionId={savedJob.collection_id} folders={folders} className="max-w-40" />
              </>
            ) : (
              <Badge variant="outline" className="text-xs capitalize">
                {job.source}
              </Badge>
            )}
            {job.is_expired && (
              <Badge variant="destructive" className="text-xs">
                Listing expired
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex-1 pb-2">
        <div className="space-y-1.5 text-sm text-muted-foreground">
          <div className="flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate" title={job.location}>
              {job.location}
            </span>
            {place && (
              <span
                className={cn(
                  "flex shrink-0 items-center gap-0.5",
                  place === "remote" && "text-done",
                )}
              >
                {place === "remote" && <Wifi className="h-3 w-3" aria-hidden />}
                {WORKPLACE_LABEL[place]}
              </span>
            )}
          </div>

          {salary && (
            <div className="flex items-center gap-1">
              <DollarSign className="h-3.5 w-3.5 shrink-0" />
              <span>{salary}</span>
              {job.salary_source && (
                <span className="text-xs">· {payFrom(job.salary_source)}</span>
              )}
            </div>
          )}

          {job.job_type && (
            <Badge variant="secondary" className="text-xs">
              {job.job_type.replace("_", "-").toLowerCase()}
            </Badge>
          )}
        </div>

        {/* Why the job is where it is: the email that put it there. */}
        {email && (
          <button
            type="button"
            onClick={onOpenEmail}
            className="mt-2 flex w-full items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1 text-left text-xs font-medium text-primary hover:bg-primary/15 pointer-coarse:py-2"
          >
            <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">
              {emailLabel(email.event_type)} ·{" "}
              {format(new Date(email.email_date ?? email.created_at), "MMM d")}
            </span>
          </button>
        )}

        {cleanDescription(job.description ?? job.description_preview) && (
          <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">
            {cleanDescription(job.description ?? job.description_preview)}
          </p>
        )}
      </CardContent>

      <CardFooter className="flex items-center justify-between gap-2 pt-2">
        {/* A saved job says when you saved it, or applied (spec 044). */}
        {savedJob ? (
          savedWhen(savedJob) && (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="h-3 w-3" aria-hidden />
              {savedWhen(savedJob)}
            </span>
          )
        ) : postedAgo && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="h-3 w-3" />
            {postedAgo}
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {/* One state and one action (spec 053): the "✓ Applied" badge up
              top is the state; down here, before you apply, the action is
              Apply, with "Mark as applied" as a plain text action beside it; after,
              only a quiet "Undo applied". Either also moves the stage so the
              board agrees with the list. Undo returns the job to the stage it
              came from (spec 066). */}
          {savedJobId && canToggle && (
            <Button
              variant="ghost"
              size="sm"
              disabled={toggleApplied.isPending || undoing}
              aria-label={applied ? "Undo: I haven't applied" : "Mark as applied"}
              onClick={() => (applied ? void undoApplied(savedJobId) : markApplied(savedJobId))}
              className="h-7 text-xs text-muted-foreground max-md:min-h-11"
            >
              {applied ? (
                <>
                  <Undo2 className="mr-1 h-3.5 w-3.5" aria-hidden />
                  Undo applied
                </>
              ) : (
                // An action, not a state (069 A): no tick, a verb.
                "Mark as applied"
              )}
            </Button>
          )}
          {onSave && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onSave(job.id)}
              className={
                isSaved
                  ? "h-7 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                  : "h-7 text-xs"
              }
            >
              {isSaved ? (
                <>
                  <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden />
                  Remove
                </>
              ) : (
                "Save"
              )}
            </Button>
          )}
          {/* The one Apply, the same chooser as the job's page (spec 050);
              gone once you applied (the job's page still opens the posting). */}
          {!applied && (
            <ApplyChooser
              job={job}
              savedJob={savedJob}
              className="h-7 text-xs max-md:min-h-11"
              showApplied={false}
              lazy
            />
          )}
        </div>
      </CardFooter>
    </Card>
  );
}
