/**
 * The Inbox by email check (spec 062). Every check the app ran sits under
 * its own date and time, with what it read and what it moved:
 *
 *   Today, 9:14 AM · Email check                                  ˅
 *   Read 120 emails · 3 about your jobs · moved 1 job by itself
 *     N  Northwind Labs · Frontend Developer
 *        Interview email · came Yesterday, 4:02 PM
 *        ✓ Moved by itself: Applied → Interview
 *        [Move to… ˅] [Undo move] Show email
 *     + 2 other emails · no job changed
 *
 * The newest check is open; older ones show their line and open on a tap.
 * Five checks at first, "Show older checks" for more (no endless list).
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ArrowRight, Check as CheckIcon, ChevronDown, CircleDot, Loader2, Minus } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  mergePages,
  useClearUpdates,
  useEmailUpdates,
  canChangeJob,
  usePutOnJob,
  useUndoPutOn,
  useReviewEvent,
  useScanRuns,
  undoSaid,
  type DetectedEvent,
} from "@/hooks/useEmailAccount";
import { useMoveJobStage, usePipelineStages } from "@/hooks/useTracker";
import { useUndoUnlink, useUnlinkEvent } from "@/hooks/useJobLinks";
import {
  buildChecks,
  checkKind,
  checkSummary,
  dateTimeText,
  outcomeOf,
  splitCheck,
  type Check,
  type OutcomeTone,
} from "@/lib/inboxChecks";
import { emailLabel } from "@/lib/emailUpdates";
import { inboxSection, jobName, whoOf } from "@/lib/inboxSections";
import { Section } from "@/components/kit";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { EmailViewer } from "@/components/email/EmailViewer";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { cn } from "@/lib/utils";

const FIRST = 5;
const MOST = 20;

export function InboxChecks() {
  const [limit, setLimit] = useState(FIRST);
  const runs = useScanRuns(limit);
  const fresh = useEmailUpdates("new", "scan");
  const done = useEmailUpdates("done", "scan");
  const checks = useMemo(
    () => buildChecks(runs.data ?? [], [...mergePages(fresh.data?.pages ?? []), ...mergePages(done.data?.pages ?? [])]),
    [runs.data, fresh.data, done.data],
  );
  // Only as many checks as asked for; the emails before them stay in All updates.
  const withCheck = checks.filter((c) => c.check);
  const shown = withCheck.slice(0, limit);
  const earlier = checks.find((c) => !c.check);
  const more = withCheck.length > limit || (runs.data?.length ?? 0) >= limit;
  // New updates in checks not shown yet: say so, so none hide.
  const olderNew = withCheck
    .slice(limit)
    .flatMap((c) => c.events)
    .filter((e) => !e.cleared_at).length;

  if (runs.isLoading || fresh.isLoading)
    return (
      <Section label="Your email checks">
        <Skeleton className="h-28 w-full rounded-card" />
      </Section>
    );
  if (shown.length === 0 && !earlier) return null;

  return (
    <Section label="Your email checks">
      <div className="flex flex-col gap-2.5">
        {shown.map((c, i) => (
          <CheckCard key={c.check!.id} check={c} open={i === 0} />
        ))}
        {more && limit < MOST && (
          <Button
            variant="outline"
            className="h-11 w-full"
            disabled={runs.isFetching}
            onClick={() => setLimit((l) => Math.min(MOST, l + FIRST))}
          >
            {runs.isFetching && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            Show older checks{olderNew > 0 ? ` · ${olderNew} new in them` : ""}
          </Button>
        )}
        {earlier && <CheckCard check={earlier} open={shown.length === 0} />}
      </div>
    </Section>
  );
}

function CheckCard({ check, open: startOpen }: { check: Check; open: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [showOther, setShowOther] = useState(false);
  const { main, other } = splitCheck(check.events);
  const c = check.check;
  const title = c ? dateTimeText(c.finished_at ?? c.started_at) : "Before checks were kept";
  const summary = c
    ? checkSummary(c, main.length)
    : `${check.events.length} email${check.events.length === 1 ? "" : "s"} found before the app kept a list of checks`;
  const busy = c?.state === "queued" || c?.state === "running";
  // New ones you've now seen; what needs you stays until you answer it.
  const unseen = check.events.filter((e) => !e.cleared_at && inboxSection(e) !== "needs").map((e) => e.id);
  const clear = useClearUpdates();
  return (
    <section aria-label={c ? `${checkKind(c)}, ${title}` : title} className="rounded-card border bg-card">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-16 w-full items-center gap-3 rounded-card px-4 py-3 text-left"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-semibold">
            {title}
            {c && <span className="font-normal text-quiet"> · {checkKind(c)}</span>}
          </span>
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
            {busy && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />}
            {summary}
          </span>
        </span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-quiet transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>
      {open && (
        <div className="flex flex-col border-t border-divider">
          {main.length === 0 && other.length === 0 && (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              {c && (c.found ?? 0) > 0 ? (
                <>
                  This check&apos;s emails are too old for this page.{" "}
                  <Link to="/email-updates?view=all" className="font-medium underline">
                    See them in All updates
                  </Link>
                </>
              ) : (
                "Nothing about your jobs in this check. No job moved."
              )}
            </p>
          )}
          {unseen.length > 0 && (
            <div className="flex items-center justify-between gap-3 px-4 pt-2.5">
              <span className="text-xs text-muted-foreground">
                {unseen.length} new since you last looked
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-11 md:h-8"
                disabled={clear.isPending}
                onClick={() => {
                  const ids = unseen;
                  clear.mutate(
                    { pick: { ids } },
                    {
                      onSuccess: () =>
                        toast.success("Marked as seen", {
                          action: { label: "Undo", onClick: () => clear.mutate({ pick: { ids }, back: true }) },
                        }),
                    },
                  );
                }}
              >
                Mark as seen
              </Button>
            </div>
          )}
          <ul className="flex flex-col divide-y divide-divider">
            {main.map((ev) => (
              <CheckRow key={ev.id} ev={ev} />
            ))}
            {showOther && other.map((ev) => <CheckRow key={ev.id} ev={ev} />)}
          </ul>
          {other.length > 0 && (
            <button
              type="button"
              onClick={() => setShowOther((s) => !s)}
              aria-expanded={showOther}
              className="min-h-11 border-t border-divider px-4 text-left text-sm text-muted-foreground hover:text-foreground"
            >
              {showOther
                ? "Hide the other emails"
                : `+ ${other.length} other email${other.length === 1 ? "" : "s"} · no job changed`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

const TONE: Record<OutcomeTone, { icon: React.ReactNode; className: string }> = {
  moved: { icon: <CheckIcon className="h-4 w-4" aria-hidden />, className: "text-done" },
  needs: { icon: <CircleDot className="h-4 w-4" aria-hidden />, className: "text-needs" },
  kept: { icon: <ArrowRight className="h-4 w-4" aria-hidden />, className: "text-info" },
  none: { icon: <Minus className="h-4 w-4" aria-hidden />, className: "text-quiet" },
};

/** One email in a check: who and which job, when it came, what happened, and
 * what you can change. */
export function CheckRow({ ev }: { ev: DetectedEvent }) {
  const [viewing, setViewing] = useState(false);
  const [changing, setChanging] = useState(false);
  const review = useReviewEvent();
  const outcome = outcomeOf(ev);
  const tone = TONE[outcome.tone];
  const canUndo = ev.status === "auto_applied" || ev.status === "applied";
  // The app (or you) picked the job by its company: it can be the wrong one.
  const placed = ev.match_evidence === "likely_job" || ev.match_evidence === "user_link";
  const unlink = useUnlinkEvent();
  const undoUnlink = useUndoUnlink();
  const wrongJob = () => {
    unlink.mutate(
      { lead: ev.id, repeats: [] },
      {
        onSuccess: (r) =>
          toast.success("Sent back. Pick the right job under Needs you", {
            action: {
              label: "Undo",
              // Exactly as it was (its job, stage and times), not a new link.
              onClick: () =>
                undoUnlink.mutate(r.steps, {
                  onError: () => toast.error("Couldn't undo that. Try again."),
                }),
            },
          }),
        onError: () => toast.error("Couldn't send it back. Try again."),
      },
    );
  };
  const jobLink = ev.job_listing_id ? `/jobs/${ev.job_listing_id}` : null;
  const name = jobName(ev);
  return (
    <li className="flex flex-col gap-2 px-4 py-3.5 [overflow-wrap:anywhere]">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[15px] font-semibold">
          {!ev.cleared_at && inboxSection(ev) !== "needs" && (
            <span className="mr-1.5 inline-block rounded-full bg-new px-1.5 py-px align-middle text-[11px] font-bold text-new-foreground">
              New
            </span>
          )}
          {whoOf(ev)}
          {ev.title &&
            (jobLink ? (
              <>
                {" · "}
                <Link to={jobLink} className="font-medium underline-offset-2 hover:underline">
                  {ev.title}
                </Link>
              </>
            ) : (
              <span className="font-medium"> · {ev.title}</span>
            ))}
        </span>
        <span className="text-[13px] text-muted-foreground">
          {emailLabel(ev.event_type)} · came{" "}
          {ev.email_date ? dateTimeText(ev.email_date) : "(date not known)"}
        </span>
      </div>
      <p className={cn("flex items-start gap-1.5 text-sm font-medium", tone.className)}>
        <span className="mt-0.5 shrink-0">{tone.icon}</span>
        <span>
          {outcome.text}
          {ev.applied_at && outcome.tone === "moved" && (
            <span className="font-normal text-muted-foreground"> · {dateTimeText(ev.applied_at)}</span>
          )}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {ev.saved_job_id && outcome.tone !== "needs" && <MoveToStage savedJobId={ev.saved_job_id} name={name} current={ev.current_stage ?? null} />}
        {canUndo && !placed && (
          <Button
            variant="secondary"
            size="sm"
            className="h-11 md:h-9"
            disabled={review.isPending}
            onClick={() =>
              review.mutate(
                { id: ev.id, action: "undo" },
                {
                  onSuccess: (out) =>
                    toast.success(undoSaid(out, `Put ${name} back${ev.previous_stage ? ` in ${ev.previous_stage}` : ""}`)),
                  onError: () => toast.error("Couldn't undo that. Try again."),
                },
              )
            }
          >
            {review.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            Undo move
          </Button>
        )}
        {canUndo && placed && (
          <Button variant="ghost" size="sm" className="h-11 md:h-9" disabled={unlink.isPending} onClick={wrongJob}>
            Wrong job
          </Button>
        )}
        {canChangeJob(ev) && (
          <Button
            variant="secondary"
            size="sm"
            className="h-11 md:h-9"
            aria-expanded={changing}
            onClick={() => setChanging((c) => !c)}
          >
            {ev.saved_job_id ? "Wrong job? Change" : "Put on a job"}
          </Button>
        )}
        <button
          type="button"
          onClick={() => setViewing(true)}
          className="min-h-11 px-1 text-sm text-quiet underline-offset-2 hover:text-foreground hover:underline md:min-h-9"
        >
          Show email
        </button>
      </div>
      {changing && <ChangeJob ev={ev} onDone={() => setChanging(false)} />}
      <EmailViewer
        eventId={viewing ? ev.id : null}
        mailLink={ev.mail_link}
        searchLink={ev.mail_search_link}
        onClose={() => setViewing(false)}
      />
    </li>
  );
}

/** "Move to…": put the job in any stage yourself, with Undo. */
export function MoveToStage({
  savedJobId,
  name,
  current,
}: {
  savedJobId: string;
  name: string;
  current: string | null;
}) {
  const { data: stages } = usePipelineStages();
  const move = useMoveJobStage();
  const qc = useQueryClient();
  const sorted = [...(stages ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  const backTo = sorted.find((s) => s.name === current)?.id ?? null;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["email-events"] });
    qc.invalidateQueries({ queryKey: ["job-emails"] });
  };
  const to = (stageId: string, stageName: string) =>
    move.mutate(
      { savedJobId, stageId },
      {
        onSuccess: () => {
          refresh();
          toast.success(`Moved ${name} to ${stageName}`, {
            action: {
              label: "Undo",
              onClick: () => move.mutate({ savedJobId, stageId: backTo }, { onSuccess: refresh }),
            },
          });
        },
        onError: () => toast.error(`Couldn't move ${name}. Try again.`),
      },
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-11 gap-1 md:h-9" disabled={move.isPending || !stages}>
          {move.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          {current ? `In ${current} · Move to…` : "Move to…"}
          <ChevronDown className="h-3.5 w-3.5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>Move {name} to</DropdownMenuLabel>
        {sorted.map((s) => (
          <DropdownMenuItem key={s.id} disabled={s.name === current} onSelect={() => to(s.id, s.name)}>
            {s.name}
            {s.name === current && <span className="ml-auto text-xs text-quiet">now</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Wrong job? Change": put the email on the job it is really about, or on
 * none of them, with Undo (spec 064). It never moves a job. */
export function ChangeJob({ ev, onDone }: { ev: DetectedEvent; onDone: () => void }) {
  const { data: saved = [] } = useSavedJobs();
  const put = usePutOnJob();
  const undo = useUndoPutOn();
  const before = ev.saved_job_id;
  const [jobId, setJobId] = useState(before ?? "");
  const choose = () => {
    const to = jobId === "none" || jobId === "" ? null : jobId;
    const job = saved.find((sj) => sj.id === to);
    put.mutate(
      { id: ev.id, savedJobId: to },
      {
        onSuccess: () => {
          onDone();
          toast.success(job ? `Put on ${job.job_listing.title}` : "Taken off your jobs", {
            action: {
              label: "Undo",
              // The email exactly as it was, not a second change.
              onClick: () => undo.mutate(ev, { onError: () => toast.error("Couldn't undo that. Try again.") }),
            },
          });
        },
        onError: () => toast.error("Couldn't change that. Try again."),
      },
    );
  };
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-secondary p-3 sm:flex-row sm:items-center">
      <select
        aria-label="Which of your jobs is this email about?"
        className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base md:h-9 md:text-sm"
        value={jobId}
        onChange={(e) => setJobId(e.target.value)}
      >
        {!before && <option value="">Pick the job…</option>}
        {saved
          .filter((sj) => !sj.is_archived)
          .map((sj) => (
            <option key={sj.id} value={sj.id}>
              {sj.job_listing.title} · {sj.job_listing.company}
              {sj.id === before ? " (now)" : ""}
            </option>
          ))}
        {before && <option value="none">None of my jobs</option>}
      </select>
      <Button
        size="sm"
        className="h-11 md:h-9"
        disabled={put.isPending || jobId === "" || jobId === before}
        onClick={choose}
      >
        {put.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        Save
      </Button>
    </div>
  );
}
