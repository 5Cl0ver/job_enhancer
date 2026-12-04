import { Building2, MapPin, DollarSign, Clock, Wifi, ArrowLeft, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { formatDistanceToNow, format } from "date-fns";
import { ApplyChooser } from "@/components/apply/ApplyChooser";
import { MatchScore } from "@/components/jobs/MatchScore";
import { AddPostingLink } from "@/components/jobs/RenameJob";
import { OriginLabel } from "@/components/jobs/OriginLabel";
import { MoreSection } from "@/components/common/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useIsPhone } from "@/hooks/useIsPhone";
import { cleanDescription, cn, formatSalary, payFrom } from "@/lib/utils";
import { WORKPLACE_LABEL, placeLine, workplaceOf } from "@/lib/workplace";
import type { JobListing, SavedJob } from "@/types/api";

interface JobDetailProps {
  job: JobListing;
  onSave?: () => void;
  isSaved?: boolean;
  /** My Jobs isn't read yet: whether it's saved isn't known, so neither
   * Save nor the posting's source shows (spec 053). */
  savedLoading?: boolean;
  /** My Jobs couldn't be read: say so, with Retry, in Save's place. */
  onSavedRetry?: () => void;
  /** The saved job's stage control: in Status on a computer, in the bar
   * pinned to the bottom on a phone. */
  stage?: React.ReactNode;
  /** The saved job, when it is one: says where it came from by the title. */
  savedJob?: SavedJob | null;
  /** Status: where the job stands, its emails, the follow-up. */
  status?: React.ReactNode;
  /** Files: the résumé and letter for this job, and Build. */
  files?: React.ReactNode;
  /** Everything else (where it's from, rename, write to the company…), folded. */
  more?: React.ReactNode;
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3 rounded-xl border bg-card p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** The posting's own text, folded under its name (spec 049 F). Open from the
 * start on a job you haven't saved: there's little else to read. */
function Description({ text, open }: { text: string | null; open: boolean }) {
  return (
    <details open={open || undefined} className="group rounded-xl border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        Description
        <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <div className="border-t p-4">
        {text ? (
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
            {text}
          </div>
        ) : (
          <p className="text-sm italic text-muted-foreground">
            No description here. Open the posting for the details.
          </p>
        )}
      </div>
    </details>
  );
}

/**
 * One job's page (spec 049 F): the header, ONE Apply button (pinned to the
 * bottom on a phone) that asks how to apply, then Status, Files, Why it fits
 * and the description folded; anything else under More.
 */
export function JobDetail({
  job,
  onSave,
  isSaved = false,
  savedLoading = false,
  onSavedRetry,
  stage,
  savedJob,
  status,
  files,
  more,
}: JobDetailProps) {
  const phone = useIsPhone();
  const salary = formatSalary(job.salary_min, job.salary_max, job.currency, job.salary_period);
  const place = workplaceOf(job);
  const postedAgo = job.posted_at
    ? formatDistanceToNow(new Date(job.posted_at), { addSuffix: true })
    : null;
  const postedDate = job.posted_at
    ? format(new Date(job.posted_at), "MMM d, yyyy")
    : null;

  const saveButton =
    onSave &&
    !savedLoading &&
    (isSaved ? (
      <Button
        variant="ghost"
        onClick={onSave}
        className="h-11 text-muted-foreground hover:bg-destructive/10 hover:text-destructive md:h-9"
      >
        <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
        Remove
      </Button>
    ) : (
      <Button variant="outline" className="h-11 md:h-9" onClick={onSave}>
        Save job
      </Button>
    ));

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {/* Back link (a phone has the back arrow in its top bar instead) */}
      <Link
        to="/jobs"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground max-md:hidden"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to My Jobs
      </Link>

      {/* Header */}
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <h1 className="min-w-0 break-words text-2xl font-bold leading-tight">{job.title}</h1>
          {savedJob ? (
            <OriginLabel savedJob={savedJob} className="mt-1.5 max-w-[45%] shrink-0" />
          ) : savedLoading ? null : (
            <Badge variant="outline" className="shrink-0 capitalize">
              {job.source}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <span className="flex items-center gap-1">
            <Building2 className="h-4 w-4" />
            {job.company}
          </span>
          <span className="flex min-w-0 items-center gap-1 break-words">
            <MapPin className="h-4 w-4 shrink-0" />
            {placeLine(job)}
          </span>
          {place && (
            <span className={cn("flex items-center gap-1", place === "remote" && "text-green-600")}>
              {place === "remote" && <Wifi className="h-4 w-4" aria-hidden />}
              {WORKPLACE_LABEL[place]}
            </span>
          )}
          {salary && (
            <span className="flex items-center gap-1">
              <DollarSign className="h-4 w-4" />
              {salary}
              {job.salary_source && (
                <span title={job.pay_said ? `The posting says: ${job.pay_said}` : undefined}>
                  · {payFrom(job.salary_source)}
                </span>
              )}
            </span>
          )}
          {postedAgo && (
            <span className="flex items-center gap-1" title={postedDate ?? undefined}>
              <Clock className="h-4 w-4" />
              {postedAgo}
            </span>
          )}
          {job.job_type && (
            <Badge variant="secondary" className="capitalize">
              {job.job_type.replace("_", "-").toLowerCase()}
            </Badge>
          )}
        </div>
      </div>

      {/* The one Apply (a computer: here; a phone: the pinned bar below). */}
      <div className="flex flex-wrap items-center gap-2">
        {!phone && (
          <ApplyChooser
            job={job}
            savedJob={savedJob}
            className="min-w-40"
            noLink={<AddPostingLink savedJob={savedJob} />}
          />
        )}
        {saveButton}
        {onSavedRetry && (
          <p role="alert" className="flex items-center gap-1 text-sm text-destructive">
            Couldn't check My Jobs.
            <Button variant="link" className="h-11 px-1 md:h-9" onClick={onSavedRetry}>
              Retry
            </Button>
          </p>
        )}
      </div>

      {isSaved && status && (
        <Part title="Status">
          {!phone && stage && <div className="flex items-center gap-2">{stage}</div>}
          {status}
        </Part>
      )}
      {isSaved && files && <Part title="Files">{files}</Part>}

      {/* How well your résumé covers this job's named skills. */}
      <MatchScore jobId={job.id} />

      <Description text={job.description ? cleanDescription(job.description) : null} open={!isSaved} />

      {isSaved && more && <MoreSection>{more}</MoreSection>}

      {/* Phone: the stage and Apply stay in reach, above the tab bar. The page
          leaves room for this bar (JobDetailPage). */}
      {phone && (
        <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-2 border-t bg-background px-4 py-2">
          {stage}
          <ApplyChooser
            job={job}
            savedJob={savedJob}
            className="min-w-0 flex-1"
            showApplied={false}
            noLink={<AddPostingLink savedJob={savedJob} className="h-11 min-w-0 flex-1" />}
          />
        </div>
      )}
    </div>
  );
}
