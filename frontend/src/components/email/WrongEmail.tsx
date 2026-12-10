/**
 * "Wrong?" (spec 068): the one button on every email update for when the app
 * got it wrong. It opens one small dialog with two choices, each saying in
 * plain words what it will do before it is pressed:
 *
 *   It's about a different job      pick the job: "It goes on Support Lead at
 *                                   Bluefin. That job moves to Interview."
 *   A job I haven't saved           (only on a job the app picked) "It comes
 *                                   back under Needs you, where you can add
 *                                   it as a new job."
 *   Ignore it                       "No job moves. It goes to Inbox › All
 *                                   updates › Done."
 *
 * After a choice the email hides at once everywhere and one toast says what
 * happened, with Undo and Show me (hooks/useWrongEmail).
 */
import { useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { DetectedEvent } from "@/hooks/useEmailAccount";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { usePipelineStages } from "@/hooks/useTracker";
import { canUnlink, useWrongEmail, type WrongJob } from "@/hooks/useWrongEmail";
import { whoOf } from "@/lib/inboxSections";
import { cn } from "@/lib/utils";

/** The "Wrong?" button and its dialog. */
export function WrongButton({
  ev,
  className,
  variant = "ghost",
  size,
}: {
  ev: DetectedEvent;
  className?: string;
  variant?: "ghost" | "secondary" | "outline";
  size?: "sm";
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        className={className}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Wrong?
      </Button>
      <WrongEmail ev={ev} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function WrongEmail({
  ev,
  open,
  onOpenChange,
}: {
  ev: DetectedEvent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-md">
        {/* Each opening starts fresh: no job or search left from last time. */}
        {open && <WrongBody ev={ev} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

const CHOICE =
  "flex w-full items-start gap-3 rounded-lg border px-4 py-3 text-left transition-colors hover:bg-muted/60 min-h-14";

function WrongBody({ ev, onDone }: { ev: DetectedEvent; onDone: () => void }) {
  const { words, choose } = useWrongEmail();
  const [picking, setPicking] = useState(false);
  const ignore = words(ev, { kind: "ignore" });
  // Only a job the app (or you) picked can go back to be added as new.
  const unsaved = canUnlink(ev) ? words(ev, { kind: "unsaved" }) : null;
  const about = `${whoOf(ev)}${ev.title ? ` · ${ev.title}` : ""}`;

  const pick = (choice: Parameters<typeof choose>[1]) => {
    onDone();
    choose(ev, choice);
  };

  if (picking)
    return (
      <>
        <DialogHeader>
          <DialogTitle>Which job is it about?</DialogTitle>
          <DialogDescription>{about}</DialogDescription>
        </DialogHeader>
        <JobList ev={ev} onPut={(job) => pick({ kind: "job", job })} />
        <Button variant="ghost" className="h-11 self-start md:h-9" onClick={() => setPicking(false)}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back
        </Button>
      </>
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle>What&apos;s wrong with this email?</DialogTitle>
        <DialogDescription>{about}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-2.5">
        <button type="button" className={CHOICE} onClick={() => setPicking(true)}>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-semibold">It&apos;s about a different job</span>
            <span className="text-sm text-muted-foreground">
              Pick the job. You see what happens before anything changes.
            </span>
          </span>
          <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-quiet" aria-hidden />
        </button>
        {unsaved && (
          <button type="button" className={CHOICE} onClick={() => pick({ kind: "unsaved" })}>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-semibold">A job I haven&apos;t saved</span>
              {unsaved.lines.map((l) => (
                <span key={l} className="text-sm font-medium">
                  {l}
                </span>
              ))}
            </span>
          </button>
        )}
        <button type="button" className={CHOICE} onClick={() => pick({ kind: "ignore" })}>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-semibold">Ignore it</span>
            <span className="text-sm text-muted-foreground">
              It&apos;s not about my jobs, or the app read it wrong.
            </span>
            {ignore.lines.map((l) => (
              <span key={l} className="text-sm font-medium">
                {l}
              </span>
            ))}
          </span>
        </button>
      </div>
    </>
  );
}

/** The user's active saved jobs (not the email's own), with a search box.
 * Picking one says what will happen; "Put it there" does it. */
function JobList({ ev, onPut }: { ev: DetectedEvent; onPut: (job: WrongJob) => void }) {
  const { data: saved = [], isLoading } = useSavedJobs();
  const { data: stages = [] } = usePipelineStages();
  const { words } = useWrongEmail();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<WrongJob | null>(null);
  const stageName = useMemo(() => new Map(stages.map((s) => [s.id, s.name])), [stages]);

  const jobs = useMemo(() => {
    const company = (ev.company ?? "").toLowerCase();
    const list = saved
      .filter((sj) => !sj.is_archived && sj.id !== ev.saved_job_id)
      .map(
        (sj): WrongJob => ({
          savedJobId: sj.id,
          listingId: sj.job_listing_id,
          title: sj.job_listing?.title ?? "A job",
          company: sj.job_listing?.company ?? "",
          stageId: sj.pipeline_stage_id,
        }),
      );
    // The same company first: it's the likeliest.
    const same = (j: WrongJob) => (company && j.company.toLowerCase() === company ? 0 : 1);
    const q = query.trim().toLowerCase();
    return list
      .filter((j) => !q || `${j.title} ${j.company}`.toLowerCase().includes(q))
      .sort((a, b) => same(a) - same(b));
  }, [saved, ev.saved_job_id, ev.company, query]);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          aria-label="Search your jobs"
          placeholder="Search your jobs"
          className="pl-8"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading your jobs…</p>
      ) : jobs.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {query ? "No saved job matches that." : "You have no other saved jobs."}
        </p>
      ) : (
        <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto" aria-label="Your jobs">
          {jobs.map((j) => {
            const on = chosen?.savedJobId === j.savedJobId;
            const facts = [j.company, j.stageId ? stageName.get(j.stageId) : null].filter(Boolean).join(" · ");
            return (
              <li key={j.savedJobId}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChosen(on ? null : j)}
                  className={cn(
                    "flex min-h-11 w-full flex-col rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/60",
                    on && "border-primary bg-muted/60",
                  )}
                >
                  <span className="font-medium">{j.title}</span>
                  {facts && <span className="text-xs text-muted-foreground">{facts}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {chosen && (
        <div className="flex flex-col gap-2 rounded-lg bg-secondary p-3">
          {words(ev, { kind: "job", job: chosen }).lines.map((l) => (
            <p key={l} className="text-sm font-medium" role="status">
              {l}
            </p>
          ))}
          <Button className="h-11 md:h-9" onClick={() => onPut(chosen)}>
            Put it there
          </Button>
        </div>
      )}
    </div>
  );
}
