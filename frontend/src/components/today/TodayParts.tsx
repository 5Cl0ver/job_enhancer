/**
 * The smaller parts of Today (spec 061, US2): Getting started as one strip,
 * the stage counts, Next to apply, and My Jobs · recently moved.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { RowList, Row, Section, StatusChip } from "@/components/kit";
import { GettingStarted, checklistLabel, gettingStartedOpen } from "@/components/onboarding/GettingStarted";
import { useResumes } from "@/hooks/useAI";
import { useOnboarding } from "@/hooks/useOnboarding";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { usePipelineStages } from "@/hooks/useTracker";
import { NAMES } from "@/lib/names";
import {
  BUCKETS,
  BUCKET_LABEL,
  furthestBucket,
  postedAge,
  readyToApply,
  recentlyMoved,
  shortDay,
  stageCounts,
} from "@/lib/today";
import { dateTimeText } from "@/lib/inboxChecks";
import { closedHiddenText, postingClosed } from "@/lib/postingCheck";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Getting started, folded to one strip until it's done; open it for the list. */
export function StartStrip() {
  const { data } = useOnboarding();
  const [open, setOpen] = useState(false);
  if (!gettingStartedOpen(data)) return null;
  const next = data.items.find((i) => i.required && !i.done);
  const pct = Math.round((data.required_done / data.required_total) * 100);
  return (
    <div data-testid="start-strip" className="rounded-card border bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-14 w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left md:px-6"
      >
        <span className="text-base font-semibold">Getting started</span>
        <span className="text-sm text-muted-foreground">
          {data.required_done} of {data.required_total} done
        </span>
        <span aria-hidden className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-secondary">
          <span className="block h-full rounded-full bg-foreground" style={{ width: `${pct}%` }} />
        </span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-quiet transition-transform", open && "rotate-180")}
          aria-hidden
        />
        <span className="sr-only">{open ? "Hide the list" : `Show the list${next ? `, next: ${checklistLabel(next.key)}` : ""}`}</span>
      </button>
      {open && (
        <div className="border-t border-divider px-4 py-3 md:px-6">
          <GettingStarted listOnly />
        </div>
      )}
    </div>
  );
}

/** Saved · Applied · Interviewing · Offers, the furthest one in ink. */
export function StageCounts() {
  const { data: saved, isLoading } = useSavedJobs();
  const { data: stages, isLoading: stagesLoading } = usePipelineStages();
  // Wait for the stage names too: without them every job counts as Saved.
  if (isLoading || !saved || stagesLoading || !stages) return null;
  const counts = stageCounts(saved, new Map(stages.map((s) => [s.id, s.name])));
  const mark = furthestBucket(counts);
  return (
    <section aria-label="Jobs by stage" className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {BUCKETS.map((b) => {
        const ink = b === mark;
        return (
          <Link
            key={b}
            to="/jobs"
            className={cn(
              "flex flex-col gap-1.5 rounded-card p-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              ink ? "bg-foreground text-background hover:bg-foreground/90" : "border bg-card hover:bg-accent/60",
            )}
          >
            <span className={cn("text-sm", ink ? "text-background/70" : "text-quiet")}>{BUCKET_LABEL[b]}</span>
            <span className="font-display text-[44px] leading-none">{counts[b]}</span>
          </Link>
        );
      })}
    </section>
  );
}

/** The jobs that moved last: name, stage, what goes with it, when. */
export function RecentlyMoved() {
  const { data: saved, isLoading } = useSavedJobs();
  const { data: stages = [] } = usePipelineStages();
  const { data: resumes = [] } = useResumes({ withMade: true });
  if (isLoading || !saved) return null;
  const names = new Map(stages.map((s) => [s.id, s.name]));
  const open = saved.filter((j) => !j.is_archived);
  const rows = recentlyMoved(open, 4);
  const now = new Date();
  return (
    <Section
      label="My Jobs · recently moved"
      action={
        open.length > 0 && (
          <Link to="/jobs" className="underline-offset-4 hover:underline">
            All {open.length} {open.length === 1 ? "job" : "jobs"}
          </Link>
        )
      }
    >
      {rows.length === 0 ? (
        <p className="text-base text-muted-foreground">
          No jobs yet.{" "}
          <Link to="/find" className="font-medium text-foreground underline-offset-4 hover:underline">
            Find one
          </Link>
        </p>
      ) : (
        <RowList>
          {rows.map((j) => {
            const stage = j.pipeline_stage_id ? names.get(j.pipeline_stage_id) : undefined;
            const file = j.resume_id ? resumes.find((r) => r.id === j.resume_id)?.filename : null;
            const resume = file?.replace(/\.(pdf|docx?)$/i, "");
            const files = [resume ?? NAMES.mainResume, j.cover_letter_id ? "Letter" : null].filter(Boolean).join(" · ");
            return (
              <Row
                key={j.id}
                to={`/jobs/${j.job_listing_id}`}
                title={j.job_listing?.title ?? "A job"}
                detail={j.job_listing?.company}
                trailing={
                  <>
                    {/* A long custom stage name ends in "…", never pushes the row. */}
                    <StatusChip stage={stage ?? "Saved"} className="max-w-40">
                      <span className="truncate">{stage ?? "Saved"}</span>
                    </StatusChip>
                    <StatusChip tone="neutral" className="max-w-48 truncate max-sm:hidden">
                      {files}
                    </StatusChip>
                    <span className="text-sm text-quiet md:w-20 md:text-right">{shortDay(j.last_stage_change, now)}</span>
                  </>
                }
              />
            );
          })}
        </RowList>
      )}
    </Section>
  );
}

/** Next to apply (spec 065): your newest saved jobs you haven't applied to,
 * each with when you saved it, how fresh the posting is, whether its résumé
 * and letter are ready, and one Apply button to the job (its files sit there). */
export function NextToApply() {
  const [showClosed, setShowClosed] = useState(false);
  const { data: saved, isLoading } = useSavedJobs();
  const { data: stages, isLoading: stagesLoading } = usePipelineStages();
  const { data: resumes = [] } = useResumes({ withMade: true });
  // Wait for the stage names too: without them every job looks unapplied.
  if (isLoading || !saved || stagesLoading || !stages) return null;
  const names = new Map(stages.map((s) => [s.id, s.name]));
  // A posting that looks closed (spec 070 B) drops out; one line says how
  // many, and "show" brings them back, marked.
  const all = readyToApply(saved, names, Infinity);
  const closed = all.filter(postingClosed).length;
  const rows = (showClosed ? all : all.filter((j) => !postingClosed(j))).slice(0, 5);
  if (rows.length === 0 && closed === 0) return null;
  const now = new Date();
  const waiting = all.length - (showClosed ? 0 : closed);
  return (
    <Section
      label="Next to apply"
      action={
        waiting > rows.length && (
          <Link to="/jobs" className="underline-offset-4 hover:underline">
            All {waiting} not applied yet
          </Link>
        )
      }
    >
      {closed > 0 && (
        <p data-testid="closed-hidden" className="-mt-1 mb-2 text-sm text-quiet">
          {closedHiddenText(closed, showClosed)} ·{" "}
          <button
            type="button"
            className="min-h-11 font-medium text-foreground underline-offset-4 hover:underline md:min-h-0"
            onClick={() => setShowClosed((s) => !s)}
          >
            {showClosed ? "hide" : "show"}
          </button>
        </p>
      )}
      <RowList>
        {rows.map((j) => {
          const age = postedAge(j.job_listing?.posted_at, now);
          const gone = postingClosed(j);
          // Its own résumé, else your usual one (if you have any).
          const resume = j.resume_id ? "Its own résumé" : resumes.length > 0 ? "Your usual résumé" : "No résumé yet";
          const letter = `${resume} · ${j.cover_letter_id ? "letter ready" : "no letter yet"}`;
          return (
            <Row
              key={j.id}
              title={<span className="whitespace-normal">{j.job_listing?.title ?? "A job"}</span>}
              detail={
                <>
                  {j.job_listing?.company}
                  {j.scout?.fit_score != null && ` · fit ${Math.round(j.scout.fit_score)}`} · saved{" "}
                  {dateTimeText(j.created_at, now)}
                  <span className="block text-xs text-quiet">{letter}</span>
                </>
              }
              trailing={
                <>
                  {gone && (
                    <StatusChip tone="problem" className="max-sm:order-2">
                      Closed
                    </StatusChip>
                  )}
                  {age && !gone && (
                    <StatusChip tone={age.fresh ? "done" : "neutral"} className="max-sm:order-2">
                      {age.text}
                    </StatusChip>
                  )}
                  <Button asChild size="sm" className="h-11 md:h-9">
                    <Link to={`/jobs/${j.job_listing_id}`}>Apply</Link>
                  </Button>
                </>
              }
            />
          );
        })}
      </RowList>
    </Section>
  );
}
