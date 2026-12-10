import { useState } from "react";
import { ArrowLeft, ChevronDown, Loader2 } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { formatDistanceToNow, format } from "date-fns";
import { MoveToDialog } from "@/components/jobs/Folders";
import { OriginLabel } from "@/components/jobs/OriginLabel";
import { useOpenApplication } from "@/components/jobs/OpenApplication";
import { ActionMenu, type ActionMenuItem } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { cleanDescription, cn, formatSalary, payFrom } from "@/lib/utils";
import { WORKPLACE_LABEL, placeLine, workplaceOf } from "@/lib/workplace";
import type { JobListing, SavedJob } from "@/types/api";

interface JobDetailProps {
  job: JobListing;
  /** Save a job that isn't saved; on a saved one, Remove (in the ⋯ menu). */
  onSave?: () => void;
  isSaved?: boolean;
  /** Save job was pressed and the server hasn't answered yet. */
  saving?: boolean;
  /** My Jobs isn't read yet: whether it's saved isn't known, so neither
   * Save nor the posting's source shows (spec 053). */
  savedLoading?: boolean;
  /** My Jobs couldn't be read: say so, with Retry, in Save's place. */
  onSavedRetry?: () => void;
  /** The saved job, when it is one. */
  savedJob?: SavedJob | null;
  /** Something to check first (a name read from an email), above the rest. */
  notice?: React.ReactNode;
  /** Where the job stands: the stage bar. */
  stage?: React.ReactNode;
  /** Sending with this job: the résumé and cover-letter tiles. */
  sending?: React.ReactNode;
  /** Do you have these? */
  skills?: React.ReactNode;
  /** The right-hand column: Job Catcher and What happened. */
  aside?: React.ReactNode;
  /** Everything used less often, folded under "More for this job". */
  more?: React.ReactNode;
  /** More choices for the ⋯ menu. */
  menuItems?: ActionMenuItem[];
}

/** The posting's own text (spec 061): the start of it, then all of it on
 * a tap. Open from the start on a job you haven't saved. */
function About({ text, open: startOpen }: { text: string | null; open: boolean }) {
  const [open, setOpen] = useState(startOpen);
  // Folded: its first paragraph (clamped if that alone is long).
  const first = text?.split(/\n\s*\n/)[0]?.trim() ?? "";
  const long = !!text && (first.length < text.trim().length || first.length > 420);
  return (
    <section aria-label="About the job" className="flex flex-col gap-3 rounded-card border bg-card p-5 md:p-6">
      <h2 className="text-lg font-semibold">About the job</h2>
      {text ? (
        <>
          <div
            className={cn(
              "whitespace-pre-wrap break-words text-base leading-relaxed text-foreground/85",
              long && !open && "line-clamp-4",
            )}
          >
            {long && !open ? first : text}
          </div>
          {long && (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
              className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium underline-offset-4 hover:underline md:min-h-0"
            >
              {open ? "Show less" : "Read the whole posting"}
              <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
            </button>
          )}
        </>
      ) : (
        <p className="text-base text-muted-foreground">No description here. Open the posting for the details.</p>
      )}
    </section>
  );
}

/** "More for this job": the things used less often, one tap away. */
function More({ children }: { children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        More for this job
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="flex flex-col gap-4 pt-2">{children}</div>
    </details>
  );
}

/** Back where you came from (Find, an email, My Jobs); "My Jobs" when the
 * page was opened straight from a link or landed on by a redirect (sign-in,
 * an old address), where going back would leave the app. React Router keeps
 * how far into the app's history this is in `idx`, as the phone's top bar
 * reads it. A phone has the back arrow in its top bar. */
function BackLink() {
  const navigate = useNavigate();
  useLocation(); // read again on every move
  const cls = "inline-flex items-center gap-1 self-start text-sm text-quiet hover:text-foreground max-md:hidden";
  const inApp = ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;
  if (inApp)
    return (
      <button type="button" className={cls} onClick={() => navigate(-1)}>
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        Back
      </button>
    );
  return (
    <Link to="/jobs" className={cls}>
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
      My Jobs
    </Link>
  );
}

/**
 * One job's page (spec 061, US3): the company line and title, Move to
 * folder and the one main button, Open application; the stage bar; then
 * what you're sending with it, the skills check and the posting, with Job
 * Catcher and what happened beside them. Anything else under More.
 */
export function JobDetail({
  job,
  onSave,
  isSaved = false,
  saving = false,
  savedLoading = false,
  onSavedRetry,
  savedJob,
  notice,
  stage,
  sending,
  skills,
  aside,
  more,
  menuItems = [],
}: JobDetailProps) {
  const apply = useOpenApplication(job, savedJob);
  const [moving, setMoving] = useState(false);
  const salary = formatSalary(job.salary_min, job.salary_max, job.currency, job.salary_period);
  const place = workplaceOf(job);
  const postedAgo = job.posted_at ? formatDistanceToNow(new Date(job.posted_at), { addSuffix: true }) : null;
  const postedDate = job.posted_at ? format(new Date(job.posted_at), "MMM d, yyyy") : null;
  const saved = isSaved && !!savedJob;

  const items: ActionMenuItem[] = [...apply.menuItems, ...menuItems];
  if (isSaved && onSave) items.push({ label: "Remove job", destructive: true, onSelect: onSave });
  // Named for what it holds (spec 066), never "More for this job": that's
  // the fold-out further down.
  const menuLabel = apply.menuItems.length
    ? isSaved && onSave
      ? "Other ways to apply, or remove"
      : "Other ways to apply"
    : "More choices for this job";

  const meta = [
    <span key="co" className="font-medium text-foreground">
      {job.company}
    </span>,
    <span key="where" className="min-w-0 break-words">
      {placeLine(job)}
    </span>,
    place && <span key="wp">{WORKPLACE_LABEL[place]}</span>,
    salary && (
      <span key="pay">
        {salary}
        {job.salary_source && (
          <span title={job.pay_said ? `The posting says: ${job.pay_said}` : undefined}>
            {" "}
            · {payFrom(job.salary_source)}
          </span>
        )}
      </span>
    ),
    postedAgo && (
      <span key="posted" title={postedDate ?? undefined}>
        {postedAgo}
      </span>
    ),
    job.job_type && (
      <span key="type" className="capitalize">
        {job.job_type.replace("_", "-").toLowerCase()}
      </span>
    ),
  ].filter(Boolean);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 md:gap-7">
      <BackLink />

      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-5">
        <div className="flex min-w-0 flex-[1_1_30rem] flex-col gap-3">
          <div className="flex min-w-0 items-start gap-2.5 text-[15px] text-muted-foreground">
            <span
              aria-hidden
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-sm font-bold text-background"
            >
              {(job.company || "?").trim().charAt(0).toUpperCase()}
            </span>
            <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-1">
              {meta.map((m, i) => (
                <span key={i} className="contents">
                  {i > 0 && <span aria-hidden>·</span>}
                  {m}
                </span>
              ))}
            </p>
          </div>
          <h1 className="break-words">{job.title}</h1>
          {savedJob ? (
            <OriginLabel savedJob={savedJob} className="text-sm text-quiet" />
          ) : savedLoading ? null : (
            <span className="text-sm capitalize text-quiet">{job.source}</span>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2 md:items-end">
          <div className="flex flex-wrap items-center gap-2.5">
            {saved ? (
              <Button variant="outline" className="max-md:flex-1" onClick={() => setMoving(true)}>
                Move to folder
              </Button>
            ) : (
              onSave &&
              !savedLoading && (
                <Button variant="outline" onClick={onSave} disabled={saving}>
                  {saving && <Loader2 className="animate-spin" aria-hidden />}
                  {saving ? "Saving…" : "Save job"}
                </Button>
              )
            )}
            {/* A phone: the main button on its own line, first. */}
            <span className="contents max-md:flex max-md:basis-full max-md:order-first max-md:[&>*]:flex-1">
              {apply.main}
            </span>
            {items.length > 0 && <ActionMenu label={menuLabel} items={items} />}
            {apply.extras}
          </div>
          {/* Can Job Catcher fill it here? One quiet line (spec 066). */}
          {apply.hint}
        </div>
      </header>

      {onSavedRetry && (
        <p role="alert" className="flex items-center gap-1 text-sm text-problem">
          Couldn't check My Jobs.
          <Button variant="link" className="h-11 px-1 md:h-9" onClick={onSavedRetry}>
            Retry
          </Button>
        </p>
      )}

      {notice}
      {saved && stage}

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_34rem] flex-col gap-5">
          {saved && sending}
          {skills}
          <About text={job.description ? cleanDescription(job.description) : null} open={!isSaved} />
        </div>
        {saved && aside && <aside className="flex min-w-0 flex-[1_1_18rem] flex-col gap-5">{aside}</aside>}
      </div>
      {saved && more && <More>{more}</More>}

      {savedJob && <MoveToDialog open={moving} onOpenChange={setMoving} jobs={[savedJob]} />}
    </div>
  );
}
